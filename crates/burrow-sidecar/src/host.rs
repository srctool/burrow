// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! What only the host knows: which folders are open, where they are on disk, and where Burrow
//! may keep its own files.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use burrow_core::location::{Root, Roots};
use croft_protocol::{ErrorCode, RpcError};
use serde_json::{Value, json};
use srctool_sprout::Context;

use crate::service::Service;

/// Fills in the roots before the methods that start a browse, and on first use.
pub async fn prepare(
    service: &Service,
    dev: &Option<PathBuf>,
    ctx: &Context,
    method: &str,
) -> Result<(), RpcError> {
    if !service.has_storage()
        && let Ok(answer) = ctx
            .client
            .call::<_, Value>("storage.path", &json!({}))
            .await
        && let Some(path) = answer["path"].as_str()
    {
        service.set_storage(PathBuf::from(path));
    }
    if method != "burrow.roots" && service.has_roots() {
        return Ok(());
    }
    if let Some(path) = dev {
        let name = path
            .file_name()
            .map_or("Folder".into(), |n| n.to_string_lossy());
        service.set_roots(Roots::new(vec![Root::new(
            "croft://local/demo/",
            name,
            path,
        )]));
        return Ok(());
    }
    let storage = service.storage();
    service.set_roots(Roots::new(open_roots(ctx, storage.as_deref()).await?));
    Ok(())
}

/// Where each root already asked about is. A general field answers `fs.localPath` only for the
/// folder opened last, so each is asked about once and kept. A project's id is made from its
/// path, so what was kept stays true.
type Kept = BTreeMap<String, PathBuf>;

/// Every root of every project open in this field. One Croft won't place is left out, so it
/// doesn't take the others with it.
async fn open_roots(ctx: &Context, storage: Option<&Path>) -> Result<Vec<Root>, RpcError> {
    let file = storage.map(|s| s.join("roots.json"));
    let mut kept: Kept = file
        .as_ref()
        .and_then(|f| fs::read(f).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let listed: Value = ctx.client.call("projects.list", &json!({})).await?;
    let mut roots = Vec::new();
    let mut refused = None;
    let mut learned = false;
    for project in listed["projects"].as_array().into_iter().flatten() {
        let Some(id) = project["id"].as_str() else {
            continue;
        };
        let name = project["name"].as_str().unwrap_or(id);
        let answer: Value = ctx
            .client
            .call("projects.roots", &json!({ "projectId": id }))
            .await?;
        for uri in answer["roots"].as_array().into_iter().flatten() {
            let Some(uri) = uri.as_str() else { continue };
            let path = match kept.get(uri) {
                Some(path) => path.clone(),
                None => match local_path(ctx, uri).await {
                    Ok(path) => {
                        kept.insert(uri.to_owned(), path.clone());
                        learned = true;
                        path
                    }
                    Err(error) => {
                        refused = Some(error);
                        continue;
                    }
                },
            };
            roots.push(Root::new(uri, name, path));
        }
    }
    if learned
        && let Some(file) = &file
        && let Ok(bytes) = serde_json::to_vec(&kept)
    {
        // Without it the next run asks again; nothing else is lost.
        let _ = file
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|()| fs::write(file, bytes));
    }
    match refused {
        Some(error) if roots.is_empty() => Err(error),
        _ => Ok(roots),
    }
}

async fn local_path(ctx: &Context, uri: &str) -> Result<PathBuf, RpcError> {
    let located: Value = ctx
        .client
        .call("fs.localPath", &json!({ "uri": uri }))
        .await?;
    located["path"]
        .as_str()
        .map(PathBuf::from)
        .ok_or_else(|| RpcError::with_message(ErrorCode::InternalError, "The host gave no path."))
}

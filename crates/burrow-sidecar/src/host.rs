// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! What only the host knows: which folders are open, where they are on disk, and where Burrow
//! may keep its own files.

use std::path::PathBuf;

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
    service.set_roots(Roots::new(open_roots(ctx).await?));
    Ok(())
}

/// Every root of every project open in this field.
async fn open_roots(ctx: &Context) -> Result<Vec<Root>, RpcError> {
    let listed: Value = ctx.client.call("projects.list", &json!({})).await?;
    let mut roots = Vec::new();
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
            let located: Value = ctx
                .client
                .call("fs.localPath", &json!({ "uri": uri }))
                .await?;
            let path = located["path"].as_str().ok_or_else(|| {
                RpcError::with_message(ErrorCode::InternalError, "The host gave no path.")
            })?;
            roots.push(Root::new(uri, name, path));
        }
    }
    Ok(roots)
}

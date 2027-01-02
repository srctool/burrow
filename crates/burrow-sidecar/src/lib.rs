// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Burrow's sidecar. A view calls a method by name (`sidecar.call`); this asks the host which
//! folders are open, then runs the method on a blocking thread.

mod archives;
mod disks;
mod find;
mod host;
mod jobs;
mod machine;
pub mod service;

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

pub use disks::{stop_watching, watch_disks};

use croft_protocol::{ErrorCode, RpcError};
use serde::Deserialize;
use serde_json::{Value, json};
use srctool_sprout::{Context, Sprout};
use tokio::sync::watch;

use service::Service;

/// The sidecar with every method Burrow serves. `dev` fixes one folder as the only root, for
/// development with the fake host (`BURROW_DEV_ROOT`).
pub fn sprout(dev: Option<PathBuf>) -> Sprout {
    let service = Arc::new(Service::default());
    let dev = Arc::new(dev);
    // Not a method of the service: it waits, and reads no folder.
    let disks = Arc::new(OnceLock::new());
    let mut sprout = Sprout::new().method("burrow.disks.wait", move |_, args: Since| {
        wait_for_disks(disks.clone(), args)
    });
    for &method in service::METHODS {
        let (service, dev) = (service.clone(), dev.clone());
        sprout = sprout.method(method, move |ctx, args: Value| {
            call(service.clone(), dev.clone(), ctx, method, args)
        });
    }
    sprout
}

async fn call(
    service: Arc<Service>,
    dev: Arc<Option<PathBuf>>,
    ctx: Context,
    method: &'static str,
    args: Value,
) -> Result<Value, RpcError> {
    host::prepare(&service, &dev, &ctx, method).await?;
    tokio::task::spawn_blocking(move || service.handle(method, args))
        .await
        .map_err(|error| RpcError::with_message(ErrorCode::InternalError, error.to_string()))?
        .map_err(rpc)
}

#[derive(Deserialize)]
struct Since {
    since: u64,
}

/// How long a view waits for word of a disk before it asks again.
const DISK_WAIT: Duration = Duration::from_secs(20);

/// Answers when macOS says a disk came or went since the count the view has, so it needn't keep
/// looking. `watched` is `false` where the system isn't listened to.
async fn wait_for_disks(
    disks: Arc<OnceLock<Option<watch::Receiver<u64>>>>,
    args: Since,
) -> Result<Value, RpcError> {
    let count = disks.get_or_init(|| {
        let (tx, rx) = watch::channel(0);
        watch_disks(move || tx.send_modify(|count| *count += 1)).then_some(rx)
    });
    let Some(mut count) = count.clone() else {
        return Ok(json!({ "watched": false, "at": 0 }));
    };
    // Nothing new is an answer too.
    let _ = tokio::time::timeout(DISK_WAIT, count.wait_for(|at| *at != args.since)).await;
    let at = *count.borrow();
    Ok(json!({ "watched": true, "at": at }))
}

fn rpc(error: burrow_core::Error) -> RpcError {
    use burrow_core::Kind;
    let code = match error.kind {
        Kind::Invalid => ErrorCode::InvalidParams,
        Kind::Denied => ErrorCode::PermissionDenied,
        Kind::NotFound => ErrorCode::NotFound,
        Kind::Conflict => ErrorCode::Conflict,
        Kind::Cancelled => ErrorCode::Cancelled,
        Kind::Io => ErrorCode::InternalError,
    };
    RpcError::with_message(code, error.message).with_data_code(error.code, None)
}

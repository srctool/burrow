// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Burrow's sidecar. A view calls a method by name (`sidecar.call`); this asks the host which
//! folders are open, then runs the method on a blocking thread.

mod archives;
mod find;
mod host;
mod jobs;
mod play;
mod playing;
mod process;
mod remux;
pub mod service;
mod transcode;

use std::path::PathBuf;
use std::sync::Arc;

use croft_protocol::{ErrorCode, RpcError};
use serde_json::Value;
use srctool_sprout::{Context, Sprout};

use service::Service;

/// The sidecar with every method Burrow serves. `dev` fixes one folder as the only root, for
/// development with the fake host (`BURROW_DEV_ROOT`).
pub fn sprout(dev: Option<PathBuf>) -> Sprout {
    let service = Arc::new(Service::default());
    let dev = Arc::new(dev);
    let mut sprout = Sprout::new();
    for &method in service::METHODS {
        let (service, dev) = (service.clone(), dev.clone());
        sprout = sprout.method(method, move |ctx, args: Value| {
            call(service.clone(), dev.clone(), ctx, method, args)
        });
    }
    playing::serve(sprout, service, dev)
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

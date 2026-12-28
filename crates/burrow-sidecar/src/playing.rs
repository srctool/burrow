// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The player's methods (FR-19). Unlike Burrow's other methods they talk to the host while they
//! run, so they are not handled on a blocking thread.

use std::path::PathBuf;
use std::sync::Arc;

use croft_protocol::RpcError;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use srctool_sprout::{Context, Sprout};

use crate::play::Player;
use crate::process::Processes;
use crate::remux::error;
use crate::service::Service;

#[derive(Default)]
struct State {
    player: Player,
    processes: Processes,
}

fn params<T: DeserializeOwned>(args: Value) -> Result<T, RpcError> {
    serde_json::from_value(args)
        .map_err(|e| error(croft_protocol::ErrorCode::InvalidParams, e.to_string()))
}

fn reply(result: Result<impl Serialize, RpcError>) -> Result<Value, RpcError> {
    serde_json::to_value(result?)
        .map_err(|e| error(croft_protocol::ErrorCode::InternalError, e.to_string()))
}

/// The file an address names, inside an opened folder. A pipe or a device would never end.
async fn file(
    service: &Service,
    dev: &Option<PathBuf>,
    ctx: &Context,
    uri: &str,
) -> Result<PathBuf, RpcError> {
    crate::host::prepare(service, dev, ctx, "burrow.play").await?;
    service.file(uri).map_err(crate::rpc)
}

pub fn serve(sprout: Sprout, service: Arc<Service>, dev: Arc<Option<PathBuf>>) -> Sprout {
    let state = Arc::new(State::default());
    let (play, seek, tracks, stop, subtitles) = (
        (state.clone(), service.clone(), dev.clone()),
        state.clone(),
        state.clone(),
        state.clone(),
        (state.clone(), service, dev),
    );
    let (output, exit, hidden) = (state.clone(), state.clone(), state);
    sprout
        .method("burrow.play", move |ctx, args: Value| {
            let (state, service, dev) = play.clone();
            async move {
                let params: crate::play::PlayParams = params(args)?;
                let path = file(&service, &dev, &ctx, &params.uri).await?;
                reply(
                    state
                        .player
                        .play(&state.processes, &ctx, path, params)
                        .await,
                )
            }
        })
        .method("burrow.play.seek", move |ctx, args: Value| {
            let state = seek.clone();
            async move {
                reply(
                    state
                        .player
                        .seek(&state.processes, &ctx, params(args)?)
                        .await,
                )
            }
        })
        .method("burrow.play.tracks", move |ctx, args: Value| {
            let state = tracks.clone();
            async move {
                reply(
                    state
                        .player
                        .tracks(&state.processes, &ctx, params(args)?)
                        .await,
                )
            }
        })
        .method("burrow.play.stop", move |ctx, args: Value| {
            let state = stop.clone();
            async move {
                state
                    .player
                    .stop(&state.processes, &ctx, params(args)?)
                    .await?;
                Ok(json!({}))
            }
        })
        .method("burrow.subtitles", move |ctx, args: Value| {
            let (state, service, dev) = subtitles.clone();
            async move {
                let params: crate::play::SubtitlesParams = params(args)?;
                let path = file(&service, &dev, &ctx, &params.uri).await?;
                let player = &state.player;
                reply(player.subtitles(&state.processes, &ctx, path, params).await)
            }
        })
        .notification("process.output", move |_, params: Value| {
            output.processes.output(&params);
            async {}
        })
        .notification("process.exit", move |_, params: Value| {
            exit.processes.exit(&params);
            async {}
        })
        // The window is hidden: nothing is watching, so no FFmpeg keeps running.
        .notification("lifecycle.hidden", move |ctx, _: Value| {
            let state = hidden.clone();
            async move { state.player.stop_all(&ctx, &state.processes).await }
        })
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The player's methods (FR-19). Unlike Burrow's other methods they talk to the host while they
//! run, so they are not handled on a blocking thread.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use burrow_core::video;

use croft_protocol::RpcError;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use srctool_sprout::{Context, Sprout};
use tokio::sync::Semaphore;

use crate::play::{Player, probe};
use crate::process::Processes;
use crate::remux::error;
use crate::service::Service;

struct State {
    player: Player,
    processes: Processes,
    /// A folder of videos asks for all its pictures at once; FFmpeg makes a few at a time.
    pictures: Semaphore,
}

impl Default for State {
    fn default() -> Self {
        Self {
            player: Player::default(),
            processes: Processes::default(),
            pictures: Semaphore::new(2),
        }
    }
}

/// The longer side of a video's picture: the largest tile.
const EDGE: u32 = 256;
const PICTURE_WITHIN: Duration = Duration::from_secs(20);

#[derive(Deserialize)]
struct VideoParams {
    uri: String,
}

/// A video's picture and length, for its tile (FR-23). What FFmpeg can't give is left out, and
/// the tile keeps its plain icon.
async fn picture(state: &State, ctx: &Context, path: &Path) -> Value {
    let mut got = json!({});
    // The gate is never closed.
    let Ok(_turn) = state.pictures.acquire().await else {
        return got;
    };
    for at in [video::FRAME_AT, video::FIRST] {
        let args = video::frame_args(path, at, EDGE);
        let run = state.processes.run(ctx, "ffmpeg", &args, PICTURE_WITHIN);
        match run.await {
            // Past the end prints nothing; the first frame is tried next.
            Ok(done) if done.stdout.is_empty() => {}
            Ok(done) => {
                got["image"] = STANDARD.encode(done.stdout).into();
                break;
            }
            Err(_) => return got,
        }
    }
    if let Ok(Some(probe)) = probe(&state.processes, ctx, path).await
        && let Some(length) = probe.duration_ms
    {
        got["durationMs"] = length.into();
    }
    got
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
    let videos = (state.clone(), service.clone(), dev.clone());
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
        .method("burrow.video", move |ctx, args: Value| {
            let (state, service, dev) = videos.clone();
            async move {
                let params: VideoParams = params(args)?;
                let path = file(&service, &dev, &ctx, &params.uri).await?;
                Ok::<_, RpcError>(picture(&state, &ctx, &path).await)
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

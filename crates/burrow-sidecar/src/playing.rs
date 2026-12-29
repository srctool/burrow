// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The player's methods (FR-19). Unlike Burrow's other methods they talk to the host while they
//! run, so they are not handled on a blocking thread.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use burrow_core::{audio, picture, video};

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
    /// A decode may take hundreds of megabytes, so two run at once (NFR-5).
    decodes: Semaphore,
    /// A video is in a picture-in-picture window, so it is watched while Burrow is hidden (FR-29).
    floating: AtomicBool,
}

impl Default for State {
    fn default() -> Self {
        Self {
            player: Player::default(),
            processes: Processes::default(),
            pictures: Semaphore::new(2),
            decodes: Semaphore::new(2),
            floating: AtomicBool::new(false),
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

/// The bars of a waveform.
const BARS: usize = 120;
/// A large cover's longer side.
const COVER: u32 = 1024;

/// A sound file's cover art, or else its waveform (FR-28). Without FFmpeg both are left out,
/// and the file keeps its plain icon.
async fn art(state: &State, ctx: &Context, path: &Path, large: bool) -> Value {
    let mut got = json!({});
    let Ok(_turn) = state.pictures.acquire().await else {
        return got;
    };
    let Ok(Some(probe)) = probe(&state.processes, ctx, path).await else {
        return got;
    };
    // Cover art is what FFmpeg shows as a picture stream that does not move.
    if probe.video.iter().any(|stream| stream.still) {
        let args = audio::cover_args(path, if large { COVER } else { EDGE });
        let run = state.processes.run(ctx, "ffmpeg", &args, PICTURE_WITHIN);
        if let Ok(done) = run.await
            && !done.stdout.is_empty()
        {
            got["image"] = STANDARD.encode(done.stdout).into();
            return got;
        }
    }
    let args = audio::peaks_args(path);
    let run = state.processes.run(ctx, "ffmpeg", &args, PICTURE_WITHIN);
    if let Ok(done) = run.await {
        let bars = audio::peaks(&done.stdout, BARS);
        if !bars.is_empty() {
            got["peaks"] = json!(bars);
        }
    }
    got
}

#[derive(Deserialize)]
struct ArtParams {
    uri: String,
    large: bool,
}

#[derive(Deserialize)]
struct FloatingParams {
    floating: bool,
}

/// A video's or sound file's picture size, length and codecs, for its details (FR-24). A
/// song's cover art is not its picture.
async fn described(state: &State, ctx: &Context, path: &Path) -> Result<Value, RpcError> {
    let mut got = json!({});
    let Some(probe) = probe(&state.processes, ctx, path).await? else {
        return Ok(got);
    };
    let moving = probe.video.iter().find(|stream| !stream.still);
    if let Some(stream) = moving
        && let (Some(width), Some(height)) = (stream.width, stream.height)
    {
        got["width"] = width.into();
        got["height"] = height.into();
    }
    if let Some(length) = probe.duration_ms {
        got["durationMs"] = length.into();
    }
    let codecs: Vec<&str> = moving
        .map(|stream| stream.codec.as_str())
        .into_iter()
        .chain(probe.audio.first().map(|stream| stream.codec.as_str()))
        .collect();
    got["codecs"] = json!(codecs);
    Ok(got)
}

/// A grid tile's longer side, and a preview's.
const TILE: u32 = EDGE;
const PREVIEW: u32 = 2048;

#[derive(Deserialize)]
struct PictureParams {
    uri: String,
    large: bool,
}

/// A picture the webview can't show, decoded to one it can (FR-25). `width` and `height` are the
/// original's.
async fn decoded(state: &State, path: PathBuf, large: bool) -> Result<Value, RpcError> {
    // The gate is never closed.
    let _turn = state.decodes.acquire().await;
    let edge = if large { PREVIEW } else { TILE };
    let made = tokio::task::spawn_blocking(move || picture::scaled(&path, edge))
        .await
        .map_err(|failed| unreadable(&failed))?
        .map_err(|failed| unreadable(&failed))?;
    Ok(json!({
        "image": STANDARD.encode(made.data),
        "type": if made.png { "image/png" } else { "image/jpeg" },
        "width": made.width,
        "height": made.height,
    }))
}

fn unreadable(failed: &dyn std::fmt::Display) -> RpcError {
    let why = format!("The picture can't be read: {failed}");
    error(croft_protocol::ErrorCode::NotAvailable, why)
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
    let media = videos.clone();
    let songs = videos.clone();
    let floating = state.clone();
    let stills = videos.clone();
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
        .method("burrow.play.floating", move |_, args: Value| {
            let state = floating.clone();
            async move {
                let params: FloatingParams = params(args)?;
                state.floating.store(params.floating, Ordering::Relaxed);
                Ok::<_, RpcError>(json!({}))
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
        .method("burrow.art", move |ctx, args: Value| {
            let (state, service, dev) = songs.clone();
            async move {
                let params: ArtParams = params(args)?;
                let path = file(&service, &dev, &ctx, &params.uri).await?;
                Ok::<_, RpcError>(art(&state, &ctx, &path, params.large).await)
            }
        })
        .method("burrow.media", move |ctx, args: Value| {
            let (state, service, dev) = media.clone();
            async move {
                let params: VideoParams = params(args)?;
                let path = file(&service, &dev, &ctx, &params.uri).await?;
                described(&state, &ctx, &path).await
            }
        })
        .method("burrow.picture", move |ctx, args: Value| {
            let (state, service, dev) = stills.clone();
            async move {
                let params: PictureParams = params(args)?;
                let path = file(&service, &dev, &ctx, &params.uri).await?;
                decoded(&state, path, params.large).await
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
        // The window is hidden: nothing is watching, so no FFmpeg keeps running, unless a
        // video floats over other windows.
        .notification("lifecycle.hidden", move |ctx, _: Value| {
            let state = hidden.clone();
            async move {
                if !state.floating.load(Ordering::Relaxed) {
                    state.player.stop_all(&ctx, &state.processes).await;
                }
            }
        })
}

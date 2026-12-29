// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! FR-19: playing what the webview can't, through the host's `process` and `streams` APIs. The
//! host here is a pretend one, so no FFmpeg is needed.

#![allow(clippy::unwrap_used)]

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use croft_protocol::codec::MessageCodec;
use croft_protocol::handshake::{self, IdRef, InitializeParams, SproutInfo};
use croft_protocol::{ErrorCode, Message, Notification, Request, Response, RpcError};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::io::{DuplexStream, ReadHalf, WriteHalf, duplex, split};
use tokio_util::codec::{FramedRead, FramedWrite};

struct Host {
    input: FramedRead<ReadHalf<DuplexStream>, MessageCodec>,
    output: FramedWrite<WriteHalf<DuplexStream>, MessageCodec>,
    next: i64,
    /// What `ffprobe` prints; `None` is a device without FFmpeg.
    probe: Option<String>,
    spawned: Vec<(String, Vec<String>)>,
    killed: Vec<String>,
    streams: HashMap<String, Vec<u8>>,
    closed: Vec<String>,
    states: Vec<String>,
    /// What each FFmpeg started prints before it ends; `None` keeps it running.
    ffmpeg: Option<Vec<u8>>,
    dir: tempfile::TempDir,
}

impl Host {
    async fn with(file: &str, probe: Option<&str>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(file), b"x").unwrap();
        let probe = probe.map(|name| {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join(format!("../burrow-core/tests/probe/{name}.json"));
            std::fs::read_to_string(path).unwrap()
        });
        let (host_io, sidecar_io) = duplex(1 << 20);
        let (read, write) = split(sidecar_io);
        tokio::spawn(burrow_sidecar::sprout(Some(dir.path().to_path_buf())).serve(read, write));
        let (read, write) = split(host_io);
        let mut host = Self {
            input: FramedRead::new(read, MessageCodec::default()),
            output: FramedWrite::new(write, MessageCodec::default()),
            next: 0,
            probe,
            spawned: Vec::new(),
            killed: Vec::new(),
            streams: HashMap::new(),
            closed: Vec::new(),
            states: Vec::new(),
            ffmpeg: Some(b"fragment".to_vec()),
            dir,
        };
        let params = serde_json::to_value(InitializeParams {
            api_version: croft_protocol::api_version(),
            sprout: SproutInfo {
                id: "srctool.burrow".into(),
                version: "0.1.0".into(),
            },
            field: IdRef { id: "dev".into() },
            device: IdRef { id: "local".into() },
            locale: "en".into(),
            theme: json!({}),
        })
        .unwrap();
        host.request("initialize", params).await;
        host.send(handshake::initialized()).await;
        host
    }

    async fn send(&mut self, message: impl Into<Message>) {
        self.output.send(message.into()).await.unwrap();
    }

    async fn notify(&mut self, method: &str, params: Value) {
        self.send(Notification::new(method, Some(params))).await;
    }

    /// The next message, after answering what the sidecar asks of the host.
    async fn next(&mut self) -> Message {
        let message = tokio::time::timeout(Duration::from_secs(5), self.input.next())
            .await
            .expect("the sidecar says something in time")
            .unwrap()
            .unwrap()
            .unwrap();
        if let Message::Request(request) = &message {
            self.answer(request.clone()).await;
        }
        message
    }

    async fn answer(&mut self, request: Request) {
        let params = request.params.clone().unwrap_or_default();
        let text = |key: &str| params[key].as_str().unwrap_or_default().to_owned();
        let mut run: Option<(String, Option<Vec<u8>>)> = None;
        let result = match request.method.as_str() {
            "process.spawn" => {
                let command = text("command");
                let args: Vec<String> = serde_json::from_value(params["args"].clone()).unwrap();
                if self.probe.is_none() {
                    let refused = RpcError::with_message(ErrorCode::NotFound, "not on PATH");
                    let id = Some(request.id);
                    self.send(Response {
                        id,
                        outcome: Err(refused),
                    })
                    .await;
                    return;
                }
                let id = format!("pr{}", self.spawned.len());
                self.spawned.push((command.clone(), args.clone()));
                let out = if command == "ffprobe" {
                    self.probe.clone().map(String::into_bytes)
                } else if args.iter().any(|a| a == "-encoders") {
                    Some(b"Encoders:\n ------\n V....D libx264 x\n A....D aac x\n".to_vec())
                } else if args.iter().any(|a| a == "-hwaccels" || a == "-filters") {
                    Some(Vec::new())
                } else {
                    self.ffmpeg.clone()
                };
                run = Some((id.clone(), out));
                json!({ "processId": id })
            }
            "process.kill" => {
                self.killed.push(text("processId"));
                json!({})
            }
            "streams.open" => {
                let id = format!("s{}", self.streams.len());
                self.streams.insert(id.clone(), Vec::new());
                json!({ "streamId": id })
            }
            "streams.write" => {
                let data = STANDARD.decode(text("data")).unwrap();
                self.streams
                    .get_mut(&text("streamId"))
                    .unwrap()
                    .extend(data);
                json!({})
            }
            "streams.close" => {
                self.closed.push(text("streamId"));
                json!({})
            }
            "events.publish" => {
                if params["topic"] == "srctool.burrow.play.state" {
                    let state = params["payload"]["state"].as_str().unwrap().to_owned();
                    self.states.push(state);
                }
                json!({})
            }
            "storage.path" => json!({ "path": self.dir.path() }),
            other => panic!("the sidecar asked for {other}"),
        };
        let answer = Response {
            id: Some(request.id),
            outcome: Ok(result),
        };
        self.send(answer).await;
        if let Some((id, Some(out))) = run {
            self.notify(
                "process.output",
                json!({ "processId": id, "stream": "stdout", "encoding": "base64",
                        "data": STANDARD.encode(out) }),
            )
            .await;
            self.notify("process.exit", json!({ "processId": id, "code": 0 }))
                .await;
        }
    }

    async fn request(&mut self, method: &str, params: Value) -> Response {
        self.next += 1;
        self.send(Request::new(self.next, method, Some(params)))
            .await;
        loop {
            if let Message::Response(response) = self.next().await {
                return response;
            }
        }
    }

    async fn until(&mut self, done: impl Fn(&Self) -> bool) {
        while !done(self) {
            self.next().await;
        }
    }

    /// Calls a method the way a view does.
    async fn call(&mut self, method: &str, args: Value) -> Result<Value, Value> {
        self.request(method, args)
            .await
            .outcome
            .map_err(|error| serde_json::to_value(error).unwrap())
    }

    async fn play(&mut self, file: &str) -> Result<Value, Value> {
        let caps = json!({
            "mime": ["video/mp4; codecs=\"avc1.640028\"", "video/mp4; codecs=\"mp4a.40.2\""],
            "mse": ["video/mp4; codecs=\"avc1.640028\"", "video/mp4; codecs=\"mp4a.40.2\""],
        });
        let uri = format!("croft://local/demo/{file}");
        self.call("burrow.play", json!({ "uri": uri, "caps": caps }))
            .await
    }
}

#[tokio::test]
async fn fr19_a_file_the_webview_plays_needs_no_stream() {
    let mut host = Host::with("a.mp4", Some("mp4_h264_aac")).await;
    let played = host.play("a.mp4").await.unwrap();
    assert_eq!(played["plan"], "direct");
    assert!(played.get("streamId").is_none());
    assert_eq!(host.spawned.len(), 1, "only ffprobe");
}

#[tokio::test]
async fn fr19_another_container_is_remuxed_into_a_stream_and_told_as_it_goes() {
    let mut host = Host::with("a.mkv", Some("mkv_h264_aac")).await;
    let played = host.play("a.mkv").await.unwrap();
    assert_eq!(played["plan"], "remux");
    assert_eq!(played["streamId"], "s0");
    assert!(played["durationMs"].as_u64().unwrap() > 0);
    host.until(|h| h.states.iter().any(|s| s == "ended")).await;
    assert_eq!(host.streams["s0"], b"fragment");
    assert_eq!(host.states, ["starting", "playing", "ended"]);
    assert_eq!(host.closed, ["s0"]);
}

#[tokio::test]
async fn fr19_a_seek_kills_the_running_ffmpeg_and_a_stop_ends_the_play() {
    let mut host = Host::with("a.mkv", Some("mkv_h264_aac")).await;
    host.ffmpeg = None;
    let played = host.play("a.mkv").await.unwrap();
    let id = played["playId"].clone();
    let sought = host
        .call("burrow.play.seek", json!({ "playId": id, "at": 30.0 }))
        .await
        .unwrap();
    assert_eq!(sought["streamId"], "s1");
    assert_eq!(host.killed, ["pr1"]);
    host.call("burrow.play.stop", json!({ "playId": id }))
        .await
        .unwrap();
    assert_eq!(host.killed, ["pr1", "pr2"]);
    assert!(
        host.call("burrow.play.stop", json!({ "playId": id }))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn fr19_nothing_keeps_converting_while_the_window_is_hidden() {
    let mut host = Host::with("a.mkv", Some("mkv_h264_aac")).await;
    host.ffmpeg = None;
    host.play("a.mkv").await.unwrap();
    host.notify("lifecycle.hidden", json!({})).await;
    host.until(|h| !h.killed.is_empty()).await;
}

#[tokio::test]
async fn fr19_without_ffmpeg_a_file_that_needs_it_says_so() {
    let mut host = Host::with("a.avi", None).await;
    let error = host.play("a.avi").await.unwrap_err();
    assert_eq!(error["data"]["code"], "burrow-ffmpeg-missing");
    let mut host = Host::with("a.mp4", None).await;
    assert_eq!(host.play("a.mp4").await.unwrap()["plan"], "direct");
}

#[tokio::test]
async fn fr19_an_address_outside_the_opened_folders_is_not_played() {
    let mut host = Host::with("a.mkv", Some("mkv_h264_aac")).await;
    assert!(host.play("../a.mkv").await.is_err());
    assert!(host.spawned.is_empty());
}

#[tokio::test]
async fn fr23_a_video_gives_a_picture_and_its_length() {
    let mut host = Host::with("a.mkv", Some("mkv_h264_aac")).await;
    let got = host
        .call("burrow.video", json!({ "uri": "croft://local/demo/a.mkv" }))
        .await
        .unwrap();
    assert_eq!(got["image"], STANDARD.encode(b"fragment"));
    assert!(got["durationMs"].as_u64().unwrap() > 0);
}

#[tokio::test]
async fn fr23_without_ffmpeg_a_video_has_no_picture() {
    let mut host = Host::with("a.mkv", None).await;
    let got = host
        .call("burrow.video", json!({ "uri": "croft://local/demo/a.mkv" }))
        .await
        .unwrap();
    assert_eq!(got, json!({}));
}

#[tokio::test]
async fn fr24_a_video_gives_its_picture_size_length_and_codecs() {
    let mut host = Host::with("a.mkv", Some("mkv_h264_aac")).await;
    let got = host
        .call("burrow.media", json!({ "uri": "croft://local/demo/a.mkv" }))
        .await
        .unwrap();
    assert_eq!(
        got,
        json!({ "width": 1920, "height": 1080, "durationMs": 120_040, "codecs": ["h264", "aac"] })
    );
}

#[tokio::test]
async fn fr24_cover_art_is_not_the_picture_size_of_a_song() {
    let mut host = Host::with("a.flac", Some("flac_with_cover")).await;
    let got = host
        .call(
            "burrow.media",
            json!({ "uri": "croft://local/demo/a.flac" }),
        )
        .await
        .unwrap();
    assert_eq!(got.get("width"), None);
    assert_eq!(got["codecs"], json!(["flac"]));
}

#[tokio::test]
async fn fr24_without_ffmpeg_there_are_no_media_details() {
    let mut host = Host::with("a.mkv", None).await;
    let got = host
        .call("burrow.media", json!({ "uri": "croft://local/demo/a.mkv" }))
        .await
        .unwrap();
    assert_eq!(got, json!({}));
}

#[tokio::test]
async fn fr25_a_picture_the_webview_cant_show_is_decoded() {
    let mut host = Host::with("a.heic", None).await;
    let heic = Path::new(env!("CARGO_MANIFEST_DIR")).join("../burrow-core/tests/images/tiny.heic");
    std::fs::copy(heic, host.dir.path().join("a.heic")).unwrap();
    let got = host
        .call(
            "burrow.picture",
            json!({ "uri": "croft://local/demo/a.heic", "large": false }),
        )
        .await
        .unwrap();
    assert_eq!(got["type"], "image/jpeg");
    assert_eq!((&got["width"], &got["height"]), (&json!(96), &json!(64)));
    assert!(
        !STANDARD
            .decode(got["image"].as_str().unwrap())
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn fr25_a_damaged_picture_says_why() {
    let mut host = Host::with("a.heic", None).await;
    let refused = host
        .call(
            "burrow.picture",
            json!({ "uri": "croft://local/demo/a.heic", "large": false }),
        )
        .await;
    assert!(refused.is_err());
}

#[tokio::test]
async fn fr28_a_song_with_cover_art_gives_the_picture() {
    let mut host = Host::with("a.flac", Some("flac_with_cover")).await;
    let got = host
        .call(
            "burrow.art",
            json!({ "uri": "croft://local/demo/a.flac", "large": false }),
        )
        .await
        .unwrap();
    assert_eq!(got, json!({ "image": STANDARD.encode(b"fragment") }));
}

#[tokio::test]
async fn fr28_a_song_without_cover_art_gives_a_waveform() {
    let mut host = Host::with("a.mp3", Some("mp3")).await;
    host.ffmpeg = Some(
        [100i16, -200]
            .iter()
            .flat_map(|v| v.to_le_bytes())
            .collect(),
    );
    let got = host
        .call(
            "burrow.art",
            json!({ "uri": "croft://local/demo/a.mp3", "large": false }),
        )
        .await
        .unwrap();
    assert_eq!(got, json!({ "peaks": [0.5, 1.0] }));
}

#[tokio::test]
async fn fr28_without_ffmpeg_a_song_keeps_its_icon() {
    let mut host = Host::with("a.mp3", None).await;
    let got = host
        .call(
            "burrow.art",
            json!({ "uri": "croft://local/demo/a.mp3", "large": true }),
        )
        .await
        .unwrap();
    assert_eq!(got, json!({}));
}

#[tokio::test]
async fn fr29_a_floating_video_goes_on_converting_while_the_window_is_hidden() {
    let mut host = Host::with("a.mkv", Some("mkv_h264_aac")).await;
    // FFmpeg keeps running until it is stopped.
    host.ffmpeg = None;
    host.play("a.mkv").await.unwrap();
    host.call("burrow.play.floating", json!({ "floating": true }))
        .await
        .unwrap();
    host.notify("lifecycle.hidden", json!({})).await;
    host.call("burrow.media", json!({ "uri": "croft://local/demo/a.mkv" }))
        .await
        .unwrap();
    assert!(host.killed.is_empty());
    host.call("burrow.play.floating", json!({ "floating": false }))
        .await
        .unwrap();
    host.notify("lifecycle.hidden", json!({})).await;
    host.until(|h| !h.killed.is_empty()).await;
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The picture on a video's tile (FR-23): one frame from FFmpeg.

use std::path::Path;

/// Where the picture is taken, in seconds: past a fade-in, and early enough for a short clip. A
/// file shorter than this prints nothing, and [`FIRST`] is asked for instead.
pub const FRAME_AT: f64 = 1.0;
pub const FIRST: f64 = 0.0;

/// Arguments that print one frame taken at `at` seconds as a PNG on stdout, scaled down in
/// FFmpeg to fit `edge` pixels, since the host passes the output through its message pipe.
// Copied from Wiki's Bloom (MPL-2.0), crates/bloom-core/src/video.rs.
#[must_use]
pub fn frame_args(path: &Path, at: f64, edge: u32) -> Vec<String> {
    let seek = format!("{:.3}", at.max(0.0));
    let scale =
        format!("scale=w='min({edge},iw)':h='min({edge},ih)':force_original_aspect_ratio=decrease");
    [
        "-v",
        "error",
        "-nostdin",
        "-ss",
        &seek,
        "-i",
        &path.to_string_lossy(),
        "-an",
        "-sn",
        "-map",
        "0:v:0",
        "-frames:v",
        "1",
        "-vf",
        &scale,
        "-c:v",
        "png",
        "-f",
        "image2pipe",
        "pipe:1",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fr23_a_video_picture_is_one_small_frame_taken_a_little_way_in() {
        let args = frame_args(Path::new("/v/a b.mkv"), FRAME_AT, 256);
        let seek = args.iter().position(|a| a == "-ss").unwrap_or(usize::MAX);
        let input = args.iter().position(|a| a == "-i").unwrap_or(0);
        assert!(
            seek < input,
            "a seek in the container, not reading up to it"
        );
        assert_eq!(args[input + 1], "/v/a b.mkv");
        assert!(args.windows(2).any(|w| w == ["-frames:v", "1"]));
        assert!(args.iter().any(|a| a.contains("min(256,iw)")));
        assert_eq!(args.last().map(String::as_str), Some("pipe:1"));
    }
}

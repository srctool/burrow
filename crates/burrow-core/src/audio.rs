// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! What a sound file shows in place of a picture (FR-28): its cover art, or a waveform. FFmpeg
//! reads the file; this only builds its arguments and reads what it prints.

use std::path::Path;

/// The rate the peaks are read at. A waveform needs the outline, not the sound: this is 1 kB a
/// second, so the 8 MiB kept of FFmpeg's output covers more than two hours.
pub const PEAK_RATE: u32 = 500;

/// Arguments that print the file's cover art as a PNG on stdout, within `edge` pixels.
// From Wiki's Bloom (MPL-2.0), crates/bloom-core/src/audio.rs, as are `peaks_args` and `peaks`.
#[must_use]
pub fn cover_args(path: &Path, edge: u32) -> Vec<String> {
    let scale =
        format!("scale=w='min({edge},iw)':h='min({edge},ih)':force_original_aspect_ratio=decrease");
    [
        "-v",
        "error",
        "-nostdin",
        "-i",
        &path.to_string_lossy(),
        "-an",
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

/// Arguments that print the loudness of the first sound stream as mono signed 16-bit samples, for
/// [`peaks`]. The sound is made positive first, so lowering the rate keeps its outline.
#[must_use]
pub fn peaks_args(path: &Path) -> Vec<String> {
    let rate = PEAK_RATE.to_string();
    [
        "-v",
        "error",
        "-nostdin",
        "-i",
        &path.to_string_lossy(),
        "-vn",
        "-map",
        "0:a:0",
        "-af",
        "aformat=channel_layouts=mono,aeval=abs(val(0))",
        "-ar",
        &rate,
        "-c:a",
        "pcm_s16le",
        "-f",
        "s16le",
        "pipe:1",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect()
}

/// `buckets` peaks, each the loudest sample of its share, scaled so the loudest of all is 1.0.
#[must_use]
pub fn peaks(samples: &[u8], buckets: usize) -> Vec<f32> {
    let (samples, _) = samples.as_chunks::<2>();
    let count = samples.len();
    if count == 0 || buckets == 0 {
        return Vec::new();
    }
    let buckets = buckets.min(count);
    let loudest: Vec<u16> = (0..buckets)
        .map(|bucket| {
            samples[bucket * count / buckets..(bucket + 1) * count / buckets]
                .iter()
                .map(|sample| i16::from_le_bytes(*sample).unsigned_abs())
                .max()
                .unwrap_or(0)
        })
        .collect();
    let top = loudest.iter().copied().max().unwrap_or(0).max(1);
    loudest
        .iter()
        .map(|peak| f32::from(*peak) / f32::from(top))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn samples(values: &[i16]) -> Vec<u8> {
        values.iter().flat_map(|v| v.to_le_bytes()).collect()
    }

    #[test]
    fn fr28_cover_art_is_one_small_picture_without_the_sound() {
        let args = cover_args(Path::new("/m/a b.mp3"), 256);
        assert!(args.windows(2).any(|w| w == ["-map", "0:v:0"]));
        assert!(args.windows(2).any(|w| w == ["-frames:v", "1"]));
        assert!(args.iter().any(|a| a.contains("min(256,iw)")));
        assert!(args.iter().any(|a| a == "/m/a b.mp3"));
        assert_eq!(args.last().map(String::as_str), Some("pipe:1"));
    }

    #[test]
    fn fr28_the_loudness_is_taken_before_the_rate_is_lowered() {
        // Lowering the rate first would filter away everything above half of it.
        let args = peaks_args(Path::new("/m/a.mp3"));
        assert!(args.iter().any(|a| a.contains("abs(val(0))")));
    }

    #[test]
    fn fr28_a_waveform_is_the_loudest_sample_of_each_slice() {
        let got = peaks(&samples(&[0, -100, 50, 25, 200, 0]), 3);
        assert_eq!(got, [0.5, 0.25, 1.0]);
        assert_eq!(peaks(&samples(&[0, 0]), 2), [0.0, 0.0]);
        assert!(peaks(&[], 4).is_empty());
        assert_eq!(peaks(&samples(&[5]), 4), [1.0]);
    }
}

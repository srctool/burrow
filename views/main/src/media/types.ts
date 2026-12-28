// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** What `burrow.play` and its state events carry (see the sidecar's `play.rs`). */

export interface PlayCaps {
  mime: string[];
  mse: string[];
}

export interface AudioTrack {
  id: number;
  codec: string;
  language?: string;
  title?: string;
  channels?: number;
  default: boolean;
}

export interface SubtitleTrack {
  id: number;
  codec: string;
  language?: string;
  title?: string;
  /** A picture (PGS, VobSub): drawn into the video, not shown as text. */
  image: boolean;
}

export interface PlayResult {
  playId: string;
  plan: "direct" | "remux" | "transcode";
  streamId?: string;
  mime: string;
  durationMs?: number;
  tracks: { audio: AudioTrack[]; subtitles: SubtitleTrack[] };
}

export interface PlayState {
  playId: string;
  state: "starting" | "playing" | "ended" | "failed";
  /** Only a transcode has one. */
  quality?: "source" | "1080p" | "720p";
  error?: { code: string; message: string };
}

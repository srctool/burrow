// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Speed and loop for the file being played (FR-27). The next file starts fresh. */
export interface Playback {
  speed: number;
  loop: boolean;
}

export const FRESH: Playback = { speed: 1, loop: false };

export const SPEEDS: readonly number[] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** The speeds to offer, with `current` among them. */
export function speedsWith(current: number): readonly number[] {
  return SPEEDS.includes(current) ? SPEEDS : [...SPEEDS, current].sort((a, b) => a - b);
}

/** Whether to offer picture-in-picture (FR-29): the page and the element must both allow it. */
export function canFloat(page: { pictureInPictureEnabled?: boolean }, video: object): boolean {
  return page.pictureInPictureEnabled === true && "requestPictureInPicture" in video;
}

export function applyPlayback(
  video: { playbackRate: number; defaultPlaybackRate: number; loop: boolean },
  { speed, loop }: Playback,
): void {
  video.defaultPlaybackRate = speed;
  video.playbackRate = speed;
  video.loop = loop;
}

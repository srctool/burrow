// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The bars of a waveform (FR-28), as an SVG path in a box one wide per peak and 100 high. */
export function wavePath(peaks: readonly number[]): string {
  return peaks
    .map((peak, at) => {
      const height = Math.max(1, peak * 96);
      return `M${at + 0.5} ${50 - height / 2}v${height}`;
    })
    .join("");
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Zooming a picture and naming what a media file is (FR-24). */
import { formatLength } from "./sections.js";

/** `x` and `y` move the picture's centre away from the middle of the box, in pixels. */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}

/** The picture's size as drawn at fit, and the box it is drawn in. */
export interface Fit {
  width: number;
  height: number;
  boxWidth: number;
  boxHeight: number;
}

export const FIT: Zoom = { scale: 1, x: 0, y: 0 };
const MOST = 16;

/** A wheel's movement as a factor; a pinch arrives as a wheel too. */
export const wheelFactor = (deltaY: number): number => Math.exp(-deltaY / 200);

const within = (value: number, most: number) => Math.min(most, Math.max(-most, value)) || 0;

/** Keeps the picture from being dragged past its own edge. */
function held(zoom: Zoom, fit: Fit): Zoom {
  return {
    scale: zoom.scale,
    x: within(zoom.x, Math.max(0, (fit.width * zoom.scale - fit.boxWidth) / 2)),
    y: within(zoom.y, Math.max(0, (fit.height * zoom.scale - fit.boxHeight) / 2)),
  };
}

/** Zooms by `factor` around a point given from the middle of the box. */
export function zoomAt(zoom: Zoom, factor: number, x: number, y: number, fit: Fit): Zoom {
  const scale = Math.min(MOST, Math.max(1, zoom.scale * factor));
  if (scale === 1) return FIT;
  const by = scale / zoom.scale;
  return held({ scale, x: x - (x - zoom.x) * by, y: y - (y - zoom.y) * by }, fit);
}

export const pan = (zoom: Zoom, dx: number, dy: number, fit: Fit): Zoom =>
  held({ scale: zoom.scale, x: zoom.x + dx, y: zoom.y + dy }, fit);

/** What is known of a picture, video or sound file. */
export interface Media {
  width?: number;
  height?: number;
  durationMs?: number;
  codecs?: string[];
}

export function detailLines(media: Media | undefined): [string, string][] {
  const lines: [string, string][] = [];
  if (media?.width && media.height) {
    lines.push(["Picture size", `${media.width} × ${media.height}`]);
  }
  if (media?.durationMs) lines.push(["Length", formatLength(media.durationMs)]);
  if (media?.codecs?.length) lines.push(["Codec", media.codecs.join(", ")]);
  return lines;
}

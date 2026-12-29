// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { applyPlayback, FRESH, SPEEDS, speedsWith } from "./playback.js";

const element = () => ({ playbackRate: 1, defaultPlaybackRate: 1, loop: false });

test("FR-27 speeds run from 0.25x to 2x, with normal among them", () => {
  assert.equal(SPEEDS[0], 0.25);
  assert.equal(SPEEDS.at(-1), 2);
  assert.ok(SPEEDS.includes(1));
});

test("FR-27 the speed stays when the element loads a new stream", () => {
  const video = element();
  applyPlayback(video, { speed: 1.5, loop: true });
  // Loading a source takes the default rate, so both are set.
  assert.deepEqual(video, { playbackRate: 1.5, defaultPlaybackRate: 1.5, loop: true });
});

test("FR-27 the next file starts at normal speed without loop", () => {
  const video = element();
  applyPlayback(video, { speed: 2, loop: true });
  applyPlayback(video, FRESH);
  assert.deepEqual(video, element());
});

test("FR-27 a speed picked in the webview's own menu is listed too", () => {
  assert.equal(speedsWith(1), SPEEDS);
  assert.deepEqual(speedsWith(1.1).slice(3, 6), [1, 1.1, 1.25]);
});

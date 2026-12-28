// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { detailLines, FIT, pan, wheelFactor, zoomAt } from "./zoom.js";

// A picture that fills an 800 × 600 box when it fits.
const fit = { width: 800, height: 600, boxWidth: 800, boxHeight: 600 };

test("FR-24 scrolling up or pinching out zooms in, the other way zooms out", () => {
  assert.ok(wheelFactor(-100) > 1);
  assert.ok(wheelFactor(100) < 1);
  assert.equal(wheelFactor(0), 1);
});

test("FR-24 zooming keeps the point under the pointer where it is", () => {
  const zoomed = zoomAt(FIT, 2, 100, -50, fit);
  assert.deepEqual(zoomed, { scale: 2, x: -100, y: 50 });
});

test("FR-24 a picture never gets smaller than fit or larger than 16 times", () => {
  assert.deepEqual(zoomAt(FIT, 0.5, 100, 100, fit), FIT);
  assert.equal(zoomAt(FIT, 100, 0, 0, fit).scale, 16);
  assert.deepEqual(zoomAt(zoomAt(FIT, 4, 300, 200, fit), 0.01, 0, 0, fit), FIT);
});

test("FR-24 dragging pans, and stops at the picture's edge", () => {
  const zoomed = zoomAt(FIT, 2, 0, 0, fit);
  assert.deepEqual(pan(zoomed, 30, -20, fit), { scale: 2, x: 30, y: -20 });
  assert.deepEqual(pan(zoomed, 5000, -5000, fit), { scale: 2, x: 400, y: -300 });
  assert.deepEqual(pan(FIT, 30, 30, fit), FIT);
});

test("FR-24 a narrow picture does not pan sideways until it is wider than the box", () => {
  const narrow = { width: 200, height: 600, boxWidth: 800, boxHeight: 600 };
  assert.equal(pan(zoomAt(FIT, 2, 0, 0, narrow), 50, 0, narrow).x, 0);
});

test("FR-24 the details name the picture size, the length and the codecs", () => {
  assert.deepEqual(detailLines({ width: 1920, height: 1080 }), [["Picture size", "1920 × 1080"]]);
  assert.deepEqual(
    detailLines({ width: 1920, height: 1080, durationMs: 65_000, codecs: ["h264", "aac"] }),
    [
      ["Picture size", "1920 × 1080"],
      ["Length", "1:05"],
      ["Codec", "h264, aac"],
    ],
  );
  assert.deepEqual(detailLines({ codecs: [] }), []);
  assert.deepEqual(detailLines(undefined), []);
});

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { wavePath } from "./wave.js";

test("FR-28 a waveform is one bar a peak, centred, with silence still showing", () => {
  assert.equal(wavePath([1, 0, 0.5]), "M0.5 2v96M1.5 49.5v1M2.5 26v48");
  assert.equal(wavePath([]), "");
});

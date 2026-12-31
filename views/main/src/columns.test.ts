// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { clampColumn, columnsTemplate, fitted } from "./columns.js";
import { freshSession, restore } from "./model.js";

const ROOT = "croft://local/p/";

test("FR-10: a column keeps the width it was dragged to, the others stay as they were", () => {
  assert.equal(
    columnsTemplate({}),
    "minmax(140px, 1fr) minmax(0, 90px) minmax(0, 140px) minmax(0, 180px)",
  );
  assert.equal(
    columnsTemplate({ size: 120 }),
    "minmax(140px, 1fr) 120px minmax(0, 140px) minmax(0, 180px)",
  );
});

test("FR-10: a column has a smallest and a largest width", () => {
  assert.equal(clampColumn("name", 10), 140);
  assert.equal(clampColumn("size", 10), 50);
  assert.equal(clampColumn("kind", 5000), 900);
});

test("FR-10: double-click fits the longest text", () => {
  assert.equal(
    fitted("kind", ["a", "a".repeat(30)], (t) => t.length * 7, 8),
    218,
  );
  assert.equal(
    fitted("kind", [], () => 0, 8),
    50,
  );
});

test("FR-10: widths are kept, and nonsense is dropped", () => {
  const kept = { ...freshSession(ROOT), columns: { size: 130, kind: "wide", nope: 4 } };
  assert.deepEqual(restore(kept, [ROOT])?.columns, { size: 130 });
});

test("NFR-3: the preview panel is hidden until asked for", () => {
  assert.equal(freshSession(ROOT).panel, false);
  // Saved while "shown" was only the old default: hidden once.
  const { previewOptIn: _, ...old } = { ...freshSession(ROOT), panel: true };
  assert.equal(restore(old, [ROOT])?.panel, false);
  // Chosen since: remembered.
  assert.equal(restore({ ...freshSession(ROOT), panel: true }, [ROOT])?.panel, true);
});

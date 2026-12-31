// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { DoubleShift, looksLikePath, matching } from "./anywhere-model.js";

const shift = (over = {}) => ({ key: "Shift", repeat: false, held: false, typing: false, ...over });

test("FR-30: Shift twice, quickly and alone, opens the search", () => {
  const keys = new DoubleShift();
  assert.equal(keys.press(shift(), 0), false);
  assert.equal(keys.press(shift(), 300), true);
  // The pair is used up.
  assert.equal(keys.press(shift(), 400), false);
});

test("FR-30: a slow, interrupted, held or typed double press does not count", () => {
  const keys = new DoubleShift();
  keys.press(shift(), 0);
  assert.equal(keys.press(shift(), 900), false);
  keys.press(shift({ key: "a" }), 950);
  assert.equal(keys.press(shift(), 1000), false);
  keys.reset();
  assert.equal(keys.press(shift(), 1100), false);
  assert.equal(keys.press(shift({ repeat: true }), 1150), false);
  assert.equal(keys.press(shift({ typing: true }), 1200), false);
  assert.equal(keys.press(shift(), 1250), false);
  assert.equal(keys.press(shift({ held: true }), 1300), false);
});

test("FR-30: what is typed matches by name, those that start with it first", () => {
  const all = [{ label: "New folder" }, { label: "Show hidden files" }, { label: "Folder A" }];
  assert.deepEqual(
    matching(all, "folder").map((e) => e.label),
    ["Folder A", "New folder"],
  );
  assert.deepEqual(matching(all, "  "), []);
});

test("FR-30: a path is told from a name", () => {
  for (const path of ["/a/b", "~/x", '"/a b"', "file:///a", "C:\\x", "~"]) {
    assert.equal(looksLikePath(path), true, path);
  }
  for (const name of ["notes", "a/b", ""]) assert.equal(looksLikePath(name), false, name);
});

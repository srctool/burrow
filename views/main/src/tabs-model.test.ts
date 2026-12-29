// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { fitTabs, matchTabs, tabAt } from "./tabs-model.js";

test("FR-31 every tab shows when they all fit", () => {
  assert.deepEqual(fitTabs([50, 50, 50], 154, 0, 2), [0, 1, 2]);
});

test("FR-31 tabs that don't fit leave the row, the active one never does", () => {
  assert.deepEqual(fitTabs([50, 50, 50, 50], 110, 3, 2), [0, 3]);
  assert.deepEqual(fitTabs([50, 50, 50], 10, 1, 2), [1]);
});

test("FR-31 the menu finds a tab by its name or folder, keeping each one's place", () => {
  const tabs = [
    { title: "Documents", where: "home/Documents" },
    { title: "work", where: "home/Documents/work" },
    { title: "Music", where: "home/Music" },
  ];
  assert.deepEqual(
    matchTabs(tabs, "DOC").map((t) => t.index),
    [0, 1],
  );
  assert.deepEqual(
    matchTabs(tabs, "  ").map((t) => t.index),
    [0, 1, 2],
  );
  assert.deepEqual(matchTabs(tabs, "none"), []);
});

test("FR-31 a dragged tab goes where it is dropped, or stays", () => {
  const boxes = [{ left: 0, right: 50 }, undefined, { left: 52, right: 100 }];
  assert.equal(tabAt(boxes, 60), 2);
  assert.equal(tabAt(boxes, 500), -1);
});

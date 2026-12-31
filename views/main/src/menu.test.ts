// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { forSelection, historyKey, inSections, keyLabel } from "./menu.js";

const run = () => {};
const labels = (entries: ({ label: string } | null)[]) => entries.map((e) => e?.label ?? "-");

test("FR-12: the menu is split into sections, with no double or outer lines", () => {
  const entries = [
    { label: "Trash", section: 4, run },
    { label: "Open", section: 1, run },
    { label: "Cut", section: 2, run },
    { label: "Copy", section: 2, run },
  ];
  assert.deepEqual(labels(inSections(entries)), ["Open", "-", "Cut", "Copy", "-", "Trash"]);
  assert.deepEqual(labels(inSections([])), []);
});

test("FR-12: with several selected, the menu says how many and drops single-item entries", () => {
  const entries = [
    { label: "Open", many: "Open 3 items", section: 1, run },
    { label: "Rename…", section: 3, run },
  ];
  assert.deepEqual(labels(forSelection(entries, 3)), ["Open 3 items"]);
  assert.deepEqual(labels(forSelection(entries, 1)), ["Open", "Rename…"]);
});

test("NFR-3: menus show the keys of the system in use", () => {
  assert.equal(keyLabel("⇧⌘Z", "mac"), "⇧⌘Z");
  assert.equal(keyLabel("⌘C", "windows"), "Ctrl+C");
  assert.equal(keyLabel("⇧⌘N", "linux"), "Ctrl+Shift+N");
  assert.equal(keyLabel("⌘⌫", "windows"), "Delete");
  assert.equal(keyLabel("F2", "linux"), "F2");
  assert.equal(keyLabel("⇧⌘Z", "windows"), "Ctrl+Y");
  assert.equal(keyLabel("⇧⌘Z", "linux"), "Ctrl+Shift+Z");
});

test("NFR-3: undo and redo use each system's keys", () => {
  const press = (key: string, shift = false) => ({ key, shiftKey: shift });
  assert.equal(historyKey(press("z"), "mac"), "undo");
  assert.equal(historyKey(press("Z", true), "mac"), "redo");
  assert.equal(historyKey(press("y"), "mac"), undefined);
  assert.equal(historyKey(press("y"), "windows"), "redo");
  assert.equal(historyKey(press("y"), "linux"), undefined);
  assert.equal(historyKey(press("Z", true), "linux"), "redo");
});

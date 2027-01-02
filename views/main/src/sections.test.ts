// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { freshSession, type Item, restore, viewOf } from "./model.js";
import {
  above,
  folderTree,
  formatLength,
  gridRows,
  rowStep,
  sectionsOf,
  trashQuestion,
} from "./sections.js";

const ROOT = "file:///p/";
const item = (path: string): Item => ({
  uri: `${ROOT}${path}`,
  name: path.split("/").at(-1) ?? path,
  kind: "file",
  size: 1,
  modified: 1,
  hidden: false,
  link: false,
});

test("FR-38 files are in one section per folder, a folder before what is inside it", () => {
  const items = ["b/10/x.png", "b/2/y.png", "top.png", "a/z.png", "b/2/a.png"].map(item);
  const sections = sectionsOf(items, ROOT);
  assert.deepEqual(
    sections.map((s) => s.name),
    ["p", "a", "b/2", "b/10"],
  );
  // Within a section the order they came in stays: it is the view's sort.
  assert.deepEqual(
    sections[2]?.items.map((i) => i.name),
    ["y.png", "a.png"],
  );
});

test("FR-38 across marked folders a section goes by its folder's name", () => {
  const sections = sectionsOf(["one/sub/b.png", "two/c.png", "one/a.png"].map(item));
  assert.deepEqual(
    sections.map((s) => s.name),
    ["one", "sub", "two"],
  );
});

test("FR-38 the grid has a heading per section, then its tiles", () => {
  const rows = gridRows(sectionsOf(["1", "2", "3", "a/4"].map(item), ROOT), 2);
  assert.deepEqual(
    rows.map((row) =>
      "tiles" in row ? row.tiles.map((i) => i.name).join() : `[${row.head.name}]`,
    ),
    ["[p]", "1,2", "3", "[a]", "4"],
  );
});

test("FR-38 up and down keep the column across sections", () => {
  const rows = [["a", "b", "c"], [], ["d"], [], ["e", "f", "g"]];
  assert.equal(rowStep(rows, "b", 1), "d");
  assert.equal(rowStep(rows, "d", 1), "e");
  assert.equal(rowStep(rows, "g", -1), "d");
  assert.equal(rowStep(rows, "a", -1), "a");
  assert.equal(rowStep(rows, undefined, 1), "a");
});

test("FR-38 a video's length reads as minutes and seconds, with hours when there are any", () => {
  assert.equal(formatLength(7.4), "0:07");
  assert.equal(formatLength(65), "1:05");
  assert.equal(formatLength(3723), "1:02:03");
  assert.equal(formatLength(Number.NaN), "");
});

test("FR-38 a media folder opens as a grid, and keeps its own view choice", () => {
  const session = freshSession(ROOT);
  const [tab] = session.tabs;
  assert.ok(tab);
  assert.equal(viewOf(tab, false), "list");
  assert.equal(viewOf(tab, true), "grid");
  assert.equal(viewOf({ ...tab, mediaView: "gallery" }, true), "gallery");
  assert.equal(viewOf({ ...tab, mediaView: "gallery" }, false), "list");
  const kept = { ...session, tabs: [{ ...tab, mediaView: "gallery" }] };
  assert.equal(restore(JSON.parse(JSON.stringify(kept)), [ROOT])?.tabs[0]?.mediaView, "gallery");
  const odd = restore({ ...session, tabs: [{ ...tab, mediaView: "x" }] }, [ROOT]);
  assert.equal(odd?.tabs[0]?.mediaView, undefined);
});

test("FR-38 the folder tree nests every subfolder and counts what is under it", () => {
  const items = ["a/1", "a/deep/2", "a/deep/3", "b/c/4", "top"].map(item);
  const tree = folderTree(sectionsOf(items, ROOT), ROOT);
  const shape = (nodes: typeof tree): unknown[] =>
    nodes.map((n) => [n.name, n.count, shape(n.children)]);
  assert.deepEqual(shape(tree), [
    ["a", 3, [["deep", 2, []]]],
    ["b", 1, [["c", 1, []]]],
  ]);
  assert.equal(tree[0]?.children[0]?.uri, "file:///p/a/deep");
});

test("FR-38 asking about a folder says where it is and how much is in it", () => {
  const ask = trashQuestion("trip", "/p/trip", 6);
  assert.equal(ask.title, "Move “trip” to the Trash?");
  assert.equal(ask.note, "/p/trip\n6 files in all, including any not shown here.");
  assert.equal(ask.submit, "Move to Trash");
  assert.match(trashQuestion("t", "/t", 1).note, /\n1 file in all/);
});

test("FR-38 after a folder goes, the one above is chosen; none stands for the top", () => {
  assert.equal(above("file:///p/trip/raw", "file:///p/"), "file:///p/trip");
  assert.equal(above("file:///p/trip", "file:///p/"), undefined);
});

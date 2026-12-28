// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { freshSession, type Item, restore } from "./model.js";
import { formatLength, gridRows, rowStep, sectionsOf, shownIn, shows } from "./sections.js";

const ROOT = "file:///p/";
const item = (path: string): Item => ({
  uri: `${ROOT}${path}`,
  name: path.split("/").at(-1) ?? path,
  kind: path.endsWith("/") ? "folder" : "file",
  size: 1,
  modified: 1,
  hidden: false,
  link: false,
});

test("FR-23 the filter keeps one kind of file, and All keeps everything", () => {
  const all = ["a.png", "b.mp4", "c.mp3", "d.txt"].map(item);
  const kept = (show?: "images" | "videos" | "audio") =>
    all.filter((i) => shows(i, show)).map((i) => i.name);
  assert.equal(kept().length, 4);
  assert.deepEqual(kept("images"), ["a.png"]);
  assert.deepEqual(kept("videos"), ["b.mp4"]);
  assert.deepEqual(kept("audio"), ["c.mp3"]);
  assert.equal(shows({ ...item("sub"), kind: "folder" }, "images"), false);
});

test("FR-23 files are in one section per folder, the folder itself first", () => {
  const items = ["b/10/x.png", "b/2/y.png", "top.png", "a/z.png", "b/2/a.png"].map(item);
  const sections = sectionsOf(items, ROOT);
  assert.deepEqual(
    sections.map((s) => s.name),
    ["", "a", "b/2", "b/10"],
  );
  // Within a section the order they came in stays: it is the view's sort.
  assert.deepEqual(
    sections[2]?.items.map((i) => i.name),
    ["y.png", "a.png"],
  );
  assert.equal(sections[2]?.uri, `${ROOT}b/2`);
});

test("FR-23 a closed section's files are not among those shown", () => {
  const sections = sectionsOf(["top.png", "a/z.png"].map(item), ROOT);
  assert.deepEqual(
    shownIn(sections, new Set([`${ROOT}a`])).map((i) => i.name),
    ["top.png"],
  );
});

test("FR-23 the grid has a heading per section, and none of a closed one's tiles", () => {
  const sections = sectionsOf(["1", "2", "3", "a/4", "b/5"].map(item), ROOT);
  const rows = gridRows(sections, 2, new Set([`${ROOT}a`]));
  assert.deepEqual(
    rows.map((row) =>
      "tiles" in row ? row.tiles.map((i) => i.name).join() : `[${row.head.name}]`,
    ),
    ["[]", "1,2", "3", "[a]", "[b]", "5"],
  );
});

test("FR-23 up and down keep the column across sections", () => {
  const rows = [["a", "b", "c"], ["d"], ["e", "f", "g"]];
  assert.equal(rowStep(rows, "b", 1), "d");
  assert.equal(rowStep(rows, "d", 1), "e");
  assert.equal(rowStep(rows, "g", -1), "d");
  assert.equal(rowStep(rows, "a", -1), "a");
  assert.equal(rowStep(rows, "f", 1), "f");
  assert.equal(rowStep(rows, undefined, 1), "a");
});

test("FR-23 a length reads as minutes and seconds, with hours when there are any", () => {
  assert.equal(formatLength(7_400), "0:07");
  assert.equal(formatLength(65_000), "1:05");
  assert.equal(formatLength(3_723_000), "1:02:03");
});

test("FR-23 the subfolders switch and the filter come back with the session", () => {
  const session = freshSession(ROOT);
  const [tab] = session.tabs;
  assert.ok(tab);
  const kept = { ...session, tabs: [{ ...tab, deep: true, show: "videos" }] };
  const back = restore(JSON.parse(JSON.stringify(kept)), [ROOT]);
  assert.equal(back?.tabs[0]?.deep, true);
  assert.equal(back?.tabs[0]?.show, "videos");
  const odd = restore({ ...session, tabs: [{ ...tab, deep: "yes", show: "x" }] }, [ROOT]);
  assert.equal(odd?.tabs[0]?.deep, undefined);
  assert.equal(odd?.tabs[0]?.show, undefined);
});

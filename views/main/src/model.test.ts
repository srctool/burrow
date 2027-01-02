// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  closeTab,
  crumbs,
  formatSize,
  freshSession,
  go,
  goBack,
  goForward,
  type Item,
  kindLabel,
  moveTab,
  NOTHING,
  newTab,
  onEmptySpace,
  parentOf,
  previewKind,
  restore,
  select,
  shortDate,
  sortItems,
  stepped,
  viewAmong,
  viewsFor,
} from "./model.js";

const ROOT = "croft://local/p1/";
const item = (name: string, kind: Item["kind"] = "file", size = 0): Item => ({
  uri: ROOT + name,
  name,
  kind,
  size,
  modified: 0,
  hidden: false,
  link: false,
});

test("FR-4 folders sort first and names in natural order", () => {
  const items = [item("f10"), item("f2"), item("z", "folder")];
  const names = sortItems(items, { key: "name", down: false }).map((i) => i.name);
  assert.deepEqual(names, ["z", "f2", "f10"]);
  const bySize = sortItems([item("a", "file", 1), item("b", "file", 2)], {
    key: "size",
    down: true,
  });
  assert.equal(bySize[0]?.name, "b");
});

test("FR-4 back, forward and up", () => {
  let tab = go(go(newTab(ROOT), `${ROOT}a`), `${ROOT}a/b`);
  tab = goBack(tab);
  assert.equal(tab.uri, `${ROOT}a`);
  assert.equal(goForward(tab).uri, `${ROOT}a/b`);
  assert.equal(parentOf(`${ROOT}a/b`, [ROOT]), `${ROOT}a`);
  assert.equal(parentOf(`${ROOT}a`, [ROOT]), ROOT);
  assert.equal(parentOf(ROOT, [ROOT]), undefined);
  assert.deepEqual(
    crumbs(`${ROOT}a/b`, ROOT, "p").map((c) => c.uri),
    [ROOT, `${ROOT}a`, `${ROOT}a/b`],
  );
});

test("FR-3 tabs close, move and come back after a restart", () => {
  let session = freshSession(ROOT);
  session = { ...session, tabs: [newTab(ROOT), newTab(`${ROOT}a`), newTab(`${ROOT}b`)] };
  assert.equal(closeTab({ ...session, active: 2 }, 0).active, 1);
  assert.equal(moveTab(session, 0, 2).active, 2);
  const back = restore(JSON.parse(JSON.stringify({ ...session, active: 1 })), [ROOT]);
  assert.equal(back?.tabs.length, 3);
  assert.equal(back?.active, 1);
  assert.equal(restore(session, ["croft://local/other/"]), null);
});

test("FR-7 what previews as what", () => {
  assert.equal(previewKind(item("a.MD")), "markdown");
  assert.equal(previewKind(item("a.pdf")), "pdf");
  assert.equal(previewKind(item("LICENSE")), "text");
  assert.equal(previewKind(item("a.bin")), "none");
  assert.equal(formatSize(1_500_000), "1.5 MB");
});

test("FR-9 selection by click, toggle, range and arrows", () => {
  const order = ["a", "b", "c", "d"];
  const one = select(NOTHING, order, "b", "one");
  assert.deepEqual([...select(one, order, "d", "range").uris], ["b", "c", "d"]);
  assert.deepEqual([...select(one, order, "b", "toggle").uris], []);
  assert.equal(stepped(order, "d", 1), "d");
  assert.equal(stepped(order, undefined, 1), "a");
});

test("FR-37 kinds read as words", () => {
  assert.equal(kindLabel(item("a", "folder")), "Folder");
  assert.equal(kindLabel(item("a.PNG")), "PNG image");
  assert.equal(kindLabel(item("a.mp4")), "MP4 video");
  assert.equal(kindLabel(item("a.mp3")), "MP3 audio");
  assert.equal(kindLabel(item("a.md")), "Markdown document");
  assert.equal(kindLabel(item("a.pdf")), "PDF document");
  assert.equal(kindLabel(item("a.txt")), "Plain text");
  assert.equal(kindLabel(item("LICENSE")), "Plain text");
  assert.equal(kindLabel(item("a.json")), "JSON file");
  assert.equal(kindLabel(item("a.zip", "archive")), "ZIP archive");
  assert.equal(kindLabel(item("a.xyz")), "XYZ file");
  assert.equal(kindLabel(item("noext")), "Document");
});

test("FR-37 recent dates read Today and Yesterday, older ones leave out the time", () => {
  const now = new Date(2026, 11, 30, 12, 0).getTime();
  assert.match(shortDate(new Date(2026, 11, 30, 0, 5).getTime(), now), /^Today, /);
  assert.match(shortDate(new Date(2026, 11, 29, 23, 59).getTime(), now), /^Yesterday, /);
  const older = new Date(2026, 11, 28, 9, 30).getTime();
  assert.equal(
    shortDate(older, now),
    new Date(older).toLocaleDateString(undefined, { dateStyle: "medium" }),
  );
  assert.equal(shortDate(0, now), "");
});

test("FR-38 a screen offers only the views that work on it", () => {
  assert.deepEqual(viewsFor("folder"), ["list", "grid", "columns", "gallery"]);
  assert.deepEqual(viewsFor("media"), ["grid", "gallery"]);
  assert.deepEqual(viewsFor("tag"), ["grid", "gallery"]);
  assert.deepEqual(viewsFor("mediaTag"), ["list", "grid"]);
  assert.deepEqual(viewsFor("search"), ["list"]);
  assert.equal(viewAmong("columns", viewsFor("media")), "grid");
  assert.equal(viewAmong("gallery", viewsFor("media")), "gallery");
});

test("FR-12 no click inside a gallery is a click on empty space", () => {
  // The path of a click, innermost first; `matches` as for a plain tag selector.
  const path = (...tags: string[]) =>
    tags.map((tag) => ({
      matches: (selector: string) => selector.split(",").some((s) => s.trim() === tag),
    }));
  assert.equal(onEmptySpace(path("img", "div", "burrow-preview", ".gallery")), false);
  assert.equal(onEmptySpace(path("div", "div")), true);
});

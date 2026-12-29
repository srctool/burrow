// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  clampTile,
  closeTab,
  crumbs,
  formatSize,
  freshSession,
  go,
  goBack,
  goForward,
  handedFile,
  type Item,
  kindByName,
  MENU_COMMANDS,
  menuCommand,
  menuSwitch,
  moveTab,
  NOTHING,
  needsDecoder,
  newTab,
  openInTabs,
  otherPane,
  panelShown,
  parentOf,
  previewKind,
  restore,
  SWITCHERS,
  select,
  sortedOnce,
  sortItems,
  splitTab,
  stepped,
  switchPane,
  tilesPerRow,
  togglePanel,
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

test("FR-19 formats the webview lacks are still video and sound", () => {
  for (const name of ["a.avi", "a.WMV", "a.m2ts", "a.mpg", "a.flv", "a.3gp"])
    assert.equal(previewKind(item(name)), "video", name);
  for (const name of ["a.wma", "a.aiff", "a.ape", "a.wv"])
    assert.equal(previewKind(item(name)), "audio", name);
});

test("FR-9 selection by click, toggle, range and arrows", () => {
  const order = ["a", "b", "c", "d"];
  const one = select(NOTHING, order, "b", "one");
  assert.deepEqual([...select(one, order, "d", "range").uris], ["b", "c", "d"]);
  assert.deepEqual([...select(one, order, "b", "toggle").uris], []);
  assert.equal(stepped(order, "d", 1), "d");
  assert.equal(stepped(order, undefined, 1), "a");
});

test("FR-17: an archive Croft hands over opens in a new tab", () => {
  const session = freshSession(ROOT);
  const made = openInTabs(session, [`${ROOT}a.zip`, `${ROOT}b.7z`], [ROOT]);
  assert.deepEqual(
    made?.tabs.map((t) => t.uri),
    [ROOT, `${ROOT}a.zip`, `${ROOT}b.7z`],
  );
  assert.equal(made?.active, 2);
});

test("FR-17: an archive that already has a tab is brought to the front", () => {
  const first = openInTabs(freshSession(ROOT), [`${ROOT}a.zip`, `${ROOT}b.7z`], [ROOT]);
  assert.ok(first);
  const again = openInTabs(first, [`${ROOT}a.zip`], [ROOT]);
  assert.equal(again?.tabs.length, 3);
  assert.equal(again?.active, 1);
});

test("FR-17: an address outside the opened folders is not taken", () => {
  assert.equal(openInTabs(freshSession(ROOT), ["croft://local/other/a.zip"], [ROOT]), undefined);
});

test("FR-17: the query on a handed address is left off", () => {
  const made = openInTabs(freshSession(ROOT), [`${ROOT}a.zip?review=1`], [ROOT]);
  assert.equal(made?.tabs[1]?.uri, `${ROOT}a.zip`);
});

test("ADR-51: New Tab, hidden files and preview from the menu change the session", () => {
  const session = freshSession(ROOT);
  assert.equal(menuCommand(session, "burrow.newTab")?.tabs.length, 2);
  assert.equal(menuCommand(session, "burrow.newTab")?.active, 1);
  assert.equal(menuCommand(session, "burrow.toggleHidden")?.hidden, true);
  assert.equal(menuCommand(session, "burrow.togglePreview")?.panel, false);
  assert.equal(menuCommand(session, "burrow.newFolder"), undefined);
});

test("ADR-51: View and Sort By picks change the tab's view and the order", () => {
  const session = freshSession(ROOT);
  assert.equal(menuSwitch(session, "view", "grid")?.tabs[0]?.view, "grid");
  assert.deepEqual(menuSwitch(session, "sort", "size")?.sort, { key: "size", down: false });
  assert.deepEqual(menuSwitch(session, "sort", "name")?.sort, { key: "name", down: true });
  assert.equal(menuSwitch(session, "view", "nonsense"), undefined);
  assert.equal(menuSwitch(session, "other", "grid"), undefined);
});

test("ADR-51: every command and switcher in the manifest is one Burrow answers", () => {
  const manifest = readFileSync(new URL("../../../sprout.toml", import.meta.url), "utf8");
  const ids = (table: string) =>
    manifest
      .split(`[[contributes.${table}]]`)
      .slice(1)
      .map((entry) => /^id = "([^"]+)"/m.exec(entry)?.[1]);
  assert.deepEqual(ids("commands"), [...MENU_COMMANDS]);
  assert.deepEqual(
    ids("switchers"),
    SWITCHERS.map((s) => s.id),
  );
});

test("U3: the grid's thumbnail size is kept, within bounds", () => {
  const session = freshSession(ROOT);
  assert.equal(session.tile, 96);
  assert.equal(restore({ ...session, tile: 160 }, [ROOT])?.tile, 160);
  assert.equal(restore({ ...session, tile: 9000 }, [ROOT])?.tile, 256);
  assert.equal(restore({ ...session, tile: undefined }, [ROOT])?.tile, 96);
  assert.equal(clampTile(10), 64);
});

test("U3: bigger thumbnails mean fewer in a row, and always at least one", () => {
  // A tile is its thumbnail plus 16, with 8 between and 8 at each side.
  assert.equal(tilesPerRow(1000, 96), 8);
  assert.equal(tilesPerRow(1000, 256), 3);
  assert.equal(tilesPerRow(50, 256), 1);
});

test("NFR-1: a folder is sorted once for each order, not at every draw", () => {
  const items = [item("b"), item("a")];
  const first = sortedOnce(items, { key: "name", down: false });
  assert.deepEqual(
    first.map((i) => i.name),
    ["a", "b"],
  );
  assert.equal(sortedOnce(items, { key: "name", down: false }), first);
  assert.equal(sortedOnce(items, { key: "name", down: true })[0]?.name, "b");
  assert.notEqual(sortedOnce([...items], { key: "name", down: false }), first);
});

test("FR-20: splitting shows the folder twice, and splitting again closes the other side", () => {
  const tab = go(newTab(ROOT, "grid"), `${ROOT}a`);
  const split = splitTab(tab);
  assert.deepEqual(split.split, { other: newTab(`${ROOT}a`, "grid"), side: 0, panel: false });
  assert.equal(split.uri, `${ROOT}a`);
  assert.deepEqual(split.back, [ROOT]);
  assert.deepEqual(splitTab(split), tab);
});

test("FR-20: each side keeps its own folder, history and view", () => {
  const moved = go({ ...switchPane(splitTab(newTab(ROOT))), view: "grid" }, `${ROOT}b`);
  assert.equal(moved.split?.side, 1);
  assert.equal(moved.uri, `${ROOT}b`);
  const back = switchPane(moved);
  assert.equal(back.split?.side, 0);
  assert.equal(back.uri, ROOT);
  assert.equal(back.view, "list");
  assert.deepEqual(back.back, []);
  assert.deepEqual(otherPane(back), { uri: `${ROOT}b`, view: "grid", back: [ROOT], forward: [] });
  assert.equal(switchPane(newTab(ROOT)).split, undefined);
});

test("FR-20: the preview panel starts hidden while split, and each tab remembers", () => {
  const session = freshSession(ROOT);
  const split = { ...session, tabs: [splitTab(newTab(ROOT))] };
  assert.equal(panelShown(session), true);
  assert.equal(panelShown(split), false);
  const shown = togglePanel(split);
  assert.equal(panelShown(shown), true);
  assert.equal(shown.panel, true);
  assert.equal(panelShown(togglePanel(togglePanel(session))), true);
  assert.equal(panelShown(menuCommand(split, "burrow.togglePreview") ?? split), true);
});

test("FR-20: the app menu splits the tab, and a kept split comes back", () => {
  const session = menuCommand(freshSession(ROOT), "burrow.split");
  assert.ok(session?.tabs[0]?.split);
  const kept = restore(JSON.parse(JSON.stringify(session)), [ROOT]);
  assert.deepEqual(kept?.tabs[0]?.split, session.tabs[0].split);
  const gone = {
    ...session,
    tabs: [{ ...newTab(ROOT), split: { other: newTab("croft://local/gone/"), side: 0 } }],
  };
  assert.equal(restore(gone, [ROOT])?.tabs[0]?.split, undefined);
});

test("FR-25 RAW, PSD, JPEG XL, EXR and HDR files are pictures Burrow decodes", () => {
  for (const name of [
    "a.cr3",
    "a.NEF",
    "a.psd",
    "a.psb",
    "a.jxl",
    "a.exr",
    "a.hdr",
    "a.heic",
    "a.tif",
  ]) {
    assert.equal(kindByName(file(name)), "image", name);
    assert.equal(needsDecoder(name), true, name);
  }
  for (const name of ["a.png", "a.jpg", "a.svg", "a.mp4", "raw"]) {
    assert.equal(needsDecoder(name), false, name);
  }
});

test("FR-25 a picture or video picked in Croft opens its folder", () => {
  for (const name of ["a.cr3", "a.png", "a.mkv"]) {
    const made = openInTabs(freshSession(ROOT), [`${ROOT}shots/${name}`], [ROOT]);
    assert.equal(made?.tabs.at(-1)?.uri, `${ROOT}shots`, name);
    assert.equal(handedFile(`${ROOT}shots/${name}`), `${ROOT}shots/${name}`, name);
  }
  assert.equal(handedFile(`${ROOT}a.zip`), undefined);
});

const file = (name: string) => ({
  uri: `${ROOT}${name}`,
  name,
  kind: "file" as const,
  size: 1,
  modified: 1,
  hidden: false,
  link: false,
});

test("FR-26 whether the folder tree is docked, and how wide, is remembered", () => {
  assert.deepEqual([freshSession(ROOT).treeDocked, freshSession(ROOT).treeWidth], [false, 240]);
  const kept = restore({ ...freshSession(ROOT), treeDocked: true, treeWidth: 5000 }, [ROOT]);
  assert.deepEqual([kept?.treeDocked, kept?.treeWidth], [true, 640]);
});

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { freshSession, restore } from "./model.js";
import { clampSidebar, currentPlace, otherRoots, type Places, pathBase } from "./places-model.js";

const PLACES: Places = {
  favourites: [
    { name: "me", file: "file:///Users/me", uri: "croft://local/h/" },
    { name: "work", file: "file:///Users/me/work", uri: "croft://local/h/work" },
    { name: "Desktop", file: "file:///Users/me/Desktop" },
  ],
  cloud: [],
  disks: [{ name: "Stick", file: "file:///Volumes/Stick" }],
};

test("FR-32 the marked place is the nearest one that holds the folder", () => {
  assert.equal(currentPlace(PLACES, "croft://local/h/work/a"), "file:///Users/me/work");
  assert.equal(currentPlace(PLACES, "croft://local/h/workshop"), "file:///Users/me");
  assert.equal(currentPlace(PLACES, "croft://local/h/"), "file:///Users/me");
  assert.equal(currentPlace(PLACES, "croft://local/x/"), undefined);
});

test("FR-32 an opened folder that is no place is still listed", () => {
  const roots = [
    { uri: "croft://local/h/", name: "me" },
    { uri: "croft://local/s/", name: "srv" },
  ];
  assert.deepEqual(otherRoots(PLACES, roots), [{ uri: "croft://local/s/", name: "srv" }]);
});

test("FR-36 the sidebar's width is kept, within bounds", () => {
  assert.equal(clampSidebar(10), 120);
  assert.equal(clampSidebar(999), 480);
  assert.equal(freshSession("croft://local/h/").sidebarWidth, 180);
  const kept = { tabs: [{ uri: "croft://local/h/" }], sidebarWidth: 250 };
  assert.equal(restore(kept, ["croft://local/h/"])?.sidebarWidth, 250);
});

test("FR-32 a cloud folder's path starts at its service, not at where the app keeps it", () => {
  const places: Places = {
    favourites: [],
    cloud: [{ name: "iCloud Drive", file: "file:///i", uri: "croft://local/h/Library/x/Docs" }],
    disks: [],
  };
  const root = { uri: "croft://local/h/", name: "me" };
  const inside = "croft://local/h/Library/x/Docs/a";
  assert.deepEqual(pathBase(places, root, inside), {
    uri: "croft://local/h/Library/x/Docs",
    name: "iCloud Drive",
  });
  assert.equal(pathBase(places, root, "croft://local/h/Library"), root);
  assert.equal(pathBase(undefined, root, inside), root);
});

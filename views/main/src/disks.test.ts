// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { isBundle, openImage, tabsOffDisk } from "./disks.js";
import { freshSession, newTab } from "./model.js";

/** A sidecar that gives these answers in turn, then the last one again. */
function sidecar(...answers: unknown[]) {
  const asked: unknown[] = [];
  const call = async <T>(_method: string, params?: unknown): Promise<T> => {
    asked.push(params);
    return (answers.length > 1 ? answers.shift() : answers[0]) as T;
  };
  return { asked, call };
}
const at = { uri: "croft://local/p/a.sparsebundle", still: () => true, pause: async () => {} };

test("FR-32 only a sparse bundle's name asks for a disk", () => {
  assert.equal(isBundle("Backup.SparseBundle"), true);
  assert.equal(isBundle("sparsebundle"), false);
  assert.equal(isBundle("a.zip"), false);
});

test("FR-32 an image is mounted once, then asked about until the disk is there", async () => {
  const made = sidecar(
    { image: true, file: null },
    { image: true, file: null },
    { image: true, file: "file:///Volumes/A" },
  );
  assert.deepEqual(await openImage(made.call, at), { image: true, file: "file:///Volumes/A" });
  assert.deepEqual(made.asked, [
    { uri: at.uri, open: true },
    { uri: at.uri, open: false },
    { uri: at.uri, open: false },
  ]);
});

test("FR-32 a folder that is no image is left to be browsed", async () => {
  const made = sidecar({ image: false, file: null });
  assert.deepEqual(await openImage(made.call, at), { image: false, file: null });
});

test("FR-32 a cancelled password stops being asked about", async () => {
  const made = sidecar({ image: true, file: null });
  assert.deepEqual(await openImage(made.call, { ...at, tries: 3 }), { image: true, file: null });
  assert.equal(made.asked.length, 4);
});

test("FR-32 going elsewhere stops the wait", async () => {
  const made = sidecar({ image: true, file: null }, { image: true, file: "file:///Volumes/A" });
  assert.deepEqual(await openImage(made.call, { ...at, still: () => false }), {
    image: true,
    file: null,
  });
  assert.equal(made.asked.length, 1);
});

test("FR-32 tabs inside an ejected disk go to another folder, without a way back into it", () => {
  const session = freshSession("croft://local/home/");
  const inside = { ...newTab("croft://local/disk/films/"), back: ["croft://local/disk/"] };
  const beside = { ...newTab("croft://local/home/x/"), back: ["croft://local/disk/"] };
  const left = tabsOffDisk(
    { ...session, tabs: [inside, beside], active: 0 },
    "croft://local/disk/",
    "croft://local/home/",
  );
  assert.equal(left.tabs[0]?.uri, "croft://local/home/");
  assert.deepEqual(left.tabs[0]?.back, []);
  assert.equal(left.tabs[1]?.uri, "croft://local/home/x/");
  assert.deepEqual(left.tabs[1]?.back, []);
});

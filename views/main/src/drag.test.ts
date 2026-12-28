// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { copyKey, dropOn } from "./drag.js";

const file = { uri: "file:///p/a/one.txt" };
const other = { uri: "file:///p/b/two.txt" };
const folder = { uri: "file:///p/a/sub" };

test("FR-22 a drop moves, and copies when asked to", () => {
  assert.deepEqual(dropOn([file], "file:///p/b", false), { method: "move", sources: [file.uri] });
  assert.deepEqual(dropOn([file], "file:///p/b", true), { method: "copy", sources: [file.uri] });
});

test("FR-22 a folder can't be dropped into itself or into what it holds", () => {
  for (const into of [folder.uri, `${folder.uri}/`, `${folder.uri}/deeper`]) {
    assert.equal(dropOn([file, folder], into, false), undefined);
    assert.equal(dropOn([folder], into, true), undefined);
  }
  assert.ok(dropOn([folder], "file:///p/a/subway", false));
});

test("FR-22 moving to where it already is does nothing", () => {
  assert.equal(dropOn([file], "file:///p/a", false), undefined);
  assert.equal(dropOn([file], "file:///p/a/", false), undefined);
  assert.deepEqual(dropOn([file, other], "file:///p/a", false), {
    method: "move",
    sources: [other.uri],
  });
});

test("FR-22 nothing is dropped into an archive, and what is inside one is only copied out", () => {
  assert.equal(dropOn([file], "file:///p/pack.zip", false), undefined);
  assert.equal(dropOn([file], "file:///p/pack.zip/docs", true), undefined);
  const packed = { uri: "file:///p/pack.zip/a.txt", inside: true };
  assert.deepEqual(dropOn([packed], "file:///p/b", false), {
    method: "copy",
    sources: [packed.uri],
  });
});

test("FR-22 nothing dragged drops nowhere", () => {
  assert.equal(dropOn([], "file:///p/b", false), undefined);
});

test("FR-22 Option copies on a Mac, Ctrl elsewhere", () => {
  const option = { altKey: true, ctrlKey: false };
  const control = { altKey: false, ctrlKey: true };
  assert.equal(copyKey(option, true), true);
  assert.equal(copyKey(control, true), false);
  assert.equal(copyKey(control, false), true);
  assert.equal(copyKey(option, false), false);
});

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { ancestors, type FolderNode, folderTree, rows } from "./tree.js";

const ROOT = "croft://local/p1/";
const folder = (path: string, files: number) => ({
  uri: `${ROOT}${path}`,
  name: path.split("/").at(-1) ?? "",
  files,
});

test("FR-26 each folder counts its files and those below it", () => {
  const top = folderTree(ROOT, "p", [
    folder("", 1),
    folder("b", 0),
    folder("a", 2),
    folder("a/10", 1),
    folder("a/2", 3),
  ]);
  const seen = (node: FolderNode): unknown => [node.name, node.count, node.children.map(seen)];
  assert.deepEqual(seen(top), [
    "p",
    7,
    [
      [
        "a",
        6,
        [
          ["2", 3, []],
          ["10", 1, []],
        ],
      ],
      ["b", 0, []],
    ],
  ]);
});

test("FR-26 the top folder is open and the others show when theirs is", () => {
  const top = folderTree(ROOT, "p", [folder("", 0), folder("a", 0), folder("a/x", 0)]);
  const shown = (open: string[]) =>
    rows(top, new Set(open)).map((r) => [r.node.name, r.depth, r.open]);
  assert.deepEqual(shown([]), [
    ["p", 0, true],
    ["a", 1, false],
  ]);
  assert.deepEqual(shown([`${ROOT}a`]), [
    ["p", 0, true],
    ["a", 1, true],
    ["x", 2, false],
  ]);
});

test("FR-26 the folders above the shown one are the ones to open", () => {
  assert.deepEqual(ancestors(ROOT, `${ROOT}a/b/c`), [`${ROOT}a`, `${ROOT}a/b`]);
  assert.deepEqual(ancestors(ROOT, ROOT), []);
});

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { BLANK, patternOf, type Row, verdict } from "./rename-model.js";

const row = (status: Row["status"]): Row => ({ name: "a", newName: "b", status, message: null });

test("FR-21: the options become the pattern, numbering only when asked", () => {
  const plain = patternOf({ ...BLANK, find: "a", replace: "b" });
  assert.deepEqual(plain, {
    find: "a",
    replace: "b",
    regex: false,
    matchCase: false,
    extension: false,
    number: null,
  });
  const numbered = patternOf({ ...BLANK, numbering: true, start: "5", step: "", digits: "3" });
  assert.deepEqual(numbered.number, {
    prefix: false,
    start: 5,
    step: 1,
    digits: 3,
    separator: "_",
  });
});

test("FR-21: Rename is off while any name is duplicate, taken or invalid", () => {
  assert.deepEqual(verdict([row("ok"), row("unchanged")]), {
    ready: true,
    summary: "1 of 2 names change",
  });
  for (const bad of ["duplicate", "taken", "invalid"] as const) {
    assert.equal(verdict([row("ok"), row(bad)]).ready, false, bad);
  }
  assert.equal(verdict([row("ok"), row("taken")]).summary, "1 name can't be used");
  assert.deepEqual(verdict([row("unchanged")]), { ready: false, summary: "No name changes" });
});

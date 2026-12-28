// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { followRoots, type Watcher } from "./indexing.js";

function host(refuse = "") {
  const calls: [string, unknown][] = [];
  const reports = new Map<string, (method: string, params: unknown) => void>();
  const made: Watcher = {
    watchTree: async (uri, report) => {
      reports.set(uri, report);
      return uri !== refuse;
    },
    call: async (method, params) => {
      calls.push([method, params]);
      return {} as never;
    },
  };
  return { made, calls, reports };
}

test("FR-12: with every opened folder watched, the sidecar is told so", async () => {
  const { made, calls } = host();
  await followRoots(made, ["a/", "b/"]);
  assert.deepEqual(calls, [["burrow.watching", {}]]);
});

test("FR-12: a folder that can't be watched leaves the index to age", async () => {
  const { made, calls } = host("b/");
  await followRoots(made, ["a/", "b/"]);
  assert.deepEqual(calls, []);
});

test("FR-12: names that come and go are passed on, edits are not", async () => {
  const { made, calls, reports } = host();
  await followRoots(made, ["a/"]);
  calls.length = 0;
  const report = reports.get("a/");
  report?.("fs.changed", { kind: "modified", paths: ["a/x"] });
  report?.("fs.changed", { kind: "renamed", paths: ["a/x", "a/y"] });
  report?.("fs.rescan", {});
  assert.deepEqual(calls, [
    ["burrow.changed", { uris: ["a/x", "a/y"] }],
    ["burrow.rescan", {}],
  ]);
});

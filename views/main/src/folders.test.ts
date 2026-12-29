// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { Home, isGeneral, openFolder, projectOf } from "./folders.js";

/** A host that answers each method from a table; an `Error` is thrown. */
function host(answers: Record<string, unknown>) {
  const asked: [string, unknown][] = [];
  const request = async <T>(method: string, params?: unknown): Promise<T> => {
    asked.push([method, params]);
    const answer = answers[method];
    if (answer instanceof Error) throw answer;
    return answer as T;
  };
  return { asked, request };
}

test("FR-1 Burrow says it works in general fields as well as project fields", () => {
  const manifest = readFileSync("../../sprout.toml", "utf8");
  assert.match(manifest, /^api = "\^0\.10"$/m);
  assert.match(manifest, /^\[field\]\nmodes = \["project", "general"\]$/m);
});

test("FR-1 a field is general only when Croft says so", async () => {
  assert.equal(await isGeneral(host({ "fields.current": { mode: "general" } }).request), true);
  assert.equal(await isGeneral(host({ "fields.current": { mode: "project" } }).request), false);
  assert.equal(await isGeneral(host({ "fields.current": new Error("unknown") }).request), false);
});

test("FR-1 in a general field a folder is picked in Croft's folder picker", async () => {
  const picked = host({ "projects.open": { project: { id: "p7" } } });
  assert.equal(await openFolder(picked.request), "p7");
  assert.deepEqual(picked.asked, [["projects.open", {}]]);
});

test("FR-1 closing the folder picker opens nothing, and a failure is told", async () => {
  const cancelled = Object.assign(new Error("Cancelled"), { code: -32001 });
  assert.equal(await openFolder(host({ "projects.open": cancelled }).request), undefined);
  const failed = Object.assign(new Error("No."), { code: -32000 });
  await assert.rejects(openFolder(host({ "projects.open": failed }).request), /No\./);
});

test("FR-1 a root's address names its project, so it can be closed", () => {
  assert.equal(projectOf("croft://local/p7/"), "p7");
  assert.equal(projectOf("croft://local/p7"), "p7");
});

/** A host and sidecar that have a home folder; `open` is what `projects.open` answers. */
function withHome(open: unknown = { project: { id: "home" } }) {
  const croft = host({ "projects.open": open });
  const sidecar = host({ "burrow.home": { uri: "file:///Users/me" } });
  const asked = () => [...sidecar.asked, ...croft.asked].map(([method]) => method);
  return { asked, croft, open: new Home(croft.request, sidecar.request) };
}

test("FR-1 an empty general field opens the home folder by itself", async () => {
  const home = withHome();
  assert.equal(await home.open.first(true, 0), true);
  assert.deepEqual(home.croft.asked, [["projects.open", { uri: "file:///Users/me" }]]);
});

test("FR-1 a project field and a general field with a folder open nothing by themselves", async () => {
  const home = withHome();
  assert.equal(await home.open.first(false, 0), false);
  assert.equal(await home.open.first(true, 1), false);
  assert.deepEqual(home.asked(), []);
});

test("FR-1 the home folder is asked for once, so closing it keeps it closed", async () => {
  const home = withHome();
  await home.open.first(true, 0);
  assert.equal(await home.open.first(true, 0), false);
  assert.equal(home.croft.asked.length, 1);
});

test("FR-1 refusing the home folder leaves the field empty", async () => {
  const denied = Object.assign(new Error("Denied"), { code: -32000 });
  assert.equal(await withHome(denied).open.first(true, 0), false);
});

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

/** A host and sidecar with a home folder; `refused` fails `projects.open` of those folders. */
function withHome(setting?: string, refused: Record<string, number> = {}) {
  const opened: string[] = [];
  const sidecar: unknown[] = [];
  const open = new Home(
    async <T>(method: string, params?: unknown): Promise<T> => {
      if (method === "settings.get") return { value: setting ?? "" } as T;
      const { uri } = params as { uri: string };
      opened.push(uri);
      const code = refused[uri];
      if (code) throw Object.assign(new Error("No."), { code });
      return { project: { id: "p" } } as T;
    },
    async <T>(_method: string, params?: unknown): Promise<T> => {
      sidecar.push(params);
      const { path } = params as { path?: string };
      return { uri: `file://${path ?? "/Users/me"}` } as T;
    },
  );
  return { open, opened, sidecar };
}

test("FR-1 an empty general field opens the home folder by itself", async () => {
  const home = withHome();
  assert.equal(await home.open.first(true, 0), true);
  assert.deepEqual(home.opened, ["file:///Users/me"]);
});

test("FR-1 the folder set in Croft's Settings is opened instead of home", async () => {
  const home = withHome("/Users/me/work");
  assert.equal(await home.open.first(true, 0), true);
  assert.deepEqual(home.sidecar, [{ path: "/Users/me/work" }]);
  assert.deepEqual(home.opened, ["file:///Users/me/work"]);
});

test("FR-1 a set folder that is gone gives way to home", async () => {
  const home = withHome("/gone", { "file:///gone": -32002 });
  assert.equal(await home.open.first(true, 0), true);
  assert.deepEqual(home.opened, ["file:///gone", "file:///Users/me"]);
});

test("FR-1 refusing the set folder asks about no other", async () => {
  const home = withHome("/private", { "file:///private": -32000 });
  assert.equal(await home.open.first(true, 0), false);
  assert.deepEqual(home.opened, ["file:///private"]);
});

test("FR-1 a project field and a general field with a folder open nothing by themselves", async () => {
  const home = withHome();
  assert.equal(await home.open.first(false, 0), false);
  assert.equal(await home.open.first(true, 1), false);
  assert.deepEqual(home.opened, []);
});

test("FR-1 the start folder is asked for once, so closing it keeps it closed", async () => {
  const home = withHome();
  await home.open.first(true, 0);
  assert.equal(await home.open.first(true, 0), false);
  assert.equal(home.opened.length, 1);
});

test("FR-1 the start folder is a setting of Burrow's on Croft's Settings page", () => {
  const manifest = readFileSync("../../sprout.toml", "utf8");
  const setting =
    /\[\[contributes\.settings\]\]\npart = "([a-z]+)"\nkind = "path"\nkey = "startFolder"\nlabel = ".+"\ndefault = ""\nmode = "folder"/;
  const part = setting.exec(manifest)?.[1];
  assert.match(manifest, new RegExp(`\\[\\[parts\\]\\]\\nid = "${part}"`));
});

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { Home, isGeneral, openPlace, projectOf } from "./folders.js";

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
  assert.match(manifest, /^api = "\^0\.11"$/m);
  assert.match(manifest, /^\[field\]\nmodes = \["project", "general"\]$/m);
});

test("FR-32 every disk is accepted once, at install", () => {
  const manifest = readFileSync("../../sprout.toml", "utf8");
  // "project" stays: it is what is left when the user takes "computer" back in Settings.
  assert.match(manifest, /read = \["project", "computer"\], write = \["project", "computer"\]/);
  // The sidecar still reaches only the folders that were opened.
  assert.match(manifest, /direct = \["project"\]/);
});

test("FR-1 a field is general only when Croft says so", async () => {
  assert.equal(await isGeneral(host({ "fields.current": { mode: "general" } }).request), true);
  assert.equal(await isGeneral(host({ "fields.current": { mode: "project" } }).request), false);
  assert.equal(await isGeneral(host({ "fields.current": new Error("unknown") }).request), false);
});

test("FR-34 a place is opened by its address, and a no is told apart from a failure", async () => {
  const allowed = host({ "projects.open": { project: { id: "p7" } } });
  assert.equal(await openPlace(allowed.request, "file:///Volumes/Stick"), true);
  assert.deepEqual(allowed.asked, [["projects.open", { uri: "file:///Volumes/Stick" }]]);
  const refused = Object.assign(new Error("No."), { code: -32000 });
  assert.equal(await openPlace(host({ "projects.open": refused }).request, "file:///x"), false);
  const gone = Object.assign(new Error("Gone."), { code: -32002 });
  await assert.rejects(openPlace(host({ "projects.open": gone }).request, "file:///x"), /Gone/);
});

test("FR-34 after a refusal, Allow access asks about home again", async () => {
  const refused = Object.assign(new Error("No."), { code: -32000 });
  const croft = host({ "settings.get": { value: "" }, "projects.open": refused });
  const sidecar = host({ "burrow.home": { uri: "file:///Users/me" } });
  const home = new Home(croft.request, sidecar.request);
  assert.equal(await home.first(true, 0), false);
  assert.equal(await home.again(), false);
  const asked = croft.asked.filter(([method]) => method === "projects.open");
  assert.equal(asked.length, 2);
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

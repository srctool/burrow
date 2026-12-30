// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { Active } from "./active.js";

const HOME = { uri: "croft://local/home/", file: "file:///Users/me" };
const STICK = { uri: "croft://local/stick/", file: "file:///Volumes/Stick" };

/** Croft's rule in a general field: file calls answer only for the folder opened last. */
function croft() {
  const opened: string[] = [];
  let newest = "";
  const request = async <T>(method: string, params?: unknown): Promise<T> => {
    const { uri } = params as { uri: string };
    await new Promise((done) => setTimeout(done, 1));
    if (method === "projects.open") {
      opened.push(uri);
      newest = [HOME, STICK].find((r) => r.file === uri)?.uri ?? "";
    } else if (!uri.startsWith(newest)) {
      throw new Error("That address is outside this project.");
    }
    return uri as T;
  };
  return { opened, request };
}

test("FR-32 a file call about another disk opens that disk first, in turn", async () => {
  const host = croft();
  const active = new Active(host.request);
  active.roots = [HOME, STICK];
  const ask = (uri: string) => active.use(uri, () => host.request("fs.imageUrl", { uri }));
  const uris = [`${HOME.uri}a.png`, `${STICK.uri}b.png`, `${STICK.uri}c.png`, `${HOME.uri}d.png`];
  assert.deepEqual(await Promise.all(uris.map(ask)), uris);
  assert.deepEqual(host.opened, [HOME.file, STICK.file, HOME.file]);
});

test("FR-32 after a folder is opened by hand, the next file call opens its own again", async () => {
  const host = croft();
  const active = new Active(host.request);
  active.roots = [HOME, STICK];
  const ask = () =>
    active.use(`${HOME.uri}a`, () => host.request("fs.watch", { uri: `${HOME.uri}a` }));
  await ask();
  await active.opening(() => host.request("projects.open", { uri: STICK.file }));
  await ask();
  assert.deepEqual(host.opened, [HOME.file, STICK.file, HOME.file]);
});

test("FR-32 a call that fails does not stop the ones waiting behind it", async () => {
  const active = new Active(croft().request);
  await assert.rejects(
    active.opening(async () => Promise.reject(new Error("No."))),
    /No/,
  );
  assert.equal(await active.use("croft://local/x/", async () => 1), 1);
});

test("FR-32 a project field, which has no folders to switch, is left alone", async () => {
  const host = croft();
  const active = new Active(host.request);
  assert.equal(await active.use(`${HOME.uri}a`, async () => 1), 1);
  assert.deepEqual(host.opened, []);
});

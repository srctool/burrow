// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { test } from "node:test";

import { archiveOf, forget, remember, remembered, type Secrets } from "./passwords.js";

function keychain() {
  const kept = new Map<string, string>();
  const host: Secrets = {
    request: async <T>(method: string, params?: unknown) => {
      const { name, value } = params as { name: string; value?: string };
      if (method === "secrets.set") kept.set(name, value ?? "");
      return { value: kept.get(name) ?? null } as T;
    },
  };
  return { host, kept };
}

const A = "croft://local/p1/a.zip";

test("FR-18: an address inside an archive belongs to that archive", () => {
  assert.equal(archiveOf(`${A}/docs/x`), A);
  assert.equal(archiveOf("croft://local/p1/b.tar.gz"), "croft://local/p1/b.tar.gz");
});

test("FR-18: a remembered password comes back for its archive and can be dropped", async () => {
  const { host, kept } = keychain();
  assert.equal(await remembered(host, A), undefined);
  assert.equal(kept.size, 0);
  await remember(host, A, "s3cret");
  assert.equal(await remembered(host, `${A}/docs`), "s3cret");
  assert.equal(await remembered(host, "croft://local/p1/other.zip"), undefined);
  assert.deepEqual([...kept.keys()], ["archive-passwords"]);
  await forget(host, A);
  assert.equal(await remembered(host, A), undefined);
});

test("FR-18: what is kept stays small enough for every keychain", async () => {
  const { host, kept } = keychain();
  for (let i = 0; i < 100; i++) await remember(host, `croft://local/p1/${i}.zip`, "x".repeat(20));
  assert.ok((kept.get("archive-passwords")?.length ?? 0) <= 1200);
  assert.equal(await remembered(host, "croft://local/p1/99.zip"), "x".repeat(20));
  assert.equal(await remembered(host, "croft://local/p1/0.zip"), undefined);
});

test("FR-18: a keychain that isn't there only means being asked again", async () => {
  const host: Secrets = { request: () => Promise.reject(new Error("unavailable")) };
  assert.equal(await remembered(host, A), undefined);
  await remember(host, A, "s3cret");
});

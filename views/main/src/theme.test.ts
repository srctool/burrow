// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { schemeOf } from "./theme.js";

// The colour tokens Croft 0.10.0 sends a view (Camouflage's colour roles).
const SENT = new Set(
  `primary on-primary primary-container on-primary-container secondary on-secondary
  secondary-container on-secondary-container tertiary on-tertiary surface surface-container-lowest
  surface-container-low surface-container surface-container-high surface-container-highest
  on-surface on-surface-variant outline outline-variant error on-error success warning info
  scrim`
    .split(/\s+/)
    .map((name) => `--camo-color-${name}`),
);

test("ADR-37: the view asks only for colours Croft sends", () => {
  const sources = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );
  for (const file of sources) {
    const text = readFileSync(`src/${file}`, "utf8");
    for (const [name] of text.matchAll(/--camo-color-[a-z-]+/g)) {
      assert.ok(SENT.has(name), `${file} asks for ${name}`);
    }
  }
});

test("ADR-37: native controls follow the theme's surface, dark or light", () => {
  assert.equal(schemeOf("#141218"), "dark");
  assert.equal(schemeOf("#fef7ff"), "light");
  assert.equal(schemeOf(" #000 "), "dark");
  assert.equal(schemeOf("rgb(20, 18, 24)"), "dark");
  assert.equal(schemeOf(""), undefined);
  assert.equal(schemeOf(undefined), undefined);
});

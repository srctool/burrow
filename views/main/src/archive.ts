// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Archives: they open like folders, and what is inside can be extracted but not changed. */
import { html } from "lit";

import type { Entry } from "./files.js";
import { BurrowFind } from "./find.js";
import { message } from "./host.js";
import type { Item } from "./model.js";

const ARCHIVE = /\.(zip|7z|rar|tar|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz|txz)(\/|$)/i;

const locked = (error: unknown): boolean =>
  (error as { data?: { code?: string } } | null)?.data?.code === "burrow-archive-open-password";

export class BurrowArchive extends BurrowFind {
  /** The addresses whose password was asked for, so a cancel isn't answered with another ask. */
  #asked = new Set<string>();

  private inside(): boolean {
    return ARCHIVE.test(this.tab?.uri ?? "");
  }

  private unlock(uri: string, then: () => unknown): void {
    this.asking = {
      title: "This archive needs its password",
      value: "",
      secret: true,
      run: async (password) => {
        await this.act("burrow.unlock", { uri, password });
        this.#asked.delete(uri);
        await then();
      },
    };
  }

  protected override unlisted(uri: string, error: unknown): void {
    if (!locked(error) || this.#asked.has(uri) || this.asking) return;
    this.#asked.add(uri);
    this.unlock(uri, () => this.refresh());
  }

  protected override refused(error: unknown, method: string, params: unknown): boolean {
    if (!locked(error)) return false;
    const { uri, sources } = params as { uri?: string; sources?: string[] };
    const of = uri ?? sources?.[0];
    if (!of) return false;
    this.say(message(error));
    this.unlock(of, () => this.act(method, params));
    return true;
  }

  private extractAll(uri: string): void {
    void this.act("burrow.extract", { uri });
  }

  private extractChosen(): void {
    const uri = this.tab?.uri;
    const uris = this.targets().map((i) => i.uri);
    if (uri && uris.length) void this.act("burrow.extract", { uri, uris });
  }

  private openOutside(item: Item): void {
    this.host.request("openers.open", { uri: item.uri }).catch((error) => this.say(message(error)));
  }

  protected override open(item: Item): void {
    if (item.inside && item.kind === "file") this.say("Extract it to open it.");
    else super.open(item);
  }

  protected override entries(item: Item): Entry[] {
    if (item.inside) {
      return [
        ...(item.kind === "folder"
          ? [{ label: "Open", section: 1, run: () => this.open(item) }]
          : []),
        {
          label: "Copy",
          many: `Copy ${this.targets().length} items`,
          keys: "⌘C",
          section: 2,
          run: () => this.copy(false),
        },
        {
          label: "Extract",
          many: `Extract ${this.targets().length} items`,
          section: 2,
          run: () => this.extractChosen(),
        },
      ];
    }
    const entries = super.entries(item);
    if (item.kind !== "archive") return entries;
    const chosen = this.targets();
    return [
      ...entries.slice(0, 1),
      { label: "Open with other app", section: 1, run: () => this.openOutside(item) },
      {
        label: "Extract here",
        many: chosen.every((i) => i.kind === "archive")
          ? `Extract ${chosen.length} archives here`
          : undefined,
        section: 1,
        run: () => {
          for (const archive of chosen.length > 1 ? chosen : [item]) this.extractAll(archive.uri);
        },
      },
      ...entries.slice(1),
    ];
  }

  protected override folderEntries(): Entry[] {
    const uri = this.tab?.uri;
    if (!uri || !this.inside()) return super.folderEntries();
    return [
      { label: "Extract all", section: 1, run: () => this.extractAll(uri) },
      {
        label: "Enter password…",
        section: 1,
        run: () => this.unlock(uri, () => this.refresh()),
      },
    ];
  }

  protected override tools(): unknown {
    const uri = this.tab?.uri;
    if (!uri || !this.inside()) return super.tools();
    return html`${super.tools()}<button @click=${() => this.extractAll(uri)}>Extract all</button>`;
  }
}

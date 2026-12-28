// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Archives: they open like folders, and what is inside can be extracted but not changed. */
import { html } from "lit";

import type { Entry } from "./files.js";
import { BurrowFind } from "./find.js";
import { message } from "./host.js";
import type { Item } from "./model.js";
import { forget, inArchive, remember, remembered } from "./passwords.js";

const locked = (error: unknown): boolean =>
  (error as { data?: { code?: string } } | null)?.data?.code === "burrow-archive-open-password";

export class BurrowArchive extends BurrowFind {
  /** The addresses whose password was asked for, so a cancel isn't answered with another ask. */
  #asked = new Set<string>();

  private inside(): boolean {
    return inArchive(this.tab?.uri ?? "");
  }

  /** Tries the password kept for this archive, and asks when there is none that works. */
  private async unlock(uri: string, then: () => unknown): Promise<void> {
    const kept = await remembered(this.host, uri);
    if (kept !== undefined) {
      const tried = await this.tryPassword(uri, kept);
      if (tried === "taken") {
        this.#asked.delete(uri);
        await then();
        return;
      }
      if (tried === "wrong") await forget(this.host, uri);
    }
    this.askPassword(uri, then);
  }

  private askPassword(uri: string, then: () => unknown): void {
    this.asking = {
      title: "This archive needs its password",
      value: "",
      secret: true,
      remember: true,
      run: async (password, keep) => {
        const tried = await this.tryPassword(uri, password);
        if (tried === "wrong") this.askPassword(uri, then);
        if (tried !== "taken") return;
        // Unticked also drops one kept before.
        await (keep ? remember(this.host, uri, password) : forget(this.host, uri));
        this.#asked.delete(uri);
        await then();
      },
    };
  }

  private async tryPassword(uri: string, password: string): Promise<"taken" | "wrong" | "failed"> {
    try {
      await this.host.call("burrow.unlock", { uri, password });
      this.say("");
      return "taken";
    } catch (error) {
      this.say(message(error));
      return locked(error) ? "wrong" : "failed";
    }
  }

  protected override unlisted(uri: string, error: unknown): void {
    if (!locked(error) || this.#asked.has(uri) || this.asking) return;
    this.#asked.add(uri);
    void this.unlock(uri, () => this.refresh());
  }

  protected override refused(error: unknown, method: string, params: unknown): boolean {
    if (!locked(error)) return false;
    const { uri, sources } = params as { uri?: string; sources?: string[] };
    const of = uri ?? sources?.[0];
    if (!of) return false;
    this.say(message(error));
    void this.unlock(of, () => this.act(method, params));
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
        ...(item.kind === "folder" ? [{ label: "Open", run: () => this.open(item) }] : []),
        { label: "Copy", keys: "⌘C", run: () => this.copy(false) },
        { label: "Extract", run: () => this.extractChosen() },
      ];
    }
    const entries = super.entries(item);
    if (item.kind !== "archive") return entries;
    return [
      ...entries.slice(0, 1),
      { label: "Open with other app", run: () => this.openOutside(item) },
      { label: "Extract here", run: () => this.extractAll(item.uri) },
      ...entries.slice(1),
    ];
  }

  protected override folderEntries(): Entry[] {
    const uri = this.tab?.uri;
    if (!uri || !this.inside()) return super.folderEntries();
    return [
      { label: "Extract all", run: () => this.extractAll(uri) },
      {
        label: "Enter password…",
        run: () => this.askPassword(uri, () => this.refresh()),
      },
    ];
  }

  protected override tools(): unknown {
    const uri = this.tab?.uri;
    if (!uri || !this.inside()) return super.tools();
    return html`${super.tools()}<button @click=${() => this.extractAll(uri)}>Extract all</button>`;
  }
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The folder tree (FR-26): the folders of one root with their counts. The view docks or peeks it. */
import { css, html, LitElement, nothing, type PropertyValues } from "lit";
import { repeat } from "lit/directives/repeat.js";

import { type Host, message } from "./host.js";
import { ancestors, type Folder, type FolderNode, folderTree, rows } from "./tree.js";

export class BurrowTree extends LitElement {
  static override properties = {
    root: { type: String },
    name: { type: String },
    current: { type: String },
    dotted: { attribute: false },
    top: { state: true },
    open: { state: true },
    note: { state: true },
  };

  declare host: Host;
  declare root: string;
  declare name: string;
  /** The folder the view shows. */
  declare current: string;
  /** Whether dot folders are listed and dot files counted. */
  declare dotted: boolean;
  declare private top: FolderNode | undefined;
  declare private open: Set<string>;
  declare private note: string;

  #turn = 0;
  #unwatch: (() => void) | undefined;

  constructor() {
    super();
    this.open = new Set();
    this.note = "";
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.root) this.#start();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#turn += 1;
    this.#unwatch?.();
    this.#unwatch = undefined;
  }

  protected override willUpdate(changed: PropertyValues): void {
    if (changed.has("current") || changed.has("root")) {
      this.open = new Set([...this.open, ...ancestors(this.root, this.current)]);
    }
  }

  protected override updated(changed: PropertyValues): void {
    if (changed.has("root") || (changed.has("dotted") && changed.get("dotted") !== undefined)) {
      this.#start();
    }
  }

  #start(): void {
    this.#unwatch?.();
    this.#unwatch = this.host.watch(this.root, () => void this.#load(), true);
    void this.#load();
  }

  async #load(): Promise<void> {
    const turn = ++this.#turn;
    try {
      const got = await this.host.call<{ folders: Folder[]; capped: boolean }>("burrow.folders", {
        uri: this.root,
        hidden: this.dotted,
      });
      if (turn !== this.#turn) return;
      this.top = folderTree(this.root, this.name, got.folders);
      this.note = got.capped ? "Not every folder is shown." : "";
    } catch (error) {
      if (turn === this.#turn) this.note = message(error);
    }
  }

  #toggle(uri: string): void {
    const open = new Set(this.open);
    if (!open.delete(uri)) open.add(uri);
    this.open = open;
  }

  #pick(uri: string): void {
    this.dispatchEvent(new CustomEvent("pick", { detail: uri }));
  }

  override render() {
    return html`${
      this.top
        ? repeat(
            rows(this.top, this.open),
            (row) => row.node.uri,
            ({ node, depth, open }) => html`<div
              class="row ${node.uri === this.current ? "current" : ""}"
              style="padding-left: ${depth * 14}px"
            >
              ${
                depth && node.children.length
                  ? html`<button
                      class="toggle"
                      aria-expanded=${open}
                      aria-label="${open ? "Close" : "Open"} ${node.name}"
                      @click=${() => this.#toggle(node.uri)}
                    >
                      ${open ? "▾" : "▸"}
                    </button>`
                  : html`<span class="toggle"></span>`
              }
              <button class="name" title=${node.name} @click=${() => this.#pick(node.uri)}>
                ${node.name}
              </button>
              <span class="count">${node.count}</span>
            </div>`,
          )
        : nothing
    }
    ${this.note ? html`<p>${this.note}</p>` : nothing}`;
  }

  static override styles = css`
    :host {
      display: block;
    }
    .row {
      display: flex;
      align-items: center;
      border-radius: 6px;
    }
    .row.current {
      background: var(--camo-color-primary, Highlight);
      color: var(--camo-color-on-primary, HighlightText);
    }
    button {
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      padding: 2px 0;
    }
    .toggle {
      width: 18px;
      flex: none;
      text-align: center;
    }
    .name {
      flex: 1;
      min-width: 0;
      text-align: left;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .count {
      padding: 0 6px;
      opacity: 0.6;
      font-size: 11px;
    }
    p {
      margin: 6px;
      opacity: 0.7;
    }
  `;
}
customElements.define("burrow-tree", BurrowTree);

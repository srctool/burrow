// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Finding things: name search across the opened folders, and tags. */
import { type CSSResultGroup, css, html, nothing } from "lit";

import { BurrowFiles, type Entry } from "./files.js";
import { message } from "./host.js";
import { type Item, isMedia, parentOf, sortItems, type ViewKind } from "./model.js";
import { type GridRow, gridRows, type Section, sectionsOf } from "./sections.js";

interface Tag {
  name: string;
  color: number;
  count: number;
}

/** What is shown in place of the folder: search results, or the files with one tag. */
interface Found {
  /** The folder it was asked from; going elsewhere closes it. */
  at: string;
  tag?: string;
  items: Item[];
  busy: boolean;
  capped?: boolean;
  /** The Media tag's files, by folder. */
  sections?: Section[];
}

/** The tag that makes a folder a media folder; it shows what is inside them (FR-38). */
const MEDIA = "Media";

/** Finder's colour numbers. */
const COLORS = [
  ["None", "transparent"],
  ["Grey", "#8e8e93"],
  ["Green", "#34c759"],
  ["Purple", "#af52de"],
  ["Blue", "#0a84ff"],
  ["Yellow", "#ffcc00"],
  ["Red", "#ff3b30"],
  ["Orange", "#ff9500"],
] as const;

export class BurrowFind extends BurrowFiles {
  static override styles: CSSResultGroup = [
    BurrowFiles.styles,
    css`
      .search {
        width: 160px;
      }
      .dot {
        display: inline-block;
        width: 8px;
        height: 8px;
        margin-left: 3px;
        border-radius: 50%;
        border: 1px solid var(--camo-color-outline-variant, GrayText);
      }
      .where {
        opacity: 0.6;
        margin-left: 8px;
      }
      .found {
        display: flex;
        gap: 8px;
        align-items: center;
        padding: 4px 10px;
      }
      .found strong {
        flex: 1;
      }
      .tagged {
        flex: 1;
        overflow: auto;
        min-height: 0;
      }
      .others {
        max-height: 30%;
        overflow: auto;
        flex: none;
      }
      .tagged .tiles {
        flex-wrap: wrap;
      }
      .choices {
        max-height: 40vh;
        overflow: auto;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
    `,
  ];
  static override properties = {
    ...BurrowFiles.properties,
    query: { state: true },
    found: { state: true },
    tags: { state: true },
    tagging: { state: true },
    editing: { state: true },
  };

  declare private query: string;
  declare private found: Found | undefined;
  declare private tags: Tag[];
  /** The items whose tags are being chosen. */
  declare private tagging: Item[] | undefined;
  declare private editing: Tag | undefined;

  #typing: ReturnType<typeof setTimeout> | undefined;
  #again: ReturnType<typeof setTimeout> | undefined;
  #tagsAgain: ReturnType<typeof setTimeout> | undefined;
  #asked = 0;

  constructor() {
    super();
    this.query = "";
    this.tags = [];
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.#typing);
    clearTimeout(this.#again);
    clearTimeout(this.#tagsAgain);
  }

  protected override async start(): Promise<void> {
    await super.start();
    await this.loadTags();
  }

  private async loadTags(): Promise<void> {
    clearTimeout(this.#tagsAgain);
    try {
      const got = await this.host.call<{ tags: Tag[]; indexing: boolean }>("burrow.tags");
      this.tags = got.tags;
      if (got.indexing) this.#tagsAgain = setTimeout(() => void this.loadTags(), 700);
    } catch (error) {
      this.say(message(error));
    }
  }

  override refresh(): void {
    super.refresh();
    void this.reload();
    void this.loadTags();
  }

  private close(): void {
    this.#asked += 1;
    clearTimeout(this.#again);
    this.found = undefined;
    this.query = "";
  }

  override navigate(uri: string): void {
    this.close();
    super.navigate(uri);
  }

  protected override willUpdate(): void {
    // Back, forward, another tab: what was found belongs to the folder it was asked from.
    if (this.found && this.tab?.uri !== this.found.at) this.close();
  }

  private type(query: string): void {
    this.query = query;
    clearTimeout(this.#typing);
    if (!query.trim()) {
      this.#asked += 1;
      this.found = undefined;
      return;
    }
    this.#typing = setTimeout(() => void this.search(), 150);
  }

  private async search(): Promise<void> {
    const at = this.tab?.uri;
    if (!at || !this.query.trim()) return;
    clearTimeout(this.#again);
    this.#asked += 1;
    const asked = this.#asked;
    try {
      const got = await this.host.call<{ items: Item[]; indexing: boolean; capped: boolean }>(
        "burrow.search",
        { query: this.query, hidden: this.showsHidden() },
      );
      if (asked !== this.#asked) return;
      this.found = { at, items: got.items, busy: got.indexing, capped: got.capped };
      if (got.indexing) this.#again = setTimeout(() => void this.search(), 400);
    } catch (error) {
      this.say(message(error));
    }
  }

  private async showTag(name: string): Promise<void> {
    const at = this.tab?.uri;
    if (!at) return;
    clearTimeout(this.#again);
    this.query = "";
    this.#asked += 1;
    const asked = this.#asked;
    try {
      if (name === MEDIA) {
        const got = await this.host.call<{ items: Item[]; capped: boolean }>("burrow.media", {
          hidden: this.showsHidden(),
        });
        if (asked !== this.#asked) return;
        const sections = sectionsOf(sortItems(got.items, { key: "name", down: false }));
        const items = sections.flatMap((s) => s.items);
        this.found = { at, tag: name, items, sections, busy: false, capped: got.capped };
        return;
      }
      const got = await this.host.call<{ items: Item[] }>("burrow.tagged", { name });
      if (asked !== this.#asked) return;
      // Media first, the order they are drawn in, so the arrows follow the eye.
      const sorted = sortItems(got.items, { key: "name", down: false });
      const items = [...sorted.filter(isMedia), ...sorted.filter((i) => !isMedia(i))];
      this.found = { at, tag: name, items, busy: false };
    } catch (error) {
      this.say(message(error));
    }
  }

  private async reload(): Promise<void> {
    if (this.found?.tag) await this.showTag(this.found.tag);
    else if (this.found) await this.search();
  }

  override items(uri = this.tab?.uri): Item[] {
    return this.found && uri === this.tab?.uri ? this.found.items : super.items(uri);
  }

  /** The Media tag shows a gallery or a grid, whatever the folder behind it shows. */
  protected override view(): ViewKind {
    const view = super.view();
    if (!this.found?.sections) return view;
    return view === "gallery" ? view : "grid";
  }

  protected override grouped(): GridRow[] | undefined {
    if (!this.found) return super.grouped();
    const sections = this.found.sections;
    return sections && this.view() === "grid" ? gridRows(sections, this.perRow) : undefined;
  }

  protected override capped(): boolean {
    return this.found ? this.found.sections !== undefined && !!this.found.capped : super.capped();
  }

  protected override tools(): unknown {
    return html`<input
        class="search"
        type="search"
        placeholder=${`Search ${this.placeName()}`.trim()}
        aria-label="Search (⌘/Ctrl+F)"
        title="Search by name (⌘/Ctrl+F)"
        .value=${this.query}
        @input=${(e: Event) => this.type((e.target as HTMLInputElement).value)}
        @keydown=${(e: KeyboardEvent) => {
          const input = e.target as HTMLInputElement;
          if (e.key === "Escape") {
            e.stopPropagation();
            this.close();
            input.blur();
          } else if (e.key === "Enter" || e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            const first = this.found?.items[0];
            if (first) {
              this.choose(first.uri);
              input.blur();
            }
          }
        }}
      />${super.tools()}`;
  }

  protected override onKey(event: KeyboardEvent): boolean {
    const done = () => {
      event.preventDefault();
      return true;
    };
    if (this.tagging || this.editing) {
      if (event.key !== "Escape") return false;
      this.tagging = undefined;
      this.editing = undefined;
      return done();
    }
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "f") {
      this.renderRoot.querySelector<HTMLInputElement>(".search")?.focus();
      return done();
    }
    const target = event.composedPath()[0] as HTMLElement | undefined;
    if (this.found && !target?.matches?.("input, textarea, select, video, audio")) {
      if (event.key === "Escape" && this.focused() === undefined) {
        this.close();
        return done();
      }
      // There is no folder above a list of results.
      if (event.key === "Backspace" && !mod) return done();
      if (this.found.tag && !mod && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        this.move(event.key === "ArrowLeft" ? -1 : 1, event.shiftKey);
        return done();
      }
    }
    return super.onKey(event);
  }

  protected override body(): unknown {
    const found = this.found;
    if (!found) return super.body();
    const title = found.tag ? `Tagged “${found.tag}”` : `Names with “${this.query}”`;
    const note = found.busy
      ? "still looking…"
      : found.capped && !found.sections
        ? "not every folder was read"
        : "";
    return html`<div class="found">
        <strong>${title} <span class="where">${note}</span></strong>
        <button @click=${() => this.close()}>Close</button>
      </div>
      ${this.results(found)}`;
  }

  private results(found: Found): unknown {
    const items = found.items;
    if (!items.length) {
      return html`<p class="empty">${found.busy ? "Looking…" : "Nothing found"}</p>`;
    }
    if (!found.tag) {
      return html`<lit-virtualizer
        scroller
        role="listbox"
        aria-multiselectable="true"
        .items=${items}
        .renderItem=${(item: Item) => this.row(item)}
      ></lit-virtualizer>`;
    }
    if (found.sections) {
      return this.view() === "gallery" ? this.galleryView(items) : this.gridView(items);
    }
    const media = items.filter(isMedia);
    const others = items.filter((i) => !isMedia(i));
    if (this.view() === "gallery" && media.length) {
      return html`${this.galleryView(media)}
        ${others.length ? html`<div class="others">${others.map((item) => this.row(item))}</div>` : nothing}`;
    }
    return html`<div class="tagged" role="listbox" aria-multiselectable="true">
      <div class="tiles">${media.map((item) => this.tile(item))}</div>
      ${others.map((item) => this.row(item))}
    </div>`;
  }

  private dot(color: number) {
    return html`<span
      class="dot"
      style="background:${COLORS[color]?.[1] ?? "transparent"}"
    ></span>`;
  }

  protected override marks(item: Item): unknown {
    const dots = (item.tags ?? []).map(
      (name) =>
        html`<span title=${name}>${this.dot(this.tags.find((t) => t.name === name)?.color ?? 0)}</span>`,
    );
    // The Media tag's headings already say which folder a file is in.
    if (!this.found || this.found.sections) return dots;
    const above = parentOf(item.uri, this.rootUris());
    const where = above ? decodeURI(above.replace(/^croft:\/\/[^/]+\/[^/]+\//, "")) : "";
    return html`${dots}<span class="where">${where}</span>`;
  }

  protected override sidebar(): unknown {
    return html`${super.sidebar()}
      ${this.tags.length ? html`<h2>Tags</h2>` : nothing}
      ${this.tags.map(
        (tag) => html`<button
          title="${tag.name}. Right-click to change it."
          class=${this.found?.tag === tag.name ? "selected" : ""}
          @click=${() => this.showTag(tag.name)}
          @contextmenu=${(e: MouseEvent) => {
            e.preventDefault();
            this.editing = tag;
          }}
        >
          ${this.dot(tag.color)} ${tag.name}
        </button>`,
      )}`;
  }

  protected override entries(item: Item): Entry[] {
    const above = parentOf(item.uri, this.rootUris());
    return [
      ...super.entries(item),
      { label: "Tags…", run: () => (this.tagging = this.targets()) },
      ...(item.kind === "folder" && !item.inside ? [this.mediaEntry(item)] : []),
      ...(this.found && above
        ? [
            {
              label: "Show in folder",
              run: () => {
                this.navigate(above);
                this.choose(item.uri);
              },
            },
          ]
        : []),
    ];
  }

  private mediaEntry(item: Item): Entry {
    const marked = item.tags?.includes(MEDIA) === true;
    return {
      label: marked ? "Stop showing as media folder" : "Show as media folder",
      run: () =>
        void this.act("burrow.tag.set", {
          uris: [item.uri],
          add: marked ? [] : [MEDIA],
          remove: marked ? [MEDIA] : [],
        }),
    };
  }

  private colorChoice(chosen: number) {
    return html`<select name="color" aria-label="Color">
      ${COLORS.map(
        ([name], at) => html`<option value=${at} ?selected=${at === chosen}>${name}</option>`,
      )}
    </select>`;
  }

  private taggingView() {
    const items = this.tagging;
    if (!items) return nothing;
    const close = () => (this.tagging = undefined);
    const has = (name: string) => items.filter((i) => i.tags?.includes(name)).length;
    return html`<div class="overlay">
      <form
        class="sheet ask"
        role="dialog"
        aria-label="Tags"
        @submit=${async (e: Event) => {
          e.preventDefault();
          const form = e.target as HTMLFormElement;
          const add: string[] = [];
          const remove: string[] = [];
          for (const box of form.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) {
            // A box left half-ticked changes nothing.
            if (box.indeterminate) continue;
            (box.checked ? add : remove).push(box.value);
          }
          const name = (form.elements.namedItem("name") as HTMLInputElement).value.trim();
          const color = Number((form.elements.namedItem("color") as HTMLSelectElement).value);
          close();
          if (name) {
            await this.act("burrow.tag.create", { name, color });
            add.push(name);
          }
          await this.act("burrow.tag.set", { uris: items.map((i) => i.uri), add, remove });
        }}
      >
        <strong>Tags for ${items.length === 1 ? items[0]?.name : `${items.length} items`}</strong>
        <div class="choices">
          ${this.tags.map(
            (tag) => html`<label>
              <input
                type="checkbox"
                value=${tag.name}
                .checked=${has(tag.name) === items.length}
                .indeterminate=${has(tag.name) > 0 && has(tag.name) < items.length}
              />
              ${this.dot(tag.color)} ${tag.name}
            </label>`,
          )}
        </div>
        <input name="name" placeholder="New tag" aria-label="New tag" autocomplete="off" />
        ${this.colorChoice(0)}
        <div class="buttons">
          <button type="button" @click=${close}>Cancel</button>
          <button type="submit">OK</button>
        </div>
      </form>
    </div>`;
  }

  private editingView() {
    const tag = this.editing;
    if (!tag) return nothing;
    const close = () => (this.editing = undefined);
    const edit = async (change: object) => {
      close();
      if (this.found?.tag === tag.name) this.close();
      await this.act("burrow.tag.edit", { name: tag.name, ...change });
    };
    return html`<div class="overlay">
      <form
        class="sheet ask"
        role="dialog"
        aria-label="Change tag"
        @submit=${(e: Event) => {
          e.preventDefault();
          const form = e.target as HTMLFormElement;
          const newName = (form.elements.namedItem("name") as HTMLInputElement).value.trim();
          const color = Number((form.elements.namedItem("color") as HTMLSelectElement).value);
          if (newName) void edit({ newName, color });
        }}
      >
        <strong>Change tag</strong>
        <input name="name" aria-label="Name" .value=${tag.name} autocomplete="off" />
        ${this.colorChoice(tag.color)}
        <div class="buttons">
          <button type="button" @click=${() => edit({ delete: true })}>Delete tag</button>
          <button type="button" @click=${close}>Cancel</button>
          <button type="submit">OK</button>
        </div>
      </form>
    </div>`;
  }

  protected override overlays(): unknown {
    return html`${super.overlays()}${this.taggingView()}${this.editingView()}`;
  }
}

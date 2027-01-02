// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Search anywhere: Shift twice, then files, places, tags, commands or a path. */
import { type CSSResultGroup, css, html, nothing } from "lit";
import { DoubleShift, looksLikePath, matching } from "./anywhere-model.js";
import { OS } from "./app.js";
import { BurrowArchive } from "./archive.js";
import { openPlace } from "./folders.js";
import { message } from "./host.js";
import { type Item, parentOf, VIEWS } from "./model.js";
import type { Place } from "./places-model.js";

interface Result {
  label: string;
  /** What kind of thing it is, shown beside it. */
  detail: string;
  /** Answers why it could not be done, which keeps the box open. */
  run: () => unknown;
}

interface Located {
  file: string;
  parent: string | null;
  folder: boolean;
  uri: string | null;
}

interface Box {
  query: string;
  picked: number;
  files: Item[];
  failed: string;
}

const EMPTY: Box = { query: "", picked: 0, files: [], failed: "" };
const SHOWN = 50;

export class BurrowAnywhere extends BurrowArchive {
  static override styles: CSSResultGroup = [
    BurrowArchive.styles,
    css`
      .anywhere {
        width: min(600px, 90vw);
        align-self: flex-start;
        margin-top: 12vh;
      }
      .anywhere input {
        width: 100%;
        box-sizing: border-box;
        font-size: 1.15em;
        padding: 6px 8px;
      }
      .anywhere ul {
        list-style: none;
        margin: 0;
        padding: 0;
        max-height: 50vh;
        overflow-y: auto;
      }
      .anywhere li {
        display: flex;
        justify-content: space-between;
        gap: 16px;
        padding: 4px 8px;
        border-radius: 6px;
        overflow-wrap: anywhere;
      }
      .anywhere li[aria-selected="true"] {
        background: var(--camo-color-primary, Highlight);
        color: var(--camo-color-on-primary, HighlightText);
      }
      .anywhere small {
        opacity: 0.7;
        white-space: nowrap;
      }
    `,
  ];
  static override properties = { ...BurrowArchive.properties, box: { state: true } };

  declare private box: Box | undefined;
  #twice = new DoubleShift();
  #wait: ReturnType<typeof setTimeout> | undefined;
  #asked = 0;

  #shift = (event: KeyboardEvent) => {
    const target = event.composedPath()[0] as HTMLElement | undefined;
    const second = this.#twice.press(
      {
        key: event.key,
        repeat: event.repeat,
        held: event.metaKey || event.ctrlKey || event.altKey,
        typing: !!target?.matches?.("input, textarea, select"),
      },
      event.timeStamp,
    );
    if (second && !this.box) this.openBox();
  };
  #click = () => this.#twice.reset();

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("keydown", this.#shift, true);
    window.addEventListener("pointerdown", this.#click, true);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.#shift, true);
    window.removeEventListener("pointerdown", this.#click, true);
    clearTimeout(this.#wait);
  }

  private openBox(): void {
    this.box = EMPTY;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLInputElement>(".anywhere input")?.focus(),
    );
  }

  private closeBox(): void {
    this.#asked += 1;
    clearTimeout(this.#wait);
    this.box = undefined;
  }

  protected override command(id: string): void {
    if (id === "srctool.burrow.search.open") this.openBox();
    else super.command(id);
  }

  protected override onKey(event: KeyboardEvent): boolean {
    if (this.box) {
      if (event.key !== "Escape") return false;
      this.closeBox();
      event.preventDefault();
      return true;
    }
    const key = event.key.toLowerCase();
    const asked =
      OS === "mac" ? event.metaKey && event.shiftKey && key === "g" : event.ctrlKey && key === "l";
    if (asked) {
      event.preventDefault();
      this.openBox();
      return true;
    }
    return super.onKey(event);
  }

  private ask(query: string): void {
    this.box = { ...EMPTY, query };
    this.#asked += 1;
    clearTimeout(this.#wait);
    if (query.trim() && !looksLikePath(query)) {
      this.#wait = setTimeout(() => void this.lookFor(query), 150);
    }
  }

  /** Names, from the same saved index as the search field. */
  private async lookFor(query: string): Promise<void> {
    const asked = this.#asked;
    try {
      const got = await this.host.call<{ items: Item[]; indexing: boolean }>("burrow.search", {
        query,
        hidden: this.showsHidden(),
      });
      if (asked !== this.#asked || !this.box) return;
      this.box = { ...this.box, files: got.items };
      if (got.indexing) this.#wait = setTimeout(() => void this.lookFor(query), 400);
    } catch (error) {
      if (asked === this.#asked && this.box) this.box = { ...this.box, failed: message(error) };
    }
  }

  private commands(): Result[] {
    const command = (label: string, run: () => unknown) => ({ label, detail: "Command", run });
    return [
      command("New folder", () => this.newFolder()),
      command("New tab", () => this.addTab()),
      command("Show or hide hidden files", () => this.toggleHidden()),
      command("Show or hide the preview panel", () => super.command("srctool.burrow.panel.toggle")),
      command("Undo", () => this.act("burrow.undo")),
      command("Redo", () => this.act("burrow.redo")),
      ...VIEWS.map((view) =>
        command(`${view[0]?.toUpperCase()}${view.slice(1)} view`, () => this.setView(view)),
      ),
    ];
  }

  private placeResults(): Result[] {
    const places: Place[] = this.general
      ? Object.values(this.sidebarPlaces ?? {}).flat()
      : (this.roots ?? []).map((r) => ({ name: r.name, file: "", uri: r.uri }));
    return places.map((place) => ({
      label: place.name,
      detail: "Place",
      run: () => this.visit(place),
    }));
  }

  private answers(box: Box): Result[] {
    if (looksLikePath(box.query)) {
      return [{ label: box.query.trim(), detail: "Go to path", run: () => this.goTo(box.query) }];
    }
    const named = matching(
      [
        ...this.placeResults(),
        ...this.tags.map((tag) => ({
          label: tag.name,
          detail: "Tag",
          run: () => this.showTag(tag.name),
        })),
        ...this.commands(),
      ],
      box.query,
    );
    const files = box.files.map((item) => ({
      label: item.name,
      detail: this.whereIs(item),
      run: () => this.reveal(item.uri, item.kind === "folder"),
    }));
    return [...named, ...files].slice(0, SHOWN);
  }

  private whereIs(item: Item): string {
    const above = parentOf(item.uri, this.rootUris());
    const inside = above?.replace(/^croft:\/\/[^/]+\/[^/]+\/?/, "");
    return inside ? decodeURIComponent(inside) : "";
  }

  /** A folder is opened; a file's folder is opened with the file selected. */
  private reveal(uri: string, folder: boolean): void {
    const into = folder ? uri : parentOf(uri, this.rootUris());
    if (!into) return;
    this.navigate(into);
    if (!folder) this.choose(uri);
  }

  private async goTo(text: string): Promise<string | undefined> {
    try {
      let found = await this.host.call<Located>("burrow.locate", { text });
      if (!found.uri) {
        if (!this.general) return "A project field shows only its own folders.";
        const request = <T>(method: string, params?: unknown) =>
          this.host.request<T>(method, params);
        const opened = await this.host.active.opening(async () => {
          try {
            if (!(await openPlace(request, found.file))) return false;
          } catch (error) {
            // Not a folder: open the folder it is in.
            if (!found.parent) throw error;
            if (!(await openPlace(request, found.parent))) return false;
          }
          await this.loadRoots();
          return true;
        });
        if (!opened) return "Burrow wasn't allowed to open it.";
        found = await this.host.call<Located>("burrow.locate", { text });
      }
      if (!found.uri) return "Burrow can't open that.";
      this.reveal(found.uri, found.folder);
      return undefined;
    } catch (error) {
      return message(error);
    }
  }

  private async choosePicked(result: Result | undefined): Promise<void> {
    const box = this.box;
    if (!result || !box) return;
    const failed = await result.run();
    if (typeof failed === "string") this.box = { ...box, failed };
    else this.closeBox();
  }

  protected override overlays(): unknown {
    return html`${super.overlays()}${this.boxView()}`;
  }

  private boxView(): unknown {
    const box = this.box;
    if (!box) return nothing;
    const results = this.answers(box);
    const pick = (by: number) => {
      const picked = Math.max(0, Math.min(results.length - 1, box.picked + by));
      this.box = { ...box, picked };
      void this.updateComplete.then(() =>
        this.renderRoot
          .querySelector('.anywhere [aria-selected="true"]')
          ?.scrollIntoView({ block: "nearest" }),
      );
    };
    return html`<div
      class="overlay"
      @click=${(e: Event) => {
        if (e.target === e.currentTarget) this.closeBox();
      }}
    >
      <div class="sheet anywhere" role="dialog" aria-label="Search anywhere">
        <input
          type="text"
          placeholder="Search files, places, tags, commands, or paste a path"
          aria-label="Search anywhere"
          autocomplete="off"
          spellcheck="false"
          .value=${box.query}
          @input=${(e: Event) => this.ask((e.target as HTMLInputElement).value)}
          @keydown=${(e: KeyboardEvent) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              pick(e.key === "ArrowDown" ? 1 : -1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              void this.choosePicked(results[box.picked]);
            }
          }}
        />
        ${box.failed ? html`<p role="alert">${box.failed}</p>` : nothing}
        <ul role="listbox">
          ${results.map(
            (result, at) => html`<li
              role="option"
              aria-selected=${at === box.picked}
              @click=${() => void this.choosePicked(result)}
            >
              <span>${result.label}</span><small>${result.detail}</small>
            </li>`,
          )}
        </ul>
      </div>
    </div>`;
  }
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** File work: the right-click menu, its keys, the jobs that run, and undo. */
import { type CSSResultGroup, css, html, nothing } from "lit";

import { BurrowApp } from "./app.js";
import { copyKey, type Drop, dropOn } from "./drag.js";
import { message } from "./host.js";
import { formatDate, formatSize, type Item } from "./model.js";
import "./rename.js";
import { styles } from "./styles.js";

interface Conflict {
  name: string;
  existing_size: number;
  existing_modified: number;
  incoming_size: number;
  incoming_modified: number;
}

interface Job {
  id: number;
  title: string;
  state: "running" | "paused" | "conflict" | "done" | "cancelled" | "failed";
  error: string | null;
  bytes: number;
  total: number;
  current: string;
  conflict: Conflict | null;
  pausable: boolean;
}

interface Report {
  jobs: Job[];
  canUndo: boolean;
  canRedo: boolean;
}

export interface Entry {
  label: string;
  keys?: string;
  off?: boolean;
  run: () => unknown;
}

export interface Ask {
  title: string;
  value: string;
  /** A password: hidden as it is typed. */
  secret?: boolean;
  /** Offers "Remember password"; `run` is told whether it was ticked. */
  remember?: boolean;
  run: (value: string, remember: boolean) => Promise<unknown>;
}

const POLL = 250;
const MAC = navigator.userAgent.includes("Mac");

export class BurrowFiles extends BurrowApp {
  static override styles: CSSResultGroup = [
    styles,
    css`
      [data-drop] {
        outline: 2px solid var(--camo-color-primary, Highlight);
        outline-offset: -2px;
      }
      .menu {
        position: fixed;
        z-index: 20;
        min-width: 200px;
        padding: 4px;
        background: var(--camo-color-surface, Canvas);
        border: 1px solid var(--camo-color-outline-variant, GrayText);
        border-radius: 8px;
        box-shadow: 0 4px 16px rgb(0 0 0 / 30%);
      }
      .menu button {
        display: flex;
        width: 100%;
        justify-content: space-between;
        gap: 16px;
        border: 0;
        background: none;
        text-align: left;
      }
      .menu button:hover:enabled {
        background: var(--camo-color-surface-container-high, ButtonFace);
      }
      .menu kbd {
        opacity: 0.6;
        font: inherit;
      }
      .jobs {
        border-top: 1px solid var(--camo-color-outline-variant, GrayText);
        padding: 4px 10px;
      }
      .job {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .job span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .job progress {
        flex: 1;
      }
      .sheet.ask {
        width: min(420px, 90vw);
      }
      .sheet.ask .buttons {
        display: flex;
        justify-content: flex-end;
        flex-wrap: wrap;
        gap: 8px;
      }
    `,
  ];
  static override properties = {
    ...BurrowApp.properties,
    menuAt: { state: true },
    asking: { state: true },
    report: { state: true },
    clip: { state: true },
    renaming: { state: true },
  };

  declare private menuAt: { x: number; y: number; entries: Entry[] } | undefined;
  declare protected asking: Ask | undefined;
  declare private report: Report;
  declare protected clip: { uris: string[]; cut: boolean } | undefined;
  /** The entries of the batch rename dialog, while it is open. */
  declare private renaming: string[] | undefined;

  #polling: ReturnType<typeof setTimeout> | undefined;
  /** What is being dragged, and the side it was taken from. */
  #dragged: { items: Item[]; side: string | undefined } | undefined;
  /** The target that is highlighted. */
  #over: Element | undefined;
  #away = (event: Event) => {
    const path = event.composedPath() as HTMLElement[];
    if (!path.some((t) => t.classList?.contains("menu"))) this.menuAt = undefined;
  };

  constructor() {
    super();
    this.report = { jobs: [], canUndo: false, canRedo: false };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("pointerdown", this.#away);
    // One listener each for every row, tile, place, tab and side.
    const root = this.renderRoot;
    root.addEventListener("dragstart", this.#lift);
    root.addEventListener("dragover", this.#hover);
    root.addEventListener("drop", this.#land);
    root.addEventListener("dragend", this.#settle);
    root.addEventListener("dragleave", this.#leave);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("pointerdown", this.#away);
    clearTimeout(this.#polling);
  }

  #lift = (event: Event) => {
    const path = event.composedPath() as HTMLElement[];
    const uri = path.find((t) => t.dataset?.uri && t.draggable)?.dataset.uri;
    if (!uri) return;
    // Dragging what isn't selected takes it alone.
    if (!this.selected().some((i) => i.uri === uri)) this.choose(uri);
    const items = this.selected();
    const side = path.find((t) => t.dataset?.side)?.dataset.side;
    this.#dragged = { items, side };
    const data = (event as DragEvent).dataTransfer;
    if (!data) return;
    // A drag doesn't start without something on it.
    data.setData("text/burrow-items", items.map((i) => i.uri).join("\n"));
    data.effectAllowed = "copyMove";
  };

  /** The target under the pointer, and what a drop there would do. */
  private dropAt(event: DragEvent): { target: Element; into: string; drop: Drop } | undefined {
    if (!this.#dragged) return undefined;
    const target = (event.composedPath() as HTMLElement[]).find((t) => t.dataset?.dropOn);
    const into = target?.dataset.dropOn;
    if (!target || !into) return undefined;
    // The side the drag came from is no target of its own, only the folders in it.
    if (target.dataset.side !== undefined && target.dataset.side === this.#dragged.side) {
      return undefined;
    }
    const drop = dropOn(this.#dragged.items, into, copyKey(event, MAC));
    return drop && { target, into, drop };
  }

  private highlight(target: Element | undefined): void {
    if (target === this.#over) return;
    this.#over?.removeAttribute("data-drop");
    target?.setAttribute("data-drop", "");
    this.#over = target;
  }

  #hover = (event: Event) => {
    if (!this.#dragged) return;
    const e = event as DragEvent;
    const at = this.dropAt(e);
    this.highlight(at?.target);
    if (at) e.preventDefault();
    // The tabs take every drag, for their own reordering, so a refusal has to be said too.
    if (e.dataTransfer) e.dataTransfer.dropEffect = at?.drop.method ?? "none";
  };

  #leave = (event: Event) => {
    const to = (event as DragEvent).relatedTarget as Node | null;
    if (!to || !this.#over?.contains(to)) this.highlight(undefined);
  };

  #land = (event: Event) => {
    const at = this.dropAt(event as DragEvent);
    if (!at) return;
    event.preventDefault();
    this.#settle();
    void this.act(at.drop.method === "move" ? "burrow.move" : "burrow.copy", {
      sources: at.drop.sources,
      into: at.into,
    });
  };

  #settle = () => {
    this.highlight(undefined);
    this.#dragged = undefined;
  };

  protected override async start(): Promise<void> {
    await super.start();
    await this.poll();
  }

  /** Asks how the jobs are doing, again and again while any is running. */
  private async poll(): Promise<void> {
    clearTimeout(this.#polling);
    let report: Report;
    try {
      report = await this.host.call<Report>("burrow.jobs");
    } catch {
      return;
    }
    const ended = report.jobs.filter((j) => ["done", "cancelled", "failed"].includes(j.state));
    const failed = ended.find((j) => j.state === "failed");
    this.report = { ...report, jobs: report.jobs.filter((j) => !ended.includes(j)) };
    if (ended.length) this.refresh();
    if (failed) this.say(`${failed.title}: ${failed.error}`);
    if (this.report.jobs.length) this.#polling = setTimeout(() => void this.poll(), POLL);
  }

  /** Runs one change, shows why it failed, and brings the folder and the jobs up to date. */
  protected async act<T>(method: string, params: unknown = {}): Promise<T | undefined> {
    this.say("");
    try {
      return await this.host.call<T>(method, params);
    } catch (error) {
      if (!this.refused(error, method, params)) this.say(message(error));
      return undefined;
    } finally {
      this.refresh();
      void this.poll();
    }
  }

  /** Lets a later feature answer a refusal itself. */
  protected refused(_error: unknown, _method: string, _params: unknown): boolean {
    return false;
  }

  protected targets(): Item[] {
    const chosen = this.selected();
    const focus = this.focused();
    return chosen.length ? chosen : focus ? [focus] : [];
  }

  protected copy(cut: boolean): void {
    const uris = this.targets().map((i) => i.uri);
    if (uris.length) this.clip = { uris, cut };
  }

  private async paste(into = this.tab?.uri): Promise<void> {
    const clip = this.clip;
    if (!clip || !into) return;
    if (clip.cut) this.clip = undefined;
    await this.act(clip.cut ? "burrow.move" : "burrow.copy", { sources: clip.uris, into });
  }

  /** Copies or moves what is selected to the folder on the other side. */
  private async across(method: "burrow.copy" | "burrow.move"): Promise<void> {
    const into = this.tab?.split?.other.uri;
    const sources = this.targets().map((i) => i.uri);
    if (into && sources.length) await this.act(method, { sources, into });
  }

  private async duplicate(): Promise<void> {
    const into = this.tab?.uri;
    const sources = this.targets().map((i) => i.uri);
    if (into && sources.length) await this.act("burrow.copy", { sources, into });
  }

  private async trash(): Promise<void> {
    const uris = this.targets().map((i) => i.uri);
    if (uris.length) await this.act("burrow.trash", { uris });
  }

  /** Renames the one, or opens the batch dialog when several are selected. */
  private rename(item = this.focused()): void {
    const chosen = this.selected();
    if (chosen.length > 1) {
      // In the order shown, which is the order they are numbered in.
      this.renaming = chosen.map((i) => i.uri);
      return;
    }
    if (!item) return;
    this.asking = {
      title: `Rename ${item.name}`,
      value: item.name,
      run: async (name) => {
        const made = await this.act<{ uri: string }>("burrow.rename", { uri: item.uri, name });
        if (made) this.choose(made.uri);
      },
    };
  }

  private async renameAll(pattern: unknown): Promise<void> {
    const uris = this.renaming;
    this.renaming = undefined;
    const made = await this.act<{ uris: string[] }>("burrow.rename.batch", { uris, pattern });
    if (made?.uris.length) this.chooseAll(made.uris);
  }

  protected override command(id: string): void {
    if (id === "burrow.newFolder") this.newFolder();
    else super.command(id);
  }

  private newFolder(into = this.tab?.uri): void {
    if (!into) return;
    this.asking = {
      title: "New folder",
      value: "untitled folder",
      run: async (name) => {
        const made = await this.act<{ uri: string }>("burrow.newFolder", { uri: into, name });
        if (made && into === this.tab?.uri) this.choose(made.uri);
      },
    };
  }

  private async copyPath(): Promise<void> {
    const text = this.targets()
      .map((i) => i.uri)
      .join("\n");
    try {
      await this.host.request("clipboard.write", {
        items: [{ type: "text/plain", data: text }],
      });
    } catch (error) {
      this.say(message(error));
    }
  }

  /** The menu's entries for one item; later features add theirs. */
  protected entries(item: Item): Entry[] {
    const folder = item.kind === "folder";
    return [
      { label: "Open", keys: "Enter", run: () => this.on(item).open() },
      { label: "Cut", keys: "⌘X", run: () => this.copy(true) },
      { label: "Copy", keys: "⌘C", run: () => this.copy(false) },
      ...(folder
        ? [{ label: "Paste into folder", off: !this.clip, run: () => this.paste(item.uri) }]
        : []),
      { label: "Duplicate", run: () => this.duplicate() },
      {
        label: this.targets().length > 1 ? `Rename ${this.targets().length} items…` : "Rename…",
        keys: "F2",
        run: () => this.rename(item),
      },
      { label: "Copy address", run: () => this.copyPath() },
      { label: "Move to Trash", keys: "⌘⌫", run: () => this.trash() },
    ];
  }

  private showMenu(x: number, y: number, entries: Entry[]): void {
    this.menuAt = { x, y, entries };
    void this.updateComplete.then(() => {
      const menu = this.renderRoot.querySelector<HTMLElement>(".menu");
      if (!menu) return;
      menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
      menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
      menu.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    });
  }

  protected override menu(item: Item, x: number, y: number): void {
    this.showMenu(x, y, this.entries(item));
  }

  protected override background(event: MouseEvent): void {
    event.preventDefault();
    this.showMenu(event.clientX, event.clientY, this.folderEntries());
  }

  /** The menu's entries for the folder itself. */
  protected folderEntries(): Entry[] {
    return [
      { label: "New folder", keys: "⇧⌘N", run: () => this.newFolder() },
      { label: "Paste", keys: "⌘V", off: !this.clip, run: () => this.paste() },
      { label: "Undo", keys: "⌘Z", off: !this.report.canUndo, run: () => this.act("burrow.undo") },
      { label: "Redo", keys: "⇧⌘Z", off: !this.report.canRedo, run: () => this.act("burrow.redo") },
    ];
  }

  protected override onKey(event: KeyboardEvent): boolean {
    const target = event.composedPath()[0] as HTMLElement | undefined;
    const done = (..._did: unknown[]) => {
      event.preventDefault();
      return true;
    };
    if (this.menuAt || this.asking || this.renaming) {
      if (event.key !== "Escape") return false;
      this.menuAt = undefined;
      this.asking = undefined;
      this.renaming = undefined;
      return done();
    }
    if (target?.matches?.("input, textarea, select, video, audio")) return false;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod) {
      if (key === "c") return done(this.copy(false));
      if (key === "x") return done(this.copy(true));
      if (key === "v") return done(this.paste());
      if (key === "z") return done(this.act(event.shiftKey ? "burrow.redo" : "burrow.undo"));
      if (key === "n" && event.shiftKey) return done(this.newFolder());
    }
    if (key === "delete" || (mod && key === "backspace")) return done(this.trash());
    if (key === "f2") return done(this.rename());
    if (key === "f5" && this.tab?.split) return done(this.across("burrow.copy"));
    if (key === "f6" && this.tab?.split) return done(this.across("burrow.move"));
    return super.onKey(event);
  }

  protected override tools(): unknown {
    return html`<button
        aria-label="Undo"
        title="Undo (⌘/Ctrl+Z)"
        ?disabled=${!this.report.canUndo}
        @click=${() => this.act("burrow.undo")}
      >
        ↶
      </button>
      <button
        aria-label="Redo"
        title="Redo (⇧⌘/Ctrl+Z)"
        ?disabled=${!this.report.canRedo}
        @click=${() => this.act("burrow.redo")}
      >
        ↷
      </button>
      <button title="New folder (⇧⌘/Ctrl+N)" @click=${() => this.newFolder()}>New folder</button>`;
  }

  private menuView() {
    const menu = this.menuAt;
    if (!menu) return nothing;
    return html`<div class="menu" role="menu" style="left:${menu.x}px;top:${menu.y}px">
      ${menu.entries.map(
        (entry) => html`<button
          role="menuitem"
          ?disabled=${entry.off}
          @click=${() => {
            this.menuAt = undefined;
            entry.run();
          }}
        >
          <span>${entry.label}</span><kbd>${entry.keys ?? ""}</kbd>
        </button>`,
      )}
    </div>`;
  }

  private askView() {
    const ask = this.asking;
    if (!ask) return nothing;
    const close = () => (this.asking = undefined);
    return html`<div class="overlay">
      <form
        class="sheet ask"
        role="dialog"
        aria-label=${ask.title}
        @submit=${(e: Event) => {
          e.preventDefault();
          const fields = (e.target as HTMLFormElement).elements;
          const value = (fields.namedItem("value") as HTMLInputElement).value;
          const remember = (fields.namedItem("remember") as HTMLInputElement | null)?.checked;
          close();
          if (value) void ask.run(value, remember ?? false);
        }}
      >
        <strong>${ask.title}</strong>
        <input
          name="value"
          type=${ask.secret ? "password" : "text"}
          aria-label=${ask.secret ? "Password" : "Name"}
          .value=${ask.value}
          autocomplete="off"
        />
        ${
          ask.remember
            ? html`<label><input type="checkbox" name="remember" /> Remember password</label>`
            : nothing
        }
        <div class="buttons">
          <button type="button" @click=${close}>Cancel</button>
          <button type="submit">OK</button>
        </div>
      </form>
    </div>`;
  }

  private conflictView() {
    const job = this.report.jobs.find((j) => j.conflict);
    const conflict = job?.conflict;
    if (!job || !conflict) return nothing;
    const answer = (value: "replace" | "keepBoth" | "skip") => {
      const all = this.renderRoot.querySelector<HTMLInputElement>("#all")?.checked ?? false;
      void this.act("burrow.job.answer", { id: job.id, answer: value, all });
    };
    const side = (size: number, modified: number) => `${formatSize(size)}, ${formatDate(modified)}`;
    return html`<div class="overlay">
      <div class="sheet ask" role="alertdialog" aria-label="Name already taken">
        <strong>${conflict.name} is already there</strong>
        <span>There now: ${side(conflict.existing_size, conflict.existing_modified)}</span>
        <span>Coming in: ${side(conflict.incoming_size, conflict.incoming_modified)}</span>
        <label><input type="checkbox" id="all" /> Do this for every one</label>
        <div class="buttons">
          <button @click=${() => this.act("burrow.job.cancel", { id: job.id })}>Cancel</button>
          <button @click=${() => answer("skip")}>Skip</button>
          <button @click=${() => answer("keepBoth")}>Keep both</button>
          <button @click=${() => answer("replace")}>Replace</button>
        </div>
      </div>
    </div>`;
  }

  private jobsView() {
    if (!this.report.jobs.length) return nothing;
    return html`<div class="jobs">
      ${this.report.jobs.map(
        (job) => html`<div class="job">
          <span title=${job.current}>${job.title}</span>
          <progress max=${job.total || 1} value=${job.bytes}></progress>
          ${
            job.pausable
              ? html`<button
                  @click=${() =>
                    this.act("burrow.job.pause", { id: job.id, paused: job.state !== "paused" })}
                >
                  ${job.state === "paused" ? "Resume" : "Pause"}
                </button>`
              : nothing
          }
          <button @click=${() => this.act("burrow.job.cancel", { id: job.id })}>Cancel</button>
        </div>`,
      )}
    </div>`;
  }

  private renameView() {
    if (!this.renaming) return nothing;
    return html`<burrow-rename
      .host=${this.host}
      .uris=${this.renaming}
      @rename=${(e: CustomEvent) => void this.renameAll(e.detail)}
      @close=${() => (this.renaming = undefined)}
    ></burrow-rename>`;
  }

  protected override overlays(): unknown {
    return html`${this.renameView()}${this.menuView()}${this.askView()}${this.conflictView()}`;
  }

  /** What sits between the folder and the status bar. */
  protected override footer(): unknown {
    return this.jobsView();
  }

  protected override updated(changed: Map<PropertyKey, unknown>): void {
    super.updated(changed);
    // A rename starts with the name selected, up to the extension.
    if (changed.has("asking") && this.asking) {
      const input = this.renderRoot.querySelector<HTMLInputElement>("input[name=value]");
      const dot = this.asking.value.lastIndexOf(".");
      input?.focus();
      input?.setSelectionRange(0, dot > 0 ? dot : this.asking.value.length);
    }
  }
}

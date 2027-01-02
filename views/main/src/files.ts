// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** File work: the right-click menu, its keys, the jobs that run, and undo. */
import { type CSSResultGroup, css, html, nothing } from "lit";
import { BurrowApp, OS } from "./app.js";
import { message } from "./host.js";
import { type Entry, forSelection, historyKey, inSections, keyLabel } from "./menu.js";
import { formatDate, formatSize, type Item, nameOf } from "./model.js";
import type { Place } from "./places-model.js";
import { trashQuestion } from "./sections.js";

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
  undoName?: string | null;
  redoName?: string | null;
}

export type { Entry };

export interface Ask {
  title: string;
  value: string;
  /** A password: hidden as it is typed. */
  secret?: boolean;
  /** A yes-or-no question: these words take the place of the input. */
  note?: string;
  submit?: string;
  run: (value: string) => Promise<unknown>;
}

const POLL = 250;

export class BurrowFiles extends BurrowApp {
  static override styles: CSSResultGroup = [
    BurrowApp.styles,
    css`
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
      .menu hr {
        border: 0;
        border-top: 1px solid var(--camo-color-outline-variant, GrayText);
        margin: 4px 6px;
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
      .sheet.ask .note {
        white-space: pre-line;
        overflow-wrap: anywhere;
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
  };

  declare private menuAt: { x: number; y: number; entries: (Entry | null)[] } | undefined;
  declare protected asking: Ask | undefined;
  declare private report: Report;
  declare protected clip: { uris: string[]; cut: boolean } | undefined;

  #polling: ReturnType<typeof setTimeout> | undefined;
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
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("pointerdown", this.#away);
    clearTimeout(this.#polling);
  }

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

  private async duplicate(): Promise<void> {
    const into = this.tab?.uri;
    const sources = this.targets().map((i) => i.uri);
    if (into && sources.length) await this.act("burrow.copy", { sources, into });
  }

  private async trash(): Promise<void> {
    const uris = this.targets().map((i) => i.uri);
    if (uris.length) await this.act("burrow.trash", { uris });
  }

  private rename(item = this.focused()): void {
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

  protected newFolder(into = this.tab?.uri): void {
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
    const uris = this.targets().map((i) => i.uri);
    try {
      const { paths } = await this.host.call<{ paths: string[] }>("burrow.paths", { uris });
      await this.host.request("clipboard.write", {
        items: [{ type: "text/plain", data: paths.join("\n") }],
      });
    } catch (error) {
      this.say(message(error));
    }
  }

  /** The menu's entries for one item; later features add theirs. */
  protected entries(item: Item): Entry[] {
    const folder = item.kind === "folder";
    const count = this.targets().length;
    const several = `${count} items`;
    return [
      {
        label: "Open",
        many: `Open ${several}`,
        keys: "Enter",
        section: 1,
        run: () => (count > 1 ? this.openChosen() : this.on(item).open()),
      },
      { label: "Cut", many: `Cut ${several}`, keys: "⌘X", section: 2, run: () => this.copy(true) },
      {
        label: "Copy",
        many: `Copy ${several}`,
        keys: "⌘C",
        section: 2,
        run: () => this.copy(false),
      },
      ...(folder
        ? [
            {
              label: "Paste into folder",
              off: !this.clip,
              section: 2,
              run: () => this.paste(item.uri),
            },
          ]
        : []),
      { label: "Duplicate", many: `Duplicate ${several}`, section: 2, run: () => this.duplicate() },
      { label: "Copy path", many: `Copy ${count} paths`, section: 2, run: () => this.copyPath() },
      { label: "Rename…", keys: "F2", section: 3, run: () => this.rename(item) },
      {
        label: "Compress",
        many: this.together() ? `Compress ${several}` : undefined,
        section: 3,
        run: () => this.compress(),
      },
      ...(folder && this.general && !item.inside
        ? [
            {
              label: "Pin to sidebar",
              section: 3,
              run: () => void this.loadPlaces("burrow.places.pin", { uri: item.uri }),
            },
          ]
        : []),
      {
        label: "Move to Trash",
        many: `Move ${several} to Trash`,
        keys: "⌘⌫",
        section: 4,
        run: () => this.trash(),
      },
    ];
  }

  /** Whether everything selected is in one folder, as one ZIP needs. */
  private together(): boolean {
    const above = this.targets().map((i) => i.uri.replace(/\/?[^/]+\/?$/, ""));
    return new Set(above).size < 2;
  }

  private async compress(): Promise<void> {
    const uris = this.targets().map((i) => i.uri);
    if (uris.length) await this.act("burrow.compress", { uris });
  }

  /** Files open in their apps; folders open in new tabs. */
  private openChosen(): void {
    for (const item of this.targets()) {
      if (item.kind === "file") this.open(item);
      else this.addTab(item.uri);
    }
  }

  private showMenu(x: number, y: number, entries: Entry[]): void {
    this.menuAt = { x, y, entries: inSections(entries) };
    void this.updateComplete.then(() => {
      const menu = this.renderRoot.querySelector<HTMLElement>(".menu");
      if (!menu) return;
      menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth - 4))}px`;
      menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight - 4))}px`;
      menu.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    });
  }

  protected override placeMenu(place: Place, x: number, y: number): void {
    if (place.eject) {
      this.showMenu(x, y, [{ label: "Eject", run: () => void this.ejectDisk(place) }]);
      return;
    }
    const list = this.sidebarPlaces?.favourites ?? [];
    const at = list.findIndex((p) => p.file === place.file);
    const move = (to: number) => this.loadPlaces("burrow.places.move", { file: place.file, to });
    this.showMenu(x, y, [
      { label: "Move up", off: at <= 0, run: () => void move(at - 1) },
      { label: "Move down", off: at >= list.length - 1, run: () => void move(at + 1) },
      {
        label: "Remove from sidebar",
        run: () => void this.loadPlaces("burrow.places.unpin", { file: place.file }),
      },
    ]);
  }

  protected override folderMenu(uri: string, x: number, y: number): void {
    this.showMenu(x, y, [{ label: "Move to Trash", keys: "⌘⌫", run: () => this.trashFolder(uri) }]);
  }

  /** Asks first: the tree shows pictures, and the folder may hold more. */
  private async trashFolder(uri: string): Promise<void> {
    try {
      const got = await this.host.call<{ files: number; path: string }>("burrow.count", { uri });
      this.asking = {
        ...trashQuestion(decodeURIComponent(nameOf(uri)), got.path, got.files),
        value: "",
        run: async () => {
          if (await this.act("burrow.trash", { uris: [uri] })) this.leaveFolder(uri);
        },
      };
    } catch (error) {
      this.say(message(error));
    }
  }

  protected override menu(item: Item, x: number, y: number): void {
    this.showMenu(x, y, forSelection(this.entries(item), this.targets().length));
  }

  protected override background(event: MouseEvent): void {
    event.preventDefault();
    this.showMenu(event.clientX, event.clientY, this.folderEntries());
  }

  /** The menu's entries for the folder itself. */
  protected folderEntries(): Entry[] {
    const { undoName, redoName, canUndo, canRedo } = this.report;
    return [
      { label: "New folder", keys: "⇧⌘N", section: 1, run: () => this.newFolder() },
      { label: "Paste", keys: "⌘V", off: !this.clip, section: 1, run: () => this.paste() },
      {
        label: undoName ? `Undo ${undoName}` : "Undo",
        keys: "⌘Z",
        off: !canUndo,
        section: 2,
        run: () => this.act("burrow.undo"),
      },
      {
        label: redoName ? `Redo ${redoName}` : "Redo",
        keys: "⇧⌘Z",
        off: !canRedo,
        section: 2,
        run: () => this.act("burrow.redo"),
      },
      {
        label: this.session?.hidden ? "Hide hidden files" : "Show hidden files",
        section: 3,
        run: () => this.toggleHidden(),
      },
    ];
  }

  protected override onKey(event: KeyboardEvent): boolean {
    const target = event.composedPath()[0] as HTMLElement | undefined;
    const done = (..._did: unknown[]) => {
      event.preventDefault();
      return true;
    };
    if (this.menuAt || this.asking) {
      if (event.key !== "Escape") return false;
      this.menuAt = undefined;
      this.asking = undefined;
      return done();
    }
    if (target?.matches?.("input, textarea, select, video, audio")) return false;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (mod) {
      if (key === "c") return done(this.copy(false));
      if (key === "x") return done(this.copy(true));
      if (key === "v") return done(this.paste());
      const history = historyKey(event, OS);
      if (history) return done(this.act(`burrow.${history}`));
      if (key === "n" && event.shiftKey) return done(this.newFolder());
    }
    if (key === "delete" || (mod && key === "backspace")) {
      const folder = target?.closest<HTMLElement>("[data-folder]")?.dataset.folder;
      return done(folder ? this.trashFolder(folder) : this.trash());
    }
    if (key === "f2") return done(this.rename());
    return super.onKey(event);
  }

  private menuView() {
    const menu = this.menuAt;
    if (!menu) return nothing;
    return html`<div class="menu" role="menu" style="left:${menu.x}px;top:${menu.y}px">
      ${menu.entries.map((entry) => {
        if (!entry) return html`<hr role="separator" />`;
        return html`<button
          role="menuitem"
          ?disabled=${entry.off}
          @click=${() => {
            this.menuAt = undefined;
            entry.run();
          }}
        >
          <span>${entry.label}</span><kbd>${entry.keys ? keyLabel(entry.keys, OS) : ""}</kbd>
        </button>`;
      })}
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
          const input = (e.target as HTMLFormElement).elements.namedItem("value");
          const value = (input as HTMLInputElement | null)?.value ?? "";
          close();
          if (value || ask.note) void ask.run(value);
        }}
      >
        <strong>${ask.title}</strong>
        ${
          ask.note
            ? html`<span class="note">${ask.note}</span>`
            : html`<input
                name="value"
                type=${ask.secret ? "password" : "text"}
                aria-label=${ask.secret ? "Password" : "Name"}
                .value=${ask.value}
                autocomplete="off"
              />`
        }
        <div class="buttons">
          <button type="button" @click=${close}>Cancel</button>
          <button type="submit">${ask.submit ?? "OK"}</button>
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

  protected override overlays(): unknown {
    return html`${this.menuView()}${this.askView()}${this.conflictView()}`;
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
      // A question starts on Cancel, so a stray Enter changes nothing.
      if (this.asking.note) {
        this.renderRoot.querySelector<HTMLButtonElement>(".ask button[type=button]")?.focus();
      }
      input?.setSelectionRange(0, dot > 0 ? dot : this.asking.value.length);
    }
  }
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Burrow's one view: tabs, path bar, places, the four layouts, the preview panel, Quick Look. */
import "@lit-labs/virtualizer";
import { clampWidth, NARROW_PX, TREE_WIDTH, TreeDock } from "./dock.js";
import "./folder-tree.js";
import { Home, isGeneral, openFolder, projectOf } from "./folders.js";
import "./preview.js";
import { applyTheme } from "./theme.js";
import "./thumb.js";

import { type CSSResultGroup, html, LitElement, nothing } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { styleMap } from "lit/directives/style-map.js";

import { Host, message } from "./host.js";
import {
  clampPanel,
  clampTile,
  closeTab,
  crumbs,
  formatDate,
  formatSize,
  freshSession,
  go,
  goBack,
  goForward,
  handedFile,
  type Item,
  menuCommand,
  menuSwitch,
  moveTab,
  NOTHING,
  nameOf,
  newTab,
  openInTabs,
  panelShown,
  parentOf,
  restore,
  rootOf,
  type Selection,
  type Session,
  SHOWS,
  type SortKey,
  SWITCHERS,
  select,
  sortedBy,
  sortedOnce,
  splitTab,
  stepped,
  switchPane,
  type Tab,
  TILE_SIZES,
  tilesPerRow,
  togglePanel,
  VIEWS,
  type ViewKind,
} from "./model.js";
import { inArchive } from "./passwords.js";
import {
  type GridRow,
  gridRows,
  rowStep,
  type Section,
  sectionsOf,
  shownIn,
  shows,
} from "./sections.js";
import { styles } from "./styles.js";
import { icon } from "./thumb.js";

interface Root {
  uri: string;
  name: string;
}

interface Listing {
  items?: Item[];
  error?: string;
}

/** A side that isn't active, while it is being drawn. */
interface Drawing {
  tab: Tab;
  selection: Selection;
}

const VIEW_ICONS: Record<ViewKind, string> = { list: "☰", grid: "▦", columns: "▥", gallery: "▣" };
const COLUMNS: [SortKey, string][] = [
  ["name", "Name"],
  ["size", "Size"],
  ["kind", "Kind"],
  ["modified", "Modified"],
];

export class BurrowApp extends LitElement {
  static override styles: CSSResultGroup = styles;
  static override properties = {
    roots: { state: true },
    general: { state: true },
    session: { state: true },
    listings: { state: true },
    selection: { state: true },
    quick: { state: true },
    full: { state: true },
    perRow: { state: true },
    failed: { state: true },
    trees: { state: true },
    closed: { state: true },
  };

  declare private roots: Root[] | undefined;
  /** A general field: Burrow opens and closes folders itself. */
  declare private general: boolean;
  declare private session: Session | undefined;
  declare private listings: Map<string, Listing>;
  declare private selection: Selection;
  declare private quick: boolean;
  /** Quick Look fills the screen. */
  declare private full: boolean;
  declare private perRow: number;
  declare private failed: string;
  /** The folders listed with their subfolders, and the sections that are closed. */
  declare private trees: Map<string, Listing & { capped?: boolean }>;
  declare private closed: ReadonlySet<string>;
  #sectioned: { of: Item[]; key: unknown[]; sections: Section[]; items: Item[] } | undefined;

  readonly host = new Host();
  #watches = new Map<string, () => void>();
  #saving: ReturnType<typeof setTimeout> | undefined;
  #typed = "";
  #typedAt = 0;
  #drawing: Drawing | undefined;
  /** What is selected on the side that isn't active. */
  #otherSelection: Selection = NOTHING;
  /** What each submenu was last told is picked. */
  #picked = new Map<string, string>();
  /** How wide the files' side is, for the grid. */
  #width = 0;
  #measured: Element | null = null;
  #resize = new ResizeObserver(([entry]) => {
    if (!entry) return;
    this.#width = entry.contentRect.width;
    this.fit();
  });
  #keys = (event: KeyboardEvent) => this.onKey(event);
  #home = new Home(
    (method, params) => this.host.request(method, params),
    (method, params) => this.host.call(method, params),
  );
  #tree = new TreeDock(
    {
      set: (run, ms) => window.setTimeout(run, ms),
      clear: (handle) => window.clearTimeout(handle as number),
    },
    () => this.requestUpdate(),
  );
  #sized = () => this.#tree.setNarrow(window.innerWidth < NARROW_PX);
  #unheard: (() => void) | undefined;

  constructor() {
    super();
    this.listings = new Map();
    this.selection = NOTHING;
    this.quick = false;
    this.full = false;
    this.perRow = 6;
    this.failed = "";
    this.trees = new Map();
    this.closed = new Set();
    this.general = false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("keydown", this.#keys);
    window.addEventListener("resize", this.#sized);
    this.#sized();
    this.host.onTheme((tokens) => applyTheme(tokens, document.documentElement));
    // The host draws its own way out of full screen.
    this.#unheard = this.host.onFullScreen((on) => {
      if (!on) this.full = false;
    });
    const ready = this.start();
    // Croft holds this until the view says it is up, so it is claimed before anything is awaited.
    this.host.client.handle("openers.handle", async (params) => {
      await ready;
      return { handled: this.openHanded((params as { uris: string[] }).uris) };
    });
    // The menu tells its choices; the command palette may ask for an answer.
    const chosen = async (params: unknown) => {
      await ready;
      this.command((params as { id: string }).id);
      return null;
    };
    this.host.client.handle("commands.execute", chosen);
    this.host.client.onNotification("commands.execute", (params) => void chosen(params));
    this.host.client.onNotification("switchers.selected", (params) => {
      const { switcherId, itemId } = params as { switcherId: string; itemId: string };
      this.apply(this.session && menuSwitch(this.session, switcherId, itemId));
    });
    void ready.then(() => this.fillSwitchers());
  }

  private fit(): void {
    if (this.#width) this.perRow = tilesPerRow(this.#width, this.session?.tile ?? 96);
  }

  /** Runs one of Burrow's menu commands; later features add theirs. */
  protected command(id: string): void {
    this.apply(this.session && menuCommand(this.session, id));
  }

  private apply(made: Session | undefined): void {
    if (!made) return;
    const before = this.session;
    if (made.active !== before?.active) this.forget();
    this.keep(made);
    if (made.hidden !== before?.hidden) this.refresh();
  }

  private async fillSwitchers(): Promise<void> {
    for (const { id, items } of SWITCHERS) {
      await this.host.request("switchers.setItems", { switcherId: id, items }).catch(() => {});
    }
    this.#picked.clear();
    this.tickSwitchers();
  }

  private tickSwitchers(): void {
    const picks = { view: this.tab?.view, sort: this.session?.sort.key };
    for (const { id } of SWITCHERS) {
      const itemId = picks[id];
      if (!itemId || this.#picked.get(id) === itemId) continue;
      this.#picked.set(id, itemId);
      this.host.request("switchers.setCurrent", { switcherId: id, itemId }).catch(() => {});
    }
  }

  /** Shows what Croft asked Burrow to open (its `contributes.openers`). */
  private openHanded(uris: string[]): boolean {
    const made = this.session && openInTabs(this.session, uris, this.rootUris());
    if (!made) return false;
    this.forget();
    this.failed = "";
    this.keep(made);
    // A picked picture or video is shown, not just its folder.
    const shown = uris
      .map(handedFile)
      .filter((uri) => uri !== undefined)
      .pop();
    if (shown) {
      this.selection = { uris: new Set([shown]), focus: shown };
      this.quick = true;
    }
    return true;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.#keys);
    window.removeEventListener("resize", this.#sized);
    this.#resize.disconnect();
    for (const stop of this.#watches.values()) stop();
    this.#unheard?.();
  }

  protected async start(): Promise<void> {
    try {
      await this.host.client.ready;
      this.general = await isGeneral((method, params) => this.host.request(method, params));
      const list = () => this.host.call<{ roots: Root[] }>("burrow.roots");
      let { roots } = await list();
      if (await this.#home.first(this.general, roots.length)) ({ roots } = await list());
      this.roots = roots;
      const first = roots[0];
      if (!first) {
        // The last folder was closed: nothing is left to show or watch.
        this.session = undefined;
        this.show();
        return;
      }
      const uris = roots.map((r) => r.uri);
      const kept = await this.host.call<{ session: unknown }>("burrow.session.get");
      this.session = restore(kept.session, uris) ?? freshSession(first.uri);
      this.#tree.restore(this.session.treeDocked);
      this.fit();
      this.show();
    } catch (error) {
      this.failed = message(error);
    }
  }

  /** Picks a folder in Croft's picker and shows it (general field). */
  private async addFolder(): Promise<void> {
    try {
      const id = await openFolder((method, params) => this.host.request(method, params));
      if (!id) return;
      this.failed = "";
      await this.start();
      const root = this.roots?.find((r) => projectOf(r.uri) === id);
      if (root) this.navigate(root.uri);
    } catch (error) {
      this.failed = message(error);
    }
  }

  private async closeFolder(uri: string): Promise<void> {
    try {
      await this.host.request("projects.close", { projectId: projectOf(uri) });
      await this.start();
    } catch (error) {
      this.failed = message(error);
    }
  }

  get tab(): Tab | undefined {
    return this.#drawing?.tab ?? this.session?.tabs[this.session.active];
  }

  /** What is selected on the side being drawn, or else on the active one. */
  private marked(): Selection {
    return this.#drawing?.selection ?? this.selection;
  }

  /** Whether the side being drawn is the one that isn't active. */
  protected drawingOther(): boolean {
    return this.#drawing !== undefined;
  }

  /** Runs `draw` as if the given side were the active one, so a view draws either of them. */
  private as<T>(drawing: Drawing | undefined, draw: () => T): T {
    const before = this.#drawing;
    this.#drawing = drawing;
    try {
      return draw();
    } finally {
      this.#drawing = before;
    }
  }

  /** Keeps the side for a list that draws its rows later. */
  private bound<A, T>(draw: (arg: A) => T): (arg: A) => T {
    const drawing = this.#drawing;
    return (arg) => this.as(drawing, () => draw(arg));
  }

  private otherSide(): Drawing | undefined {
    const split = this.tab?.split;
    return split && { tab: split.other, selection: this.#otherSelection };
  }

  private forget(): void {
    this.selection = NOTHING;
    this.#otherSelection = NOTHING;
  }

  /** The folders on screen: the tab's, and in columns every folder above it too. */
  private folders(): string[] {
    const tab = this.tab;
    if (!tab) return [];
    if (tab.view !== "columns") return [tab.uri];
    const root = this.rootFor(tab.uri);
    return root ? crumbs(tab.uri, root.uri, root.name).map((c) => c.uri) : [tab.uri];
  }

  private rootFor(uri: string): Root | undefined {
    const found = rootOf(
      uri,
      (this.roots ?? []).map((r) => r.uri),
    );
    return this.roots?.find((r) => r.uri === found);
  }

  /** Whether the side on show is listed with its subfolders: grid and gallery only. */
  private deep(): boolean {
    const tab = this.tab;
    if (!tab?.deep || inArchive(tab.uri)) return false;
    return tab.view === "grid" || tab.view === "gallery";
  }

  /** The folders on screen on both sides, and whether each is shown with its subfolders. */
  private onScreen(): Map<string, boolean> {
    const found = new Map<string, boolean>();
    const add = () => {
      for (const uri of this.folders()) found.set(uri, found.get(uri) === true);
      if (this.tab && this.deep()) found.set(this.tab.uri, true);
    };
    add();
    const other = this.otherSide();
    if (other) this.as(other, add);
    return found;
  }

  /** Lists and watches what is on screen, and drops what is not. */
  protected show(): void {
    const wanted = new Map(
      [...this.onScreen()].map(([uri, deep]) => [`${deep} ${uri}`, { uri, deep }]),
    );
    for (const [key, stop] of this.#watches) {
      if (!wanted.has(key)) {
        stop();
        this.#watches.delete(key);
      }
    }
    for (const [key, { uri, deep }] of wanted) {
      if (this.#watches.has(key)) continue;
      this.#watches.set(
        key,
        this.host.watch(uri, () => void this.list(uri), deep),
      );
      void this.list(uri);
    }
  }

  async list(uri: string): Promise<void> {
    if (this.onScreen().get(uri)) void this.listTree(uri);
    let listing: Listing;
    try {
      listing = await this.host.call<{ items: Item[] }>("burrow.list", {
        uri,
        hidden: this.session?.hidden ?? false,
      });
    } catch (error) {
      listing = { error: message(error) };
      this.unlisted(uri, error);
    }
    this.listings = new Map(this.listings).set(uri, listing);
  }

  private async listTree(uri: string): Promise<void> {
    let tree: Listing & { capped?: boolean };
    try {
      tree = await this.host.call<{ items: Item[]; capped: boolean }>("burrow.tree", {
        uri,
        hidden: this.session?.hidden ?? false,
      });
    } catch (error) {
      tree = { error: message(error) };
    }
    this.trees = new Map(this.trees).set(uri, tree);
  }

  /** A folder that couldn't be listed; later features may offer a way in. */
  protected unlisted(_uri: string, _error: unknown): void {}

  refresh(): void {
    for (const uri of this.onScreen().keys()) void this.list(uri);
  }

  /** Keeps a change to the session, and saves it shortly after. */
  protected keep(session: Session): void {
    this.session = session;
    this.fit();
    this.tickSwitchers();
    this.show();
    clearTimeout(this.#saving);
    this.#saving = setTimeout(() => {
      this.host.call("burrow.session.set", { session: this.session }).catch(() => {});
    }, 300);
  }

  private change(tab: Tab): void {
    const session = this.session;
    if (!session) return;
    if (tab.uri !== this.tab?.uri) {
      this.selection = NOTHING;
      this.failed = "";
    }
    this.keep({
      ...session,
      tabs: session.tabs.map((t, i) => (i === session.active ? tab : t)),
    });
  }

  /** Says in the status bar why something didn't work. */
  protected say(problem: string): void {
    this.failed = problem;
  }

  /** Selects one entry of the current folder. */
  protected chooseAll(uris: string[]): void {
    this.selection = { uris: new Set(uris), focus: uris[0] };
  }

  protected choose(uri: string): void {
    this.selection = { uris: new Set([uri]), focus: uri };
  }

  /** Whether hidden files are shown. */
  protected showsHidden(): boolean {
    return this.session?.hidden ?? false;
  }

  protected rootUris(): string[] {
    return (this.roots ?? []).map((r) => r.uri);
  }

  /** A right click that no item took. */
  protected background(_event: MouseEvent): void {}

  navigate(uri: string): void {
    if (this.tab) this.change(go(this.tab, uri));
  }

  private activate(index: number): void {
    if (!this.session || index === this.session.active) return;
    this.forget();
    this.keep({ ...this.session, active: index });
  }

  private addTab(uri = this.tab?.uri): void {
    if (!this.session || !uri) return;
    this.forget();
    const tabs = [...this.session.tabs, newTab(uri, this.tab?.view)];
    this.keep({ ...this.session, tabs, active: tabs.length - 1 });
  }

  private removeTab(index: number): void {
    if (!this.session) return;
    this.forget();
    this.keep(closeTab(this.session, index));
  }

  private toggleSplit(): void {
    const tab = this.tab;
    if (!tab) return;
    this.#otherSelection = NOTHING;
    this.change(splitTab(tab));
  }

  /** Makes the given side the active one; the toolbar, keys and preview follow it. */
  private activateSide(side: number): void {
    const session = this.session;
    const tab = this.tab;
    if (!session || !tab?.split || tab.split.side === side) return;
    [this.selection, this.#otherSelection] = [this.#otherSelection, this.selection];
    const tabs = session.tabs.map((t, i) => (i === session.active ? switchPane(tab) : t));
    this.keep({ ...session, tabs });
  }

  items(uri = this.tab?.uri): Item[] {
    const tab = this.tab;
    const media = uri === tab?.uri && (tab?.view === "grid" || tab?.view === "gallery");
    if (media && (tab.show || this.deep())) return this.sectioned().items;
    const listing = uri ? this.listings.get(uri) : undefined;
    return listing?.items && this.session ? sortedOnce(listing.items, this.session.sort) : [];
  }

  /** What the grid and gallery show when filtered or with subfolders, kept until that changes. */
  private sectioned(): { sections: Section[]; items: Item[] } {
    const tab = this.tab;
    const deep = this.deep();
    const listing = tab && (deep ? this.trees : this.listings).get(tab.uri);
    if (!tab || !listing?.items || !this.session) return { sections: [], items: [] };
    const sorted = sortedOnce(listing.items, this.session.sort);
    const key = [tab.show, deep, this.closed];
    const kept = this.#sectioned;
    if (kept?.of === sorted && key.every((part, i) => part === kept.key[i])) return kept;
    const shown = sorted.filter((i) => shows(i, tab.show));
    const sections = deep ? sectionsOf(shown, tab.uri) : [];
    const items = deep ? shownIn(sections, this.closed) : shown;
    this.#sectioned = { of: sorted, key, sections, items };
    return this.#sectioned;
  }

  /** The grid's rows when it has sections; a later feature can take the grid over. */
  protected grouped(): GridRow[] | undefined {
    if (this.tab?.view !== "grid" || !this.deep()) return undefined;
    return gridRows(this.sectioned().sections, this.perRow, this.closed);
  }

  private fold(uri: string): void {
    const closed = new Set(this.closed);
    if (!closed.delete(uri)) closed.add(uri);
    this.closed = closed;
  }

  /** The item keys act on. */
  focused(): Item | undefined {
    const { focus } = this.marked();
    return this.items().find((i) => i.uri === focus);
  }

  selected(): Item[] {
    const { uris } = this.marked();
    return this.items().filter((i) => uris.has(i.uri));
  }

  private pick(item: Item, event?: MouseEvent): void {
    const order = this.items().map((i) => i.uri);
    const mode = event?.shiftKey ? "range" : event?.metaKey || event?.ctrlKey ? "toggle" : "one";
    this.selection = select(this.selection, order, item.uri, mode);
  }

  protected open(item: Item): void {
    if (item.kind === "file") {
      this.host
        .request("openers.open", { uri: item.uri })
        .catch((error) => (this.failed = message(error)));
    } else {
      this.navigate(item.uri);
    }
  }

  private up(): void {
    const tab = this.tab;
    if (!tab) return;
    const above = parentOf(
      tab.uri,
      (this.roots ?? []).map((r) => r.uri),
    );
    if (above) {
      this.navigate(above);
      this.selection = { uris: new Set([tab.uri]), focus: tab.uri };
    }
  }

  protected move(step: number, extend: boolean): void {
    const order = this.items().map((i) => i.uri);
    // Up and down in sections go by the rows as drawn, which needn't be full.
    const rows = this.grouped()?.map((r) => ("tiles" in r ? r.tiles.map((i) => i.uri) : []));
    const next =
      rows && Math.abs(step) === this.perRow
        ? rowStep(rows, this.selection.focus, step < 0 ? -1 : 1)
        : stepped(order, this.selection.focus, step);
    if (!next) return;
    this.selection = extend
      ? { uris: new Set([...this.selection.uris, next]), focus: next }
      : select(this.selection, order, next, "one");
    void this.updateComplete.then(() => {
      const side = this.renderRoot.querySelector(".pane.on") ?? this.renderRoot;
      const list = side.querySelector("lit-virtualizer");
      const at = order.indexOf(next);
      let row = this.tab?.view === "grid" ? Math.floor(at / this.perRow) : at;
      if (rows) row = rows.findIndex((r) => r.includes(next));
      list?.element(row)?.scrollIntoView({ block: "nearest" });
      side
        .querySelector(`[data-uri="${CSS.escape(next)}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  /** Keys the file list and the window answer. Returns whether it did. */
  protected onKey(event: KeyboardEvent): boolean {
    const target = event.composedPath()[0] as HTMLElement | undefined;
    if (target?.matches?.("input, textarea, select, video, audio")) return false;
    if (event.key === "Escape") {
      if (this.#tree.escape()) return true;
      if (this.quick) this.quick = false;
      else this.selection = NOTHING;
      return true;
    }
    const tab = this.tab;
    const session = this.session;
    if (!tab || !session) return false;
    const mod = event.metaKey || event.ctrlKey;
    const grid = tab.view === "grid";
    const flat = tab.view === "gallery";
    const done = (..._did: unknown[]) => {
      event.preventDefault();
      return true;
    };
    if (mod) {
      if (event.key === "\\") return done(this.toggleSplit());
      if (event.key === "`") return done(this.dockTree());
      const view = VIEWS[Number(event.key) - 1];
      if (view) return done(this.change({ ...tab, view }));
      switch (event.key.toLowerCase()) {
        case "t":
          return done(this.addTab());
        case "w":
          return done(this.removeTab(session.active));
        case "i":
          return done(this.keep(togglePanel(session)));
        case "[":
          return done(this.change(goBack(tab)));
        case "]":
          return done(this.change(goForward(tab)));
        case "arrowup":
          return done(this.up());
        case "a":
          this.selection = {
            uris: new Set(this.items().map((i) => i.uri)),
            focus: this.selection.focus,
          };
          return done();
        default:
          return false;
      }
    }
    // A focused button or link keeps its own Space and Enter.
    const pressing = target?.matches?.("button, a") && !target.closest("[data-uri]");
    if (pressing && (event.key === " " || event.key === "Enter")) return false;
    if (event.key === "Tab" && tab.split && !target?.matches?.("button, a, [tabindex]")) {
      return done(this.activateSide(tab.split.side === 0 ? 1 : 0));
    }
    const item = this.focused();
    switch (event.key) {
      case " ":
        if (item) this.quick = !this.quick;
        return done();
      case "Enter":
        if (item) this.open(item);
        return done();
      case "ArrowDown":
        return done(this.move(grid ? this.perRow : 1, event.shiftKey));
      case "ArrowUp":
        return done(this.move(grid ? -this.perRow : -1, event.shiftKey));
      case "ArrowRight":
        if (tab.view === "columns") {
          if (item && item.kind !== "file") this.navigate(item.uri);
        } else if (grid || flat || this.quick) this.move(1, event.shiftKey);
        return done();
      case "ArrowLeft":
        if (tab.view === "columns") this.up();
        else if (grid || flat || this.quick) this.move(-1, event.shiftKey);
        return done();
      case "Backspace":
        return done(this.up());
      default:
        if (event.key.length !== 1 || event.altKey) return false;
        return done(this.typeAhead(event.key));
    }
  }

  private typeAhead(key: string): void {
    const now = Date.now();
    this.#typed = now - this.#typedAt > 800 ? key : this.#typed + key;
    this.#typedAt = now;
    const wanted = this.#typed.toLowerCase();
    const found = this.items().find((i) => i.name.toLowerCase().startsWith(wanted));
    if (found) {
      this.selection = { uris: new Set([found.uri]), focus: found.uri };
      this.move(0, false);
    }
  }

  protected tabBar() {
    const session = this.session;
    if (!session) return nothing;
    return html`<div class="bar tabs" role="tablist">
      ${session.tabs.map(
        (tab, i) => html`<span
          class="tab ${i === session.active ? "on" : ""}"
          draggable="true"
          data-drop-on=${tab.uri}
          @dragstart=${(e: DragEvent) => e.dataTransfer?.setData("text/burrow-tab", String(i))}
          @dragover=${(e: DragEvent) => e.preventDefault()}
          @drop=${(e: DragEvent) => {
            const from = e.dataTransfer?.getData("text/burrow-tab");
            if (from) this.keep(moveTab(session, Number(from), i));
          }}
        >
          <button role="tab" aria-selected=${i === session.active} @click=${() => this.activate(i)}>
            ${this.rootFor(tab.uri)?.uri === tab.uri ? this.rootFor(tab.uri)?.name : nameOf(tab.uri)}
          </button>
          ${
            session.tabs.length > 1
              ? html`<button aria-label="Close tab" @click=${() => this.removeTab(i)}>×</button>`
              : nothing
          }
        </span>`,
      )}
      <button aria-label="New tab" title="New tab" @click=${() => this.addTab()}>＋</button>
    </div>`;
  }

  protected toolBar() {
    const tab = this.tab;
    const session = this.session;
    if (!tab || !session) return nothing;
    const root = this.rootFor(tab.uri);
    return html`<div class="bar" role="toolbar">
      <button
        aria-label="Folder tree"
        title="Folder tree (⌘/Ctrl+\`)"
        aria-pressed=${this.#tree.takesSpace}
        @pointerenter=${() => this.#tree.enter()}
        @pointerleave=${() => this.#tree.leave()}
        @click=${() => this.dockTree()}
      >
        ☰
      </button>
      <button aria-label="Back" ?disabled=${!tab.back.length} @click=${() => this.change(goBack(tab))}>‹</button>
      <button aria-label="Forward" ?disabled=${!tab.forward.length} @click=${() => this.change(goForward(tab))}>›</button>
      <button aria-label="Up" ?disabled=${root?.uri === tab.uri} @click=${() => this.up()}>↑</button>
      <span class="crumbs">
        ${
          root
            ? crumbs(tab.uri, root.uri, root.name).map(
                (c, i) =>
                  html`${i ? html`<span>/</span>` : nothing}<button
                      data-drop-on=${c.uri}
                      @click=${() => this.navigate(c.uri)}
                    >${c.name}</button>`,
              )
            : nothing
        }
      </span>
      ${
        tab.view === "grid"
          ? html`<input
              type="range"
              class="tile-size"
              aria-label="Thumbnail size"
              title="Thumbnail size"
              min=${TILE_SIZES.min}
              max=${TILE_SIZES.max}
              step=${TILE_SIZES.step}
              .value=${String(session.tile)}
              @input=${(e: Event) => {
                const tile = clampTile(Number((e.target as HTMLInputElement).value));
                if (this.session) this.keep({ ...this.session, tile });
              }}
            />`
          : nothing
      }
      ${this.mediaTools(tab)}
      ${this.tools()}
      ${VIEWS.map(
        (view, i) => html`<button
          aria-label="${view} view"
          title="${view} (⌘/Ctrl+${i + 1})"
          aria-pressed=${tab.view === view}
          @click=${() => this.change({ ...tab, view })}
        >
          ${VIEW_ICONS[view]}
        </button>`,
      )}
      <button
        aria-pressed=${session.hidden}
        title="Show hidden files"
        @click=${() => {
          this.keep({ ...session, hidden: !session.hidden });
          this.refresh();
        }}
      >
        .*
      </button>
      <button
        aria-label="Split"
        title="Split (⌘/Ctrl+\\)"
        aria-pressed=${tab.split !== undefined}
        @click=${() => this.toggleSplit()}
      >
        ◫
      </button>
      <button
        aria-label="Preview panel"
        title="Preview panel (⌘/Ctrl+I)"
        aria-pressed=${panelShown(session)}
        @click=${() => this.keep(togglePanel(session))}
      >
        ◧
      </button>
    </div>`;
  }

  /** What grid and gallery show (FR-23). */
  private mediaTools(tab: Tab): unknown {
    if (tab.view !== "grid" && tab.view !== "gallery") return nothing;
    return html`${
      inArchive(tab.uri)
        ? nothing
        : html`<button
            aria-pressed=${tab.deep === true}
            @click=${() => this.change({ ...tab, deep: !tab.deep })}
          >
            Include subfolders
          </button>`
    }
      <select
        aria-label="Show"
        @change=${(e: Event) => {
          const picked = e.target as HTMLSelectElement;
          const show = SHOWS.find((s) => s === picked.value);
          const { show: _before, ...rest } = tab;
          this.change(show ? { ...rest, show } : rest);
          // The keys go back to the files.
          picked.blur();
        }}
      >
        <option value="" ?selected=${!tab.show}>All</option>
        <option value="images" ?selected=${tab.show === "images"}>Images</option>
        <option value="videos" ?selected=${tab.show === "videos"}>Videos</option>
        <option value="audio" ?selected=${tab.show === "audio"}>Audio</option>
      </select>`;
  }

  /** Buttons added between the path bar and the view switch. */
  protected tools(): unknown {
    return nothing;
  }

  protected places() {
    return html`<h2>Places</h2>
      ${this.roots?.map(
        (root) => html`<div class="place"><button
          title=${root.name}
          data-drop-on=${root.uri}
          class=${this.tab && this.rootFor(this.tab.uri)?.uri === root.uri ? "selected" : ""}
          @click=${() => this.navigate(root.uri)}
          @auxclick=${() => this.addTab(root.uri)}
        >
          📁 ${root.name}
        </button>${
          this.general
            ? html`<button
                class="close"
                aria-label="Close ${root.name}"
                title="Close folder"
                @click=${() => this.closeFolder(root.uri)}
              >
                ×
              </button>`
            : nothing
        }</div>`,
      )}
      ${
        this.general
          ? html`<button @click=${() => this.addFolder()}>Open folder…</button>`
          : nothing
      }`;
  }

  /** What a click, double click and right click do on an item. */
  protected on(item: Item) {
    return {
      click: (e: MouseEvent) => this.pick(item, e),
      open: () => this.open(item),
      menu: (e: MouseEvent) => {
        e.preventDefault();
        if (!this.selection.uris.has(item.uri)) this.pick(item);
        this.menu(item, e.clientX, e.clientY);
      },
    };
  }

  protected menu(_item: Item, _x: number, _y: number): void {}

  protected row(item: Item, extra = "") {
    const on = this.on(item);
    const chosen = this.marked().uris.has(item.uri);
    return html`<div
      class="row ${chosen ? "selected" : extra}"
      role="option"
      aria-selected=${chosen}
      data-uri=${item.uri}
      draggable="true"
      data-drop-on=${this.dropOnto(item)}
      @click=${on.click}
      @dblclick=${on.open}
      @contextmenu=${on.menu}
    >
      <span>${icon(item)} ${item.name}${item.link ? " ↗" : ""} ${this.marks(item)}</span>
      <span>${item.kind === "folder" ? "" : formatSize(item.size)}</span>
      <span>${item.kind === "folder" ? "Folder" : (item.name.split(".").slice(1).at(-1) ?? "")}</span>
      <span>${formatDate(item.modified)}</span>
    </div>`;
  }

  /** A row of the deepest column: the name alone, with every gesture a list row has. */
  private entry(item: Item) {
    const on = this.on(item);
    const chosen = this.marked().uris.has(item.uri);
    return html`<div
      class="row ${chosen ? "selected" : ""}"
      role="option"
      aria-selected=${chosen}
      data-uri=${item.uri}
      draggable="true"
      data-drop-on=${this.dropOnto(item)}
      @click=${on.click}
      @dblclick=${on.open}
      @contextmenu=${on.menu}
    >
      <span>${icon(item)}</span><span>${item.name} ${this.marks(item)}</span>
    </div>`;
  }

  /** The folder a drop on this item goes into. */
  private dropOnto(item: Item): string | typeof nothing {
    return item.kind === "folder" && !item.inside ? item.uri : nothing;
  }

  /** Extra marks after a name. */
  protected marks(_item: Item): unknown {
    return nothing;
  }

  protected tile(item: Item) {
    const on = this.on(item);
    const chosen = this.marked().uris.has(item.uri);
    return html`<div
      class="tile ${chosen ? "selected" : ""}"
      role="option"
      aria-selected=${chosen}
      aria-label=${item.name}
      title=${item.name}
      data-uri=${item.uri}
      draggable="true"
      data-drop-on=${this.dropOnto(item)}
      @click=${on.click}
      @dblclick=${on.open}
      @contextmenu=${on.menu}
    >
      <burrow-thumb
        .host=${this.host}
        .item=${item}
        .large=${this.tab?.view === "grid" && (this.session?.tile ?? 96) > 128}
      ></burrow-thumb>
      <span>${item.name}</span>
      ${this.marks(item)}
    </div>`;
  }

  protected listView(items: Item[]) {
    const sort = this.session?.sort;
    return html`<div class="row head">
        ${COLUMNS.map(
          ([key, name]) => html`<button
            @click=${() => {
              if (!this.session) return;
              this.keep(sortedBy(this.session, key));
            }}
          >
            ${name} ${sort?.key === key ? (sort.down ? "▾" : "▴") : ""}
          </button>`,
        )}
      </div>
      <lit-virtualizer
        scroller
        role="listbox"
        aria-multiselectable="true"
        .items=${items}
        .renderItem=${this.bound((item: Item) => this.row(item))}
      ></lit-virtualizer>`;
  }

  protected gridView(items: Item[]) {
    let rows: GridRow[] | undefined = this.grouped();
    if (!rows) {
      rows = [];
      for (let at = 0; at < items.length; at += this.perRow) {
        rows.push({ tiles: items.slice(at, at + this.perRow) });
      }
    }
    const size = this.session?.tile ?? 96;
    return html`<lit-virtualizer
      class="grid"
      scroller
      role="listbox"
      aria-multiselectable="true"
      style=${styleMap({ "--thumb": `${size}px`, "--tile": `${size + 16}px` })}
      .items=${rows}
      .renderItem=${this.bound((row: GridRow) =>
        "tiles" in row
          ? html`<div class="tiles">
              ${repeat(
                row.tiles,
                (i) => i.uri,
                this.bound((i: Item) => this.tile(i)),
              )}
            </div>`
          : this.sectionHead(row.head, row.closed),
      )}
    ></lit-virtualizer>`;
  }

  private sectionHead(section: Section, closed: boolean) {
    // The top section of an opened folder goes by the name the path bar gives it.
    const root = this.rootFor(section.uri);
    const atRoot = root && !section.name && root.uri.replace(/\/$/, "") === section.uri;
    const name = atRoot ? root.name : section.name || nameOf(section.uri);
    return html`<button
      class="section"
      aria-expanded=${!closed}
      @click=${() => this.fold(section.uri)}
    >
      ${closed ? "▸" : "▾"} ${name}
      <span>${section.items.length}</span>
    </button>`;
  }

  private columnsView() {
    const folders = this.folders();
    return html`<div class="columns">
      ${folders.map((uri, depth) => {
        const trail = folders[depth + 1];
        const current = depth === folders.length - 1;
        return html`<div class="column" role="listbox">
          ${this.items(uri).map((item) => {
            if (current) return this.entry(item);
            return html`<div
              class="row ${item.uri === trail ? "trail" : ""}"
              role="option"
              aria-selected=${item.uri === trail}
              data-drop-on=${this.dropOnto(item)}
              @click=${() => {
                if (item.kind === "file") {
                  this.navigate(uri);
                  this.selection = { uris: new Set([item.uri]), focus: item.uri };
                } else this.navigate(item.uri);
              }}
            >
              <span>${icon(item)}</span><span>${item.name}</span>
            </div>`;
          })}
        </div>`;
      })}
    </div>`;
  }

  protected galleryView(items: Item[]) {
    const shown = this.focused() ?? items[0];
    return html`<div class="gallery">
      <burrow-preview
        .host=${this.host}
        .item=${shown}
        .details=${false}
        .idle=${this.quick || this.drawingOther()}
      ></burrow-preview>
      <lit-virtualizer
        class="strip"
        scroller
        layout-direction="horizontal"
        role="listbox"
        .layout=${{ direction: "horizontal" }}
        .items=${items}
        .renderItem=${this.bound((i: Item) => this.tile(i))}
      ></lit-virtualizer>
    </div>`;
  }

  protected body(): unknown {
    const tab = this.tab;
    if (!tab) return nothing;
    const listing = this.listings.get(tab.uri);
    if (!listing) return html`<p class="empty">Loading…</p>`;
    if (listing.error) {
      return html`<div class="empty">
        <p>${listing.error}</p>
        <button @click=${() => this.list(tab.uri)}>Retry</button>
      </div>`;
    }
    if (tab.view === "columns") return this.columnsView();
    const deep = this.deep();
    if (deep) {
      const tree = this.trees.get(tab.uri);
      if (!tree) return html`<p class="empty">Loading…</p>`;
      if (tree.error) return html`<p class="empty">${tree.error}</p>`;
    }
    const items = this.items();
    // Closed sections leave nothing to show, but their headings stay.
    const closedOnly = deep && tab.view === "grid" && this.sectioned().sections.length;
    if (!items.length && !closedOnly) {
      const nothingKind = tab.show && (tab.view === "grid" || tab.view === "gallery");
      return html`<p class="empty">
        ${nothingKind ? "Nothing here matches the filter" : "This folder is empty"}
      </p>`;
    }
    if (tab.view === "grid") return this.gridView(items);
    if (tab.view === "gallery") return this.galleryView(items);
    return this.listView(items);
  }

  /** The folder on show, or the tab's two sides. */
  private panes(): unknown {
    const split = this.tab?.split;
    if (!split) return this.body();
    const other = this.otherSide();
    return html`<div class="panes">
      ${[0, 1].map((side) => {
        const active = side === split.side;
        return html`<section
          class="pane ${active ? "on" : ""}"
          aria-label="${side ? "Right" : "Left"} side"
          aria-current=${active}
          data-side=${side}
          data-drop-on=${(active ? this.tab : split.other)?.uri ?? nothing}
          @pointerdown=${() => this.activateSide(side)}
        >
          ${this.as(active ? undefined : other, () => html`${this.paneHead()}${this.body()}`)}
        </section>`;
      })}
    </div>`;
  }

  /** Which folder a side shows; the path bar above is the active side's. */
  private paneHead() {
    const tab = this.tab;
    if (!tab) return nothing;
    const root = this.rootFor(tab.uri);
    return html`<div class="pane-name" title=${tab.uri}>
      ${root?.uri === tab.uri ? root.name : nameOf(tab.uri)}
    </div>`;
  }

  /** A click on the tree's button, or `mod+\``: dock or undock. */
  private dockTree(): void {
    this.#tree.click();
    if (this.session) this.keep({ ...this.session, treeDocked: this.#tree.docked });
  }

  private folderTree() {
    const tab = this.tab;
    const root = tab && this.rootFor(tab.uri);
    if (!tab || !root) return nothing;
    return html`<h2>Folders</h2>
      <burrow-tree
        .host=${this.host}
        root=${root.uri}
        name=${root.name}
        current=${tab.uri}
        .dotted=${this.showsHidden()}
        @pick=${(e: CustomEvent<string>) => {
          this.#tree.pick();
          this.navigate(e.detail);
        }}
      ></burrow-tree>`;
  }

  /** The sidebar: the places, and the docked tree under them with a handle for its width. */
  private side() {
    const session = this.session;
    const docked = this.#tree.takesSpace;
    const size = (width: number) =>
      this.session && this.keep({ ...this.session, treeWidth: clampWidth(width) });
    return html`<nav
        aria-label="Places"
        style=${docked && session ? `width:${session.treeWidth}px` : ""}
      >
        ${this.sidebar()}${docked ? this.folderTree() : nothing}
      </nav>
      ${
        docked && session
          ? html`<div
              class="split"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the folder tree"
              aria-valuenow=${session.treeWidth}
              tabindex="0"
              @keydown=${(e: KeyboardEvent) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                e.stopPropagation();
                const step = e.key === "ArrowRight" ? TREE_WIDTH.step : -TREE_WIDTH.step;
                size(session.treeWidth + step);
              }}
              @pointerdown=${(down: PointerEvent) => {
                const bar = down.currentTarget as HTMLElement;
                bar.setPointerCapture(down.pointerId);
                const from = session.treeWidth - down.clientX;
                const move = (e: PointerEvent) => size(from + e.clientX);
                bar.addEventListener("pointermove", move);
                bar.addEventListener(
                  "pointerup",
                  () => bar.removeEventListener("pointermove", move),
                  { once: true },
                );
              }}
            ></div>`
          : nothing
      }
      ${
        this.#tree.peeking
          ? html`<div
              class="peek"
              style="width:${session?.treeWidth}px"
              @pointerenter=${() => this.#tree.enter()}
              @pointerleave=${() => this.#tree.leave()}
            >
              ${this.folderTree()}
            </div>`
          : nothing
      }`;
  }

  private previewPanel() {
    const session = this.session;
    if (!session || !panelShown(session)) return nothing;
    const size = (width: number) => this.keep({ ...session, panelWidth: clampPanel(width) });
    return html`<div
        class="split"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the preview panel"
        aria-valuenow=${session.panelWidth}
        tabindex="0"
        @keydown=${(e: KeyboardEvent) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.stopPropagation();
          size(session.panelWidth + (e.key === "ArrowLeft" ? 20 : -20));
        }}
        @pointerdown=${(down: PointerEvent) => {
          const bar = down.currentTarget as HTMLElement;
          bar.setPointerCapture(down.pointerId);
          const from = session.panelWidth + down.clientX;
          const move = (e: PointerEvent) => size(from - e.clientX);
          bar.addEventListener("pointermove", move);
          bar.addEventListener("pointerup", () => bar.removeEventListener("pointermove", move), {
            once: true,
          });
        }}
      ></div>
      <aside style="width:${session.panelWidth}px" aria-label="Preview">
        <burrow-preview
          .host=${this.host}
          .item=${this.focused()}
          .idle=${this.quick || this.tab?.view === "gallery"}
        ></burrow-preview>
      </aside>`;
  }

  private quickLook() {
    const item = this.focused();
    if (!this.quick || !item) return nothing;
    return html`<div class="overlay" @click=${(e: Event) => {
      if (e.target === e.currentTarget) this.quick = false;
    }}>
      <div class="sheet quick ${this.full ? "full" : ""}" role="dialog" aria-label="Quick Look">
        <header>
          <button aria-label="Previous" @click=${() => this.move(-1, false)}>‹</button>
          <button aria-label="Next" @click=${() => this.move(1, false)}>›</button>
          <strong>${item.name}</strong>
          <button @click=${() => this.open(item)}>Open</button>
          <button
            aria-pressed=${this.full}
            @click=${() => this.fullScreen(!this.full)}
          >
            Full screen
          </button>
          <button aria-label="Close" @click=${() => (this.quick = false)}>×</button>
        </header>
        <burrow-preview .host=${this.host} .item=${item} large .details=${false}></burrow-preview>
      </div>
    </div>`;
  }

  private fullScreen(on: boolean): void {
    this.full = on;
    this.host.setFullScreen(on);
  }

  /** Dialogs and menus drawn over everything. */
  protected overlays(): unknown {
    return nothing;
  }

  /** Drawn above the status bar. */
  protected footer(): unknown {
    return nothing;
  }

  protected sidebar(): unknown {
    return this.places();
  }

  override render() {
    if (this.failed && !this.session) return html`<p class="empty">${this.failed}</p>`;
    if (this.roots?.length === 0 && this.general) {
      return html`<div class="empty">
        <p>No folder is open.</p>
        <button @click=${() => this.addFolder()}>Open folder…</button>
        ${this.failed ? html`<p role="status">${this.failed}</p>` : nothing}
      </div>`;
    }
    if (this.roots?.length === 0) {
      return html`<div class="empty">
        <p>No folder is open.</p>
        <p>Open a folder as a project in Croft, then Burrow shows it here.</p>
        <button @click=${() => this.start()}>Look again</button>
      </div>`;
    }
    if (!this.session) return html`<p class="empty">Loading…</p>`;
    const chosen = this.selected().length;
    const capped = this.deep() && this.trees.get(this.tab?.uri ?? "")?.capped;
    return html`${this.tabBar()}${this.toolBar()}
      <div class="main">
        ${this.side()}
        <div
          class="content"
          @contextmenu=${(e: MouseEvent) => {
            const path = e.composedPath() as HTMLElement[];
            if (!path.some((t) => t.matches?.("[data-uri]"))) this.background(e);
          }}
          @click=${(e: Event) => {
            const path = e.composedPath() as HTMLElement[];
            if (!path.some((t) => t.matches?.("[data-uri], button, video, audio, article, pre"))) {
              this.selection = NOTHING;
            }
          }}
        >
          ${this.panes()}
        </div>
        ${this.previewPanel()}
      </div>
      ${this.footer()}
      <div class="status" role="status">
        ${this.failed || `${this.items().length} ${this.items().length === 1 ? "item" : "items"}${chosen ? `, ${chosen} selected` : ""}${capped ? ", only the first 10,000 files are shown" : ""}`}
      </div>
      ${this.quickLook()}${this.overlays()}`;
  }

  /** The grid counts its tiles by its own width, not the window's. */
  protected override updated(_changed: Map<PropertyKey, unknown>): void {
    // Quick Look closed by any way gives the screen back.
    if (this.full && !this.quick) this.fullScreen(false);
    const grid = this.renderRoot.querySelector("lit-virtualizer.grid");
    if (grid === this.#measured) return;
    this.#resize.disconnect();
    this.#measured = grid;
    if (grid) this.#resize.observe(grid);
  }
}

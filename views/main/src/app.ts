// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Burrow's one view: tabs, path bar, places, the four layouts, the preview panel, Quick Look. */
import "@lit-labs/virtualizer";
import { clampColumn, columnsTemplate, fitted } from "./columns.js";
import { followDisks, isBundle, lookAgain, openImage, tabsOffDisk } from "./disks.js";
import { Home, isGeneral, openPlace, projectOf } from "./folders.js";
import "./preview.js";
import "./tabs.js";
import { applyTheme } from "./theme.js";
import "./thumb.js";

import { type CSSResultGroup, html, LitElement, nothing } from "lit";
import { repeat } from "lit/directives/repeat.js";
import { styleMap } from "lit/directives/style-map.js";
import { folderTreeStyles, folderTreeView } from "./folder-tree.js";
import { Host, message } from "./host.js";
import { type Glyph, symbol } from "./icons.js";
import { keyLabel, osOf } from "./menu.js";
import {
  clampPanel,
  clampSidebar,
  closeTab,
  crumbs,
  formatSize,
  freshSession,
  go,
  goBack,
  goForward,
  type Item,
  kindLabel,
  moveTab,
  NOTHING,
  nameOf,
  newTab,
  parentOf,
  restore,
  rootOf,
  type Screen,
  type Selection,
  type Session,
  type SortKey,
  select,
  shortDate,
  sortItems,
  stepped,
  type Tab,
  VIEWS,
  type ViewKind,
  viewAmong,
  viewOf,
  viewsFor,
} from "./model.js";
import { currentPlace, otherRoots, type Place, type Places, pathBase } from "./places-model.js";
import {
  above,
  folderTree,
  type GridRow,
  gridRows,
  rowStep,
  type Section,
  sectionsOf,
} from "./sections.js";
import { styles } from "./styles.js";
import { tabAt } from "./tabs-model.js";
import { icon } from "./thumb.js";

export const OS = osOf(navigator.platform);

interface Root {
  uri: string;
  name: string;
  /** Where it is, as a `file://` address. */
  file: string;
}

interface Listing {
  items?: Item[];
  error?: string;
  /** The folder is marked as a media folder. */
  media?: boolean;
}

interface Tree {
  items?: Item[];
  capped?: boolean;
  error?: string;
}

const TILE = 120;
const COLUMNS: [SortKey, string][] = [
  ["name", "Name"],
  ["size", "Size"],
  ["kind", "Kind"],
  ["modified", "Modified"],
];

export class BurrowApp extends LitElement {
  static override styles: CSSResultGroup = [styles, folderTreeStyles];
  static override properties = {
    roots: { state: true },
    general: { state: true },
    sidebarPlaces: { state: true },
    session: { state: true },
    listings: { state: true },
    trees: { state: true },
    selection: { state: true },
    quick: { state: true },
    perRow: { state: true },
    atFolder: { state: true },
    openFolders: { state: true },
    failed: { state: true },
  };

  declare protected roots: Root[] | undefined;
  /** A general field: Burrow opens and closes folders itself. */
  declare protected general: boolean;
  declare protected sidebarPlaces: Places | undefined;
  declare protected session: Session | undefined;
  declare private listings: Map<string, Listing>;
  /** The pictures and videos under each media folder on show. */
  declare private trees: Map<string, Tree>;
  #sectioned: { of: Item[]; sections: Section[]; items: Item[] } | undefined;
  declare private selection: Selection;
  declare private quick: boolean;
  declare protected perRow: number;
  /** The folder chosen in a media folder's tree, and those showing their subfolders. */
  declare private atFolder: string | undefined;
  declare private openFolders: Set<string>;
  declare private failed: string;

  readonly host = new Host();
  #watches = new Map<string, () => void>();
  #saving: ReturnType<typeof setTimeout> | undefined;
  #typed = "";
  #typedAt = 0;
  /** Looks for disks that came or went. */
  #looking: ReturnType<typeof setInterval> | undefined;
  /** Whether the computer tells of disks. */
  #watched = false;
  #following = false;
  /** When the places were last asked for. */
  #looked = 0;
  /** Counts disk images opened, so a newer one ends the wait for an older. */
  #opening = 0;
  /** A favourite being dragged, and whether it has moved far enough to be a drag. */
  #drag: { file: string; y: number; moved: boolean } | undefined;
  #observed: Element | undefined;
  #resize = new ResizeObserver(([entry]) => {
    if (entry) this.perRow = Math.max(1, Math.floor((entry.contentRect.width - 16) / TILE));
  });
  #keys = (event: KeyboardEvent) => this.onKey(event);
  #home = new Home(
    (method, params) => this.host.request(method, params),
    (method, params) => this.host.call(method, params),
  );

  constructor() {
    super();
    this.listings = new Map();
    this.trees = new Map();
    this.selection = NOTHING;
    this.quick = false;
    this.perRow = 6;
    this.openFolders = new Set();
    this.failed = "";
    this.general = false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("keydown", this.#keys);
    this.#looking = setInterval(() => {
      if (!this.general) return;
      if (lookAgain(this.#watched, Date.now() - this.#looked)) void this.loadPlaces();
    }, 5000);
    this.host.onCommand((id) => this.command(id));
    this.host.onTheme((tokens) => applyTheme(tokens, document.documentElement));
    void this.start();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this.#keys);
    this.#resize.disconnect();
    clearInterval(this.#looking);
    for (const stop of this.#watches.values()) stop();
  }

  protected async start(): Promise<void> {
    try {
      await this.host.client.ready;
      this.general = await isGeneral((method, params) => this.host.request(method, params));
      if (this.general) this.followDisks();
      let roots = await this.loadRoots();
      await this.host.active.opening(async () => {
        if (await this.#home.first(this.general, roots.length)) roots = await this.loadRoots();
      });
      const first = roots[0];
      if (!first) {
        // Nothing is open to show or watch; the sidebar is still there.
        this.session = undefined;
        this.show();
        return;
      }
      const uris = roots.map((r) => r.uri);
      const kept = await this.host.call<{ session: unknown }>("burrow.session.get");
      this.session = restore(kept.session, uris) ?? freshSession(first.uri);
      this.show();
    } catch (error) {
      this.failed = message(error);
    }
  }

  /** Shows a disk as it comes or goes. */
  private followDisks(): void {
    if (this.#following) return;
    this.#following = true;
    void followDisks((method, params) => this.host.call(method, params), {
      alive: () => this.isConnected,
      watched: (yes) => (this.#watched = yes),
      changed: () => void this.loadPlaces(),
      pause: () => new Promise((done) => setTimeout(done, 5000)),
    });
  }

  /** The opened folders, and in a general field the places around them. */
  protected async loadRoots(): Promise<Root[]> {
    let { roots } = await this.host.call<{ roots: Root[] }>("burrow.roots");
    if (this.general) {
      await this.loadPlaces();
      // A disk's root has no name of its own; its place has.
      const all = Object.values(this.sidebarPlaces ?? {}).flat() as Place[];
      roots = roots.map((r) => ({ ...r, name: all.find((p) => p.uri === r.uri)?.name ?? r.name }));
      this.host.active.roots = roots;
    }
    this.roots = roots;
    return roots;
  }

  protected async loadPlaces(method = "burrow.places", params?: unknown): Promise<void> {
    this.#looked = Date.now();
    try {
      const got = await this.host.call<Places>(method, params);
      // Unchanged places are left alone, so a drag or a menu isn't redrawn under the pointer.
      if (JSON.stringify(got) !== JSON.stringify(this.sidebarPlaces)) this.sidebarPlaces = got;
    } catch (error) {
      this.failed = message(error);
    }
  }

  /** Shows a place, asking Croft for it the first time. */
  protected async visit(place: Place, inNewTab = false): Promise<void> {
    try {
      let uri = place.uri;
      if (!uri) {
        const request = <T>(method: string, params?: unknown) =>
          this.host.request<T>(method, params);
        const opened = await this.host.active.opening(async () => {
          if (!(await openPlace(request, place.file))) return undefined;
          return this.loadRoots();
        });
        if (!opened) {
          this.failed = `Burrow wasn't allowed to open ${place.name}.`;
          return;
        }
        const all = Object.values(this.sidebarPlaces ?? {}).flat() as Place[];
        uri = all.find((p) => p.file === place.file)?.uri;
        if (!uri || !opened.length) return;
        if (!this.session) {
          this.session = freshSession(uri);
          this.failed = "";
          this.show();
          return;
        }
      }
      if (inNewTab) this.addTab(uri);
      else this.navigate(uri);
    } catch (error) {
      this.failed = `${place.name}: ${message(error)}`;
    }
  }

  private async allowHome(): Promise<void> {
    this.failed = "";
    if (await this.#home.again()) await this.start();
  }

  get tab(): Tab | undefined {
    return this.session?.tabs[this.session.active];
  }

  /** The folders on screen: the tab's, and in columns every folder above it too. */
  private folders(): string[] {
    const tab = this.tab;
    if (!tab) return [];
    if (this.view() !== "columns") return [tab.uri];
    const root = this.rootFor(tab.uri);
    return root ? crumbs(tab.uri, root.uri, root.name).map((c) => c.uri) : [tab.uri];
  }

  /** Whether the tab is in a media folder. */
  private inMedia(): boolean {
    return this.listings.get(this.tab?.uri ?? "")?.media === true;
  }

  /** What is on screen. */
  protected screen(): Screen {
    return this.inMedia() ? "media" : "folder";
  }

  protected view(): ViewKind {
    const chosen = this.tab ? viewOf(this.tab, this.inMedia()) : "list";
    return viewAmong(chosen, viewsFor(this.screen()));
  }

  protected setView(view: ViewKind): void {
    const tab = this.tab;
    if (!viewsFor(this.screen()).includes(view)) return;
    if (tab) this.change(this.inMedia() ? { ...tab, mediaView: view } : { ...tab, view });
  }

  /** Grid and gallery of a media folder show what is under it too. */
  private showsMedia(): boolean {
    const view = this.view();
    return this.inMedia() && (view === "grid" || view === "gallery");
  }

  /** Goes to a folder of the media folder on show: its heading, or its first picture. */
  private jump(uri: string | undefined): void {
    this.atFolder = uri;
    const under = (at: string) => !uri || at === uri || at.startsWith(`${uri}/`);
    const first = this.sectioned().sections.find((s) => under(s.uri))?.items[0];
    if (!first) return;
    this.choose(first.uri);
    void this.updateComplete.then(() => {
      const list = this.renderRoot.querySelector("lit-virtualizer");
      const rows = this.grouped();
      const at = rows
        ? rows.findIndex((r) => "head" in r && under(r.head.uri))
        : this.items().findIndex((i) => i.uri === first.uri);
      list?.element(at)?.scrollIntoView({ block: "start", inline: "start" });
    });
  }

  private toggleFolder(uri: string): void {
    const open = new Set(this.openFolders);
    if (!open.delete(uri)) open.add(uri);
    this.openFolders = open;
  }

  /** The menu of a folder in the media tree; later features fill it. */
  protected folderMenu(_uri: string, _x: number, _y: number): void {}

  /** Chooses the folder above one that is going. */
  protected leaveFolder(uri: string): void {
    this.atFolder = above(uri, this.tab?.uri ?? "");
    this.selection = NOTHING;
  }

  /** A media folder's pictures beside the tree of the folders they are in. */
  private mediaBody(uri: string, shown: unknown): unknown {
    const { sections, items } = this.sectioned();
    return html`<div class="media">
      ${folderTreeView({
        name: nameOf(uri),
        total: items.length,
        nodes: folderTree(sections, uri),
        open: this.openFolders,
        at: this.atFolder,
        toggle: (folder) => this.toggleFolder(folder),
        choose: (folder) => this.jump(folder),
        menu: (folder, x, y) => this.folderMenu(folder, x, y),
      })}
      <div class="shown">${shown}</div>
    </div>`;
  }

  private sectioned(): { sections: Section[]; items: Item[] } {
    const uri = this.tab?.uri ?? "";
    const items = this.trees.get(uri)?.items;
    if (!items || !this.session) return { sections: [], items: [] };
    const sorted = sortItems(items, this.session.sort);
    const sections = sectionsOf(sorted, uri);
    return { sections, items: sections.flatMap((s) => s.items) };
  }

  /** The grid's rows when it has sections. */
  protected grouped(): GridRow[] | undefined {
    if (this.view() !== "grid" || !this.showsMedia()) return undefined;
    return gridRows(this.sectioned().sections, this.perRow);
  }

  private rootFor(uri: string): Root | undefined {
    const found = rootOf(
      uri,
      (this.roots ?? []).map((r) => r.uri),
    );
    return this.roots?.find((r) => r.uri === found);
  }

  /** Lists and watches what is on screen, and drops what is not. */
  protected show(): void {
    // A media folder is watched all the way down.
    const wanted = new Map(
      this.folders().map((uri) => {
        const deep = this.listings.get(uri)?.media === true;
        return [`${deep} ${uri}`, { uri, deep }];
      }),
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
    let listing: Listing;
    try {
      listing = await this.host.call<{ items: Item[]; media?: boolean }>("burrow.list", {
        uri,
        hidden: this.session?.hidden ?? false,
      });
    } catch (error) {
      listing = { error: message(error) };
      this.unlisted(uri, error);
    }
    this.listings = new Map(this.listings).set(uri, listing);
    if (listing.media) {
      this.show();
      await this.listMedia(uri);
    }
  }

  private async listMedia(uri: string): Promise<void> {
    let tree: Tree;
    try {
      tree = await this.host.call<{ items: Item[]; capped: boolean }>("burrow.media", {
        uri,
        hidden: this.showsHidden(),
      });
    } catch (error) {
      tree = { error: message(error) };
    }
    this.trees = new Map(this.trees).set(uri, tree);
  }

  /** A folder that couldn't be listed; later features may offer a way in. */
  protected unlisted(_uri: string, _error: unknown): void {}

  refresh(): void {
    for (const uri of this.folders()) void this.list(uri);
  }

  /** Keeps a change to the session, and saves it shortly after. */
  protected keep(session: Session): void {
    this.session = session;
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
      this.atFolder = undefined;
      this.openFolders = new Set();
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
    this.selection = NOTHING;
    this.keep({ ...this.session, active: index });
  }

  protected addTab(uri = this.tab?.uri): void {
    if (!this.session || !uri) return;
    this.selection = NOTHING;
    const tabs = [...this.session.tabs, newTab(uri, this.tab?.view)];
    this.keep({ ...this.session, tabs, active: tabs.length - 1 });
  }

  private removeTab(index: number): void {
    if (!this.session) return;
    this.selection = NOTHING;
    this.keep(closeTab(this.session, index));
  }

  items(uri = this.tab?.uri): Item[] {
    if (uri === this.tab?.uri && this.showsMedia()) return this.sectioned().items;
    const listing = uri ? this.listings.get(uri) : undefined;
    return listing?.items && this.session ? sortItems(listing.items, this.session.sort) : [];
  }

  /** The item keys act on. */
  focused(): Item | undefined {
    return this.items().find((i) => i.uri === this.selection.focus);
  }

  selected(): Item[] {
    return this.items().filter((i) => this.selection.uris.has(i.uri));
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
    } else if (isBundle(item.name)) {
      void this.openDisk(item);
    } else {
      this.navigate(item.uri);
    }
  }

  /** A sparse bundle is opened as the disk it holds, as Finder does. */
  private async openDisk(item: Item): Promise<void> {
    const opening = ++this.#opening;
    const from = this.tab?.uri;
    const still = () => this.isConnected && opening === this.#opening && this.tab?.uri === from;
    try {
      const got = await openImage((method, params) => this.host.call(method, params), {
        uri: item.uri,
        still,
        pause: () => new Promise((done) => setTimeout(done, 1000)),
      });
      if (!still()) return;
      if (!got.image) return this.navigate(item.uri);
      if (!got.file) return;
      const name = decodeURIComponent(got.file.split("/").filter(Boolean).at(-1) ?? item.name);
      if (!this.general) {
        this.failed = `${name} is open as a disk. A project field shows only its own folders.`;
        return;
      }
      await this.loadPlaces();
      await this.visit({ name, file: got.file });
    } catch (error) {
      this.failed = `${item.name}: ${message(error)}`;
    }
  }

  /** Lets go of a disk, then has the computer eject it. */
  protected async ejectDisk(place: Place): Promise<void> {
    this.#opening += 1;
    this.failed = "";
    try {
      const disk = place.uri;
      if (disk && this.session) {
        const elsewhere = () => (this.roots ?? []).find((root) => !root.uri.startsWith(disk));
        if (!elsewhere()) {
          await this.#home.again();
          await this.loadRoots();
        }
        const to = elsewhere()?.uri;
        if (to) this.keep(tabsOffDisk(this.session, disk, to));
        // Croft lets go of the folder Burrow opened on the disk; a folder that holds more stays.
        if (this.general && this.roots?.some((root) => root.uri === disk)) {
          await this.host.request("projects.close", { projectId: projectOf(disk) }).catch(() => {});
        }
      }
      await this.host.call("burrow.eject", { file: place.file });
    } catch (error) {
      this.failed = `${place.name}: ${message(error)}`;
    }
    await this.loadRoots();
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
      const list = this.renderRoot.querySelector("lit-virtualizer");
      const at = order.indexOf(next);
      let row = this.view() === "grid" ? Math.floor(at / this.perRow) : at;
      if (rows) row = rows.findIndex((r) => r.includes(next));
      list?.element(row)?.scrollIntoView({ block: "nearest" });
      this.renderRoot
        .querySelector(`[data-uri="${CSS.escape(next)}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  /** Keys the file list and the window answer. Returns whether it did. */
  protected onKey(event: KeyboardEvent): boolean {
    const target = event.composedPath()[0] as HTMLElement | undefined;
    if (target?.matches?.("input, textarea, select, video, audio")) return false;
    if (event.key === "Escape") {
      if (this.quick) this.quick = false;
      else this.selection = NOTHING;
      return true;
    }
    const tab = this.tab;
    const session = this.session;
    if (!tab || !session) return false;
    const mod = event.metaKey || event.ctrlKey;
    const grid = this.view() === "grid";
    const flat = this.view() === "gallery";
    const done = (..._did: unknown[]) => {
      event.preventDefault();
      return true;
    };
    if (mod) {
      const view = VIEWS[Number(event.key) - 1];
      if (view) return done(this.setView(view));
      switch (event.key.toLowerCase()) {
        case "t":
          return done(this.addTab());
        case "w":
          return done(this.removeTab(session.active));
        case "i":
          return done(this.keep({ ...session, panel: !session.panel }));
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
        if (this.view() === "columns") {
          if (item && item.kind !== "file") this.navigate(item.uri);
        } else if (grid || flat || this.quick) this.move(1, event.shiftKey);
        return done();
      case "ArrowLeft":
        if (this.view() === "columns") this.up();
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

  /** The folders from a root or cloud folder down to `uri`, as the path bar names them. */
  private pathOf(uri: string): { name: string; uri: string }[] {
    const root = this.rootFor(uri);
    if (!root) return [];
    const base = pathBase(this.sidebarPlaces, root, uri);
    return crumbs(uri, base.uri, base.name);
  }

  protected tabBar() {
    const session = this.session;
    if (!session) return nothing;
    const tabs = session.tabs.map((tab) => {
      const path = this.pathOf(tab.uri).map((c) => c.name);
      return { title: path.at(-1) ?? nameOf(tab.uri), where: path.join("/") };
    });
    return html`<burrow-tabs
      .tabs=${tabs}
      .active=${session.active}
      @tab-activate=${(e: CustomEvent<{ index: number }>) => this.activate(e.detail.index)}
      @tab-close=${(e: CustomEvent<{ index: number }>) => this.removeTab(e.detail.index)}
      @tab-move=${(e: CustomEvent<{ from: number; to: number }>) =>
        this.keep(moveTab(session, e.detail.from, e.detail.to))}
      @tab-new=${() => this.addTab()}
    ></burrow-tabs>`;
  }

  protected toggleHidden(): void {
    const session = this.session;
    if (!session) return;
    this.keep({ ...session, hidden: !session.hidden });
    this.refresh();
  }

  /** An entry of the Burrow menu, which Croft sends by its command. */
  protected command(id: string): void {
    if (id === "srctool.burrow.hidden.toggle") this.toggleHidden();
    const session = this.session;
    if (id === "srctool.burrow.panel.toggle" && session) {
      this.keep({ ...session, panel: !session.panel });
    }
  }

  protected toolBar() {
    const tab = this.tab;
    const session = this.session;
    if (!tab || !session) return nothing;
    const root = this.rootFor(tab.uri);
    return html`<div class="bar tools" role="toolbar">
      <button class="tool" aria-label="Back" title="Back (${keyLabel("⌘[", OS)})" ?disabled=${!tab.back.length} @click=${() => this.change(goBack(tab))}>${symbol("arrowBack")}</button>
      <button class="tool" aria-label="Forward" title="Forward (${keyLabel("⌘]", OS)})" ?disabled=${!tab.forward.length} @click=${() => this.change(goForward(tab))}>${symbol("arrowForward")}</button>
      <span class="crumbs">
        ${
          root
            ? this.pathOf(tab.uri).map(
                (c, i) =>
                  html`${i ? html`<span aria-hidden="true">&gt;</span>` : nothing}<button
                      @click=${() => this.navigate(c.uri)}
                    >${c.name}</button>`,
              )
            : nothing
        }
      </span>
      ${this.tools()}
      ${viewsFor(this.screen()).map(
        (view) => html`<button
          class="tool"
          aria-label="${view} view"
          title="${view[0]?.toUpperCase()}${view.slice(1)} view (${keyLabel(`⌘${VIEWS.indexOf(view) + 1}`, OS)})"
          aria-pressed=${this.view() === view}
          @click=${() => this.setView(view)}
        >
          ${symbol(view)}
        </button>`,
      )}
      <button
        class="tool"
        aria-label="Preview panel"
        title="Preview panel (${keyLabel("⌘I", OS)})"
        aria-pressed=${session.panel}
        @click=${() => this.keep({ ...session, panel: !session.panel })}
      >
        ${symbol("preview")}
      </button>
    </div>`;
  }

  /** Buttons added between the path bar and the view switch. */
  protected tools(): unknown {
    return nothing;
  }

  /** Whether what is on screen is in a place the sidebar can mark. */
  protected placed(): boolean {
    return true;
  }

  protected places() {
    if (!this.general) {
      return html`<h2>Places</h2>
        ${this.roots?.map(
          (root) => html`<button
            title=${root.name}
            class=${
              this.placed() && this.tab && this.rootFor(this.tab.uri)?.uri === root.uri
                ? "selected"
                : ""
            }
            @click=${() => this.navigate(root.uri)}
            @auxclick=${() => this.addTab(root.uri)}
          >
            ${symbol("folder")} ${root.name}
          </button>`,
        )}`;
    }
    const places = this.sidebarPlaces;
    if (!places) return nothing;
    const current = this.placed() && this.tab ? currentPlace(places, this.tab.uri) : undefined;
    const others: Place[] = otherRoots(places, this.roots ?? []).map((r) => ({
      name: r.name,
      file: "",
      uri: r.uri,
    }));
    const section = (title: string, glyph: Glyph, list: Place[], mine = false) =>
      list.length
        ? html`<h2>${title}</h2>
            ${list.map((place) => this.placeButton(place, glyph, current, mine && !!place.file))}`
        : nothing;
    const disk = (place: Place) =>
      place.eject
        ? html`<div class="disk">
            ${this.placeButton(place, "disk", current, false)}
            <button
              class="eject"
              title="Eject ${place.name}"
              aria-label="Eject ${place.name}"
              @click=${() => void this.ejectDisk(place)}
            >
              ${symbol("eject")}
            </button>
          </div>`
        : this.placeButton(place, "disk", current, false);
    return html`${section("Favourites", "folder", [...places.favourites, ...others], true)}
    ${section("Cloud", "cloud", places.cloud)}
    ${places.disks.length ? html`<h2>Disks</h2>${places.disks.map(disk)}` : nothing}`;
  }

  private placeButton(place: Place, glyph: Glyph, current: string | undefined, mine: boolean) {
    return html`<button
      title=${place.name}
      data-favourite=${mine ? place.file : nothing}
      class=${place.file && place.file === current ? "selected" : ""}
      @click=${() => {
        if (!this.#drag?.moved) void this.visit(place);
      }}
      @auxclick=${(e: MouseEvent) => {
        if (e.button === 1) void this.visit(place, true);
      }}
      @contextmenu=${(e: MouseEvent) => {
        e.preventDefault();
        if (mine || place.eject) this.placeMenu(place, e.clientX, e.clientY);
      }}
      @pointerdown=${(e: PointerEvent) => {
        // A drag that ended elsewhere must not swallow this click.
        this.#drag = undefined;
        if (mine && e.button === 0) this.dragPlace(place.file, e);
      }}
    >
      ${symbol(place.home ? "home" : glyph)} ${place.name}
    </button>`;
  }

  /** Drags a favourite to another one's place. */
  private dragPlace(file: string, down: PointerEvent): void {
    const drag = { file, y: down.clientY, moved: false };
    this.#drag = drag;
    const move = (e: PointerEvent) => {
      if (Math.abs(e.clientY - drag.y) > 5) drag.moved = true;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener(
      "pointerup",
      (e) => {
        window.removeEventListener("pointermove", move);
        if (!drag.moved) return;
        const boxes = [...this.renderRoot.querySelectorAll<HTMLElement>("[data-favourite]")].map(
          (button) => {
            const box = button.getBoundingClientRect();
            return { left: box.top, right: box.bottom };
          },
        );
        const to = tabAt(boxes, e.clientY);
        if (to >= 0) void this.loadPlaces("burrow.places.move", { file, to });
      },
      { once: true },
    );
  }

  /** The menu of a favourite; later features fill it. */
  protected placeMenu(_place: Place, _x: number, _y: number): void {}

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
    const chosen = this.selection.uris.has(item.uri);
    return html`<div
      class="row ${chosen ? "selected" : extra}"
      role="option"
      aria-selected=${chosen}
      data-uri=${item.uri}
      @click=${on.click}
      @dblclick=${on.open}
      @contextmenu=${on.menu}
    >
      <span title=${item.name}>${icon(item)} ${item.name}${item.link ? " ↗" : ""} ${this.marks(item)}</span>
      <span>${item.kind === "folder" ? "--" : formatSize(item.size)}</span>
      <span>${kindLabel(item)}</span>
      <span>${shortDate(item.modified)}</span>
    </div>`;
  }

  /** A row of the deepest column: the name alone, with every gesture a list row has. */
  private entry(item: Item) {
    const on = this.on(item);
    const chosen = this.selection.uris.has(item.uri);
    return html`<div
      class="row ${chosen ? "selected" : ""}"
      role="option"
      aria-selected=${chosen}
      data-uri=${item.uri}
      @click=${on.click}
      @dblclick=${on.open}
      @contextmenu=${on.menu}
    >
      <span>${icon(item)}</span><span>${item.name} ${this.marks(item)}</span>
    </div>`;
  }

  /** Extra marks after a name. */
  protected marks(_item: Item): unknown {
    return nothing;
  }

  protected tile(item: Item) {
    const on = this.on(item);
    const chosen = this.selection.uris.has(item.uri);
    return html`<div
      class="tile ${chosen ? "selected" : ""}"
      role="option"
      aria-selected=${chosen}
      aria-label=${item.name}
      title=${item.name}
      data-uri=${item.uri}
      @click=${on.click}
      @dblclick=${on.open}
      @contextmenu=${on.menu}
    >
      <burrow-thumb .host=${this.host} .item=${item}></burrow-thumb>
      <span>${item.name}</span>
      ${this.marks(item)}
    </div>`;
  }

  private setColumn(key: SortKey, width: number | undefined): void {
    const session = this.session;
    if (!session) return;
    // The name stops stretching, so the dragged line follows the pointer.
    const first = this.renderRoot.querySelector<HTMLElement>(".head .cell");
    const columns = {
      ...(first && { name: clampColumn("name", first.offsetWidth) }),
      ...session.columns,
      [key]: width && clampColumn(key, width),
    };
    this.keep({ ...session, columns });
  }

  /** Fits a column to the longest text in it, shown or scrolled away. */
  private fitColumn(key: SortKey, items: Item[], cell: HTMLElement): void {
    const pen = document.createElement("canvas").getContext("2d");
    if (!pen) return;
    pen.font = getComputedStyle(cell).font;
    const text: Record<SortKey, (item: Item) => string> = {
      name: (item) => `${item.name}${item.link ? " ↗" : ""}`,
      size: (item) => (item.kind === "folder" ? "--" : formatSize(item.size)),
      kind: (item) => kindLabel(item),
      modified: (item) => shortDate(item.modified),
    };
    // The name has its icon and its tag dots beside it.
    const extra = key === "name" ? 40 : 8;
    const width = fitted(key, items.map(text[key]), (t) => pen.measureText(t).width, extra);
    this.setColumn(key, width);
  }

  private columnHandle(key: SortKey, name: string, items: Item[]) {
    const cellOf = (e: Event) => (e.currentTarget as HTMLElement).parentElement as HTMLElement;
    return html`<span
      class="grip"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the ${name} column"
      tabindex="0"
      @click=${(e: Event) => e.stopPropagation()}
      @dblclick=${(e: Event) => this.fitColumn(key, items, cellOf(e))}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        this.setColumn(key, cellOf(e).offsetWidth + (e.key === "ArrowRight" ? 20 : -20));
      }}
      @pointerdown=${(down: PointerEvent) => {
        down.preventDefault();
        const grip = down.currentTarget as HTMLElement;
        const width = cellOf(down).offsetWidth;
        grip.setPointerCapture(down.pointerId);
        const move = (e: PointerEvent) => this.setColumn(key, width + e.clientX - down.clientX);
        const stop = () => grip.removeEventListener("pointermove", move);
        grip.addEventListener("pointermove", move);
        grip.addEventListener("lostpointercapture", stop, { once: true });
      }}
    ></span>`;
  }

  protected listView(items: Item[]) {
    const sort = this.session?.sort;
    const template = columnsTemplate(this.session?.columns ?? {});
    return html`<div class="row head" style=${styleMap({ "--columns": template })}>
        ${COLUMNS.map(
          ([key, name]) => html`<span class="cell"><button
            @click=${() => {
              if (!this.session) return;
              const down = sort?.key === key && !sort.down;
              this.keep({ ...this.session, sort: { key, down } });
            }}
          >
            ${name} ${sort?.key === key ? (sort.down ? "▾" : "▴") : ""}
          </button>${this.columnHandle(key, name, items)}</span>`,
        )}
      </div>
      <lit-virtualizer
        scroller
        role="listbox"
        aria-multiselectable="true"
        style=${styleMap({ "--columns": template })}
        .items=${items}
        .renderItem=${(item: Item) => this.row(item)}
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
    return html`<lit-virtualizer
      scroller
      role="listbox"
      aria-multiselectable="true"
      .items=${rows}
      .renderItem=${(row: GridRow) =>
        "tiles" in row
          ? html`<div class="tiles">
              ${repeat(
                row.tiles,
                (i) => i.uri,
                (i) => this.tile(i),
              )}
            </div>`
          : html`<h3 class="section">${row.head.name} <span>${row.head.items.length}</span></h3>`}
    ></lit-virtualizer>`;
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
      <burrow-preview .host=${this.host} .item=${shown} .details=${false}></burrow-preview>
      <lit-virtualizer
        class="strip"
        scroller
        layout-direction="horizontal"
        role="listbox"
        .layout=${{ direction: "horizontal" }}
        .items=${items}
        .renderItem=${(i: Item) => this.tile(i)}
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
    const view = this.view();
    if (view === "columns") return this.columnsView();
    const media = this.showsMedia();
    if (media) {
      const tree = this.trees.get(tab.uri);
      if (!tree) return html`<p class="empty">Loading…</p>`;
      if (tree.error) return html`<p class="empty">${tree.error}</p>`;
    }
    const items = this.items();
    if (!items.length) {
      return html`<p class="empty">
        ${media ? "No pictures or videos in this folder" : "This folder is empty"}
      </p>`;
    }
    if (media) {
      const shown = view === "gallery" ? this.galleryView(items) : this.gridView(items);
      return this.mediaBody(tab.uri, shown);
    }
    if (view === "grid") return this.gridView(items);
    if (view === "gallery") return this.galleryView(items);
    return this.listView(items);
  }

  /** A bar that is dragged, or moved by arrows, to resize what is beside it. */
  private handle(label: string, width: number, grows: 1 | -1, size: (width: number) => void) {
    return html`<div
      class="split"
      role="separator"
      aria-orientation="vertical"
      aria-label=${label}
      aria-valuenow=${width}
      tabindex="0"
      @keydown=${(e: KeyboardEvent) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.stopPropagation();
        size(width + (e.key === "ArrowRight" ? 20 : -20) * grows);
      }}
      @pointerdown=${(down: PointerEvent) => {
        down.preventDefault();
        const bar = down.currentTarget as HTMLElement;
        bar.setPointerCapture(down.pointerId);
        const move = (e: PointerEvent) => size(width + (e.clientX - down.clientX) * grows);
        const stop = () => bar.removeEventListener("pointermove", move);
        bar.addEventListener("pointermove", move);
        bar.addEventListener("lostpointercapture", stop, { once: true });
      }}
    ></div>`;
  }

  private sidebarHandle() {
    const session = this.session;
    if (!session) return nothing;
    return this.handle("Resize the sidebar", session.sidebarWidth, 1, (width) =>
      this.keep({ ...session, sidebarWidth: clampSidebar(width) }),
    );
  }

  private split() {
    const session = this.session;
    if (!session?.panel) return nothing;
    return html`${this.handle("Resize the preview panel", session.panelWidth, -1, (width) =>
      this.keep({ ...session, panelWidth: clampPanel(width) }),
    )}
      <aside style="width:${session.panelWidth}px" aria-label="Preview">
        <burrow-preview
          .host=${this.host}
          .item=${this.focused()}
          .folder=${this.folderSummary()}
        ></burrow-preview>
      </aside>`;
  }

  /** The place a tab is in, as the sidebar or the path bar names it. */
  protected placeName(): string {
    const tab = this.tab;
    if (!tab || !this.general) return "";
    const places = this.sidebarPlaces;
    const current = places ? currentPlace(places, tab.uri) : undefined;
    const all = places ? [...places.favourites, ...places.cloud, ...places.disks] : [];
    return all.find((p) => p.file === current)?.name ?? this.rootFor(tab.uri)?.name ?? "";
  }

  /** What the preview panel shows with nothing picked. */
  protected folderSummary(): { name: string; count: number } | undefined {
    const tab = this.tab;
    if (!tab || !this.listings.get(tab.uri)?.items) return undefined;
    const root = this.rootFor(tab.uri);
    const name =
      root?.uri.replace(/\/$/, "") === tab.uri.replace(/\/$/, "") ? root.name : nameOf(tab.uri);
    return { name, count: this.items().length };
  }

  private quickLook() {
    const item = this.focused();
    if (!this.quick || !item) return nothing;
    return html`<div class="overlay" @click=${(e: Event) => {
      if (e.target === e.currentTarget) this.quick = false;
    }}>
      <div class="sheet quick" role="dialog" aria-label="Quick Look">
        <header>
          <button aria-label="Previous" title="Previous" @click=${() => this.move(-1, false)}>‹</button>
          <button aria-label="Next" title="Next" @click=${() => this.move(1, false)}>›</button>
          <strong>${item.name}</strong>
          <button @click=${() => this.open(item)}>Open</button>
          <button aria-label="Close" title="Close" @click=${() => (this.quick = false)}>×</button>
        </header>
        <burrow-preview .host=${this.host} .item=${item} large .details=${false}></burrow-preview>
      </div>
    </div>`;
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

  protected capped(): boolean {
    return this.showsMedia() && this.trees.get(this.tab?.uri ?? "")?.capped === true;
  }

  override render() {
    // A general field keeps its sidebar, so another place can be picked.
    if (this.failed && !this.session && !(this.general && this.roots))
      return html`<p class="empty">${this.failed}</p>`;
    if (this.roots?.length === 0 && this.general) {
      return html`<div class="main">
          <nav aria-label="Places">${this.places()}</nav>
          <div class="content">
            <div class="empty">
              <p>Burrow can't see your files yet. Pick a place, or allow your home folder.</p>
              <button @click=${() => this.allowHome()}>Allow access</button>
              ${this.failed ? html`<p role="status">${this.failed}</p>` : nothing}
            </div>
          </div>
        </div>
        ${this.overlays()}`;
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
    return html`${this.tabBar()}${this.toolBar()}
      <div class="main">
        <nav aria-label="Places" style="width:${this.session.sidebarWidth}px">${this.sidebar()}</nav>
        ${this.sidebarHandle()}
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
          ${this.body()}
        </div>
        ${this.split()}
      </div>
      ${this.footer()}
      <div class="status" role="status">
        ${this.failed || `${this.items().length} ${this.items().length === 1 ? "item" : "items"}${chosen ? `, ${chosen} selected` : ""}${this.capped() ? ", only the first 10,000 pictures and videos are shown" : ""}`}
      </div>
      ${this.quickLook()}${this.overlays()}`;
  }

  protected override updated(_changed: Map<PropertyKey, unknown>): void {
    // The grid counts its tiles by the room between the panels, not by the window's width.
    const content =
      this.renderRoot.querySelector(".media > .shown") ?? this.renderRoot.querySelector(".content");
    // Only the one on screen: a replaced one would report no width, and one tile to a row.
    if (content && content !== this.#observed) {
      this.#resize.disconnect();
      this.#resize.observe(content);
      this.#observed = content;
    }
    // A gallery always has something picked, so the large view and the panel agree.
    if (this.view() === "gallery" && !this.selection.focus) {
      const first = this.items()[0];
      if (first) this.choose(first.uri);
    }
  }
}

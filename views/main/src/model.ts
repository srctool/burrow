// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** State and rules with no DOM and no host, so they are tested on their own. */

import { clampWidth, TREE_WIDTH } from "./dock.js";

export type EntryKind = "folder" | "file" | "archive";

export interface Item {
  uri: string;
  name: string;
  kind: EntryKind;
  /** Inside an archive. */
  inside?: boolean;
  size: number;
  modified: number;
  hidden: boolean;
  link: boolean;
  tags?: string[];
}

export type ViewKind = "list" | "grid" | "columns" | "gallery";
export const VIEWS: readonly ViewKind[] = ["list", "grid", "columns", "gallery"];

export type SortKey = "name" | "size" | "kind" | "modified";

export interface Sort {
  key: SortKey;
  down: boolean;
}

export type Show = "images" | "videos" | "audio";
export const SHOWS: readonly Show[] = ["images", "videos", "audio"];

/** A folder on show, with its own history and view. */
export interface Pane {
  uri: string;
  view: ViewKind;
  back: string[];
  forward: string[];
  /** Subfolders are shown too, in grid and gallery (FR-23). */
  deep?: boolean;
  /** The one kind of file shown in grid and gallery; all when absent. */
  show?: Show;
}

/** The tab's own fields are the active side's; this is the rest (FR-20). */
export interface Split {
  other: Pane;
  /** Where the active side is: 0 left, 1 right. */
  side: 0 | 1;
  /** The preview panel, which starts hidden while split. */
  panel: boolean;
}

export interface Tab extends Pane {
  split?: Split;
}

export interface Session {
  tabs: Tab[];
  active: number;
  sort: Sort;
  hidden: boolean;
  panel: boolean;
  panelWidth: number;
  /** The folder tree stays beside the view (FR-26), and how wide. */
  treeDocked: boolean;
  treeWidth: number;
  /** The grid's thumbnail size in pixels. */
  tile: number;
}

export function newTab(uri: string, view: ViewKind = "list"): Tab {
  return { uri, view, back: [], forward: [] };
}

export function freshSession(root: string): Session {
  return {
    tabs: [newTab(root)],
    active: 0,
    sort: { key: "name", down: false },
    hidden: false,
    panel: true,
    panelWidth: 320,
    treeDocked: false,
    treeWidth: TREE_WIDTH.start,
    tile: 96,
  };
}

export function rootOf(uri: string, roots: readonly string[]): string | undefined {
  return roots
    .filter((root) => uri === root || uri === root.slice(0, -1) || uri.startsWith(root))
    .sort((a, b) => b.length - a.length)[0];
}

/** A second side on the same folder; splitting again closes the side that isn't active. */
export function splitTab(tab: Tab): Tab {
  const { split, ...alone } = tab;
  if (split) return alone;
  return { ...tab, split: { other: newTab(tab.uri, tab.view), side: 0, panel: false } };
}

/** The other side becomes the active one. */
export function switchPane(tab: Tab): Tab {
  if (!tab.split) return tab;
  const { split, ...left } = tab;
  const side = split.side === 0 ? 1 : 0;
  return { ...split.other, split: { ...split, other: left, side } };
}

export function otherPane(tab: Tab): Pane | undefined {
  return tab.split?.other;
}

export function panelShown(session: Session): boolean {
  return session.tabs[session.active]?.split?.panel ?? session.panel;
}

export function togglePanel(session: Session): Session {
  const tab = session.tabs[session.active];
  if (!tab?.split) return { ...session, panel: !session.panel };
  const split = { ...tab.split, panel: !tab.split.panel };
  const tabs = session.tabs.map((t, i) => (i === session.active ? { ...tab, split } : t));
  return { ...session, tabs };
}

/**
 * Each address in a tab of its own, the last one in front. Addresses outside the opened folders
 * are left out; `undefined` when none is inside one.
 */
export function openInTabs(
  session: Session,
  uris: readonly string[],
  roots: readonly string[],
): Session | undefined {
  const tabs = [...session.tabs];
  let active: number | undefined;
  for (const handed of uris) {
    const asked = handed.split("?")[0] ?? handed;
    if (rootOf(asked, roots) === undefined) continue;
    const uri = (handedFile(asked) && parentOf(asked, roots)) || asked;
    const found = tabs.findIndex((tab) => tab.uri === uri);
    active = found < 0 ? tabs.push(newTab(uri, session.tabs[session.active]?.view)) - 1 : found;
  }
  return active === undefined ? undefined : { ...session, tabs, active };
}

/** The commands Burrow puts in Croft's app menu (`contributes.commands`). */
export const MENU_COMMANDS = [
  "burrow.newTab",
  "burrow.newFolder",
  "burrow.toggleHidden",
  "burrow.togglePreview",
  "burrow.split",
  "burrow.tags",
] as const;

/** The menu's submenus. Croft has none of its own for a sprout but switchers. */
export const SWITCHERS = [
  {
    id: "view",
    items: [
      { id: "list", label: "List" },
      { id: "grid", label: "Grid" },
      { id: "columns", label: "Columns" },
      { id: "gallery", label: "Gallery" },
    ],
  },
  {
    id: "sort",
    items: [
      { id: "name", label: "Name" },
      { id: "size", label: "Size" },
      { id: "kind", label: "Kind" },
      { id: "modified", label: "Modified" },
    ],
  },
] as const;

/** The same order again turns it around. */
export function sortedBy(session: Session, key: SortKey): Session {
  const down = session.sort.key === key && !session.sort.down;
  return { ...session, sort: { key, down } };
}

/** What a menu command makes of the session; `undefined` when it isn't a change to it. */
export function menuCommand(session: Session, id: string): Session | undefined {
  const tab = session.tabs[session.active];
  switch (id) {
    case "burrow.newTab": {
      if (!tab) return undefined;
      const tabs = [...session.tabs, newTab(tab.uri, tab.view)];
      return { ...session, tabs, active: tabs.length - 1 };
    }
    case "burrow.toggleHidden":
      return { ...session, hidden: !session.hidden };
    case "burrow.togglePreview":
      return togglePanel(session);
    case "burrow.split": {
      if (!tab) return undefined;
      const tabs = session.tabs.map((t, i) => (i === session.active ? splitTab(tab) : t));
      return { ...session, tabs };
    }
    default:
      return undefined;
  }
}

/** What picking an item of a submenu makes of the session. */
export function menuSwitch(session: Session, switcher: string, item: string): Session | undefined {
  const known = SWITCHERS.find((s) => s.id === switcher);
  if (!known?.items.some((i) => i.id === item)) return undefined;
  if (known.id === "sort") return sortedBy(session, item as SortKey);
  const tabs = session.tabs.map((tab, i) =>
    i === session.active ? { ...tab, view: item as ViewKind } : tab,
  );
  return { ...session, tabs };
}

/** A kept session with the tabs that still lead somewhere; `null` when none does. */
export function restore(kept: unknown, roots: readonly string[]): Session | null {
  const first = roots[0];
  if (first === undefined || typeof kept !== "object" || kept === null) return null;
  const from = kept as Partial<Session>;
  const leads = (pane: Pane | undefined): pane is Pane =>
    typeof pane?.uri === "string" && rootOf(pane.uri, roots) !== undefined;
  const fresh = (pane: Pane): Tab => ({
    ...newTab(pane.uri, VIEWS.includes(pane.view) ? pane.view : "list"),
    ...(pane.deep === true && { deep: true }),
    ...(pane.show && SHOWS.includes(pane.show) && { show: pane.show }),
  });
  const tabs = (Array.isArray(from.tabs) ? from.tabs : []).filter(leads).map((tab: Tab): Tab => {
    const split = tab.split;
    if (!split || !leads(split.other)) return fresh(tab);
    return {
      ...fresh(tab),
      split: {
        other: fresh(split.other),
        side: split.side === 1 ? 1 : 0,
        panel: Boolean(split.panel),
      },
    };
  });
  if (tabs.length === 0) return null;
  const base = freshSession(first);
  return {
    ...base,
    tabs,
    active: Math.min(Math.max(0, Number(from.active) || 0), tabs.length - 1),
    sort: from.sort?.key ? { key: from.sort.key, down: Boolean(from.sort.down) } : base.sort,
    hidden: Boolean(from.hidden),
    panel: from.panel !== false,
    panelWidth: clampPanel(Number(from.panelWidth) || base.panelWidth),
    treeDocked: from.treeDocked === true,
    treeWidth: clampWidth(Number(from.treeWidth) || base.treeWidth),
    tile: clampTile(Number(from.tile) || base.tile),
  };
}

export function clampPanel(width: number): number {
  return Math.min(900, Math.max(200, Math.round(width)));
}

export const TILE_SIZES = { min: 64, max: 256, step: 16 };

export function clampTile(size: number): number {
  return Math.min(TILE_SIZES.max, Math.max(TILE_SIZES.min, Math.round(size)));
}

export function tilesPerRow(width: number, tile: number): number {
  return Math.max(1, Math.floor((width - 16 + 8) / (tile + 24)));
}

export function go(tab: Tab, uri: string): Tab {
  if (uri === tab.uri) return tab;
  return { ...tab, uri, back: [...tab.back, tab.uri].slice(-100), forward: [] };
}

export function goBack(tab: Tab): Tab {
  const uri = tab.back.at(-1);
  if (uri === undefined) return tab;
  return { ...tab, uri, back: tab.back.slice(0, -1), forward: [tab.uri, ...tab.forward] };
}

export function goForward(tab: Tab): Tab {
  const [uri, ...forward] = tab.forward;
  if (uri === undefined) return tab;
  return { ...tab, uri, back: [...tab.back, tab.uri], forward };
}

/** The folder above, or `undefined` at a root. */
export function parentOf(uri: string, roots: readonly string[]): string | undefined {
  const root = rootOf(uri, roots);
  if (root === undefined) return undefined;
  const rest = uri.slice(root.length).replace(/\/+$/, "");
  if (rest === "") return undefined;
  const at = rest.lastIndexOf("/");
  return at < 0 ? root : root + rest.slice(0, at);
}

/** The folders from the root down to `uri`, for the path bar. */
export function crumbs(uri: string, root: string, name: string): { name: string; uri: string }[] {
  const out = [{ name, uri: root }];
  let at = root;
  for (const part of uri.slice(root.length).split("/")) {
    if (part === "") continue;
    at = at.endsWith("/") ? at + part : `${at}/${part}`;
    out.push({ name: part, uri: at });
  }
  return out;
}

export function nameOf(uri: string): string {
  return uri.replace(/\/+$/, "").split("/").at(-1) ?? uri;
}

export function closeTab(session: Session, index: number): Session {
  if (session.tabs.length < 2) return session;
  const tabs = session.tabs.filter((_, i) => i !== index);
  const active = session.active > index ? session.active - 1 : session.active;
  return { ...session, tabs, active: Math.min(active, tabs.length - 1) };
}

export function moveTab(session: Session, from: number, to: number): Session {
  const tabs = [...session.tabs];
  const [moved] = tabs.splice(from, 1);
  if (!moved) return session;
  const current = session.tabs[session.active];
  tabs.splice(to, 0, moved);
  return { ...session, tabs, active: Math.max(0, tabs.indexOf(current ?? moved)) };
}

export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Folders first, then by the chosen column; names break ties in natural order. */
export function sortItems(items: readonly Item[], sort: Sort): Item[] {
  const sign = sort.down ? -1 : 1;
  const by: Record<SortKey, (a: Item, b: Item) => number> = {
    name: () => 0,
    size: (a, b) => a.size - b.size,
    modified: (a, b) => a.modified - b.modified,
    kind: (a, b) => collator.compare(extension(a.name), extension(b.name)),
  };
  return [...items].sort(
    (a, b) =>
      Number(b.kind === "folder") - Number(a.kind === "folder") ||
      sign * (by[sort.key](a, b) || collator.compare(a.name, b.name)),
  );
}

const sorted = new WeakMap<readonly Item[], { order: string; items: Item[] }>();

/** [`sortItems`], kept with the listing until it or the order changes. Don't change the result. */
export function sortedOnce(items: readonly Item[], sort: Sort): Item[] {
  const order = `${sort.key} ${sort.down}`;
  const kept = sorted.get(items);
  if (kept?.order === order) return kept.items;
  const made = sortItems(items, sort);
  sorted.set(items, { order, items: made });
  return made;
}

export function extension(name: string): string {
  const at = name.lastIndexOf(".");
  return at <= 0 ? "" : name.slice(at + 1).toLowerCase();
}

export type PreviewKind = "image" | "video" | "audio" | "markdown" | "pdf" | "text" | "none";

/** Pictures a webview can't show: Burrow's sidecar decodes them (FR-25). */
const DECODED =
  "heic heif hif tif tiff psd psb jxl exr hdr cr2 cr3 crw nef nrw arw srf sr2 raf orf rw2 dng pef srw x3f 3fr erf kdc mrw iiq";
const decoded = new Set(DECODED.split(" "));

export const needsDecoder = (name: string): boolean => decoded.has(extension(name));

/** A handed address that is a picture or video: its folder is opened and it is shown there. */
export function handedFile(handed: string): string | undefined {
  const uri = handed.split("?")[0] ?? handed;
  const kind = KINDS[extension(uri)];
  return kind === "image" || kind === "video" ? uri : undefined;
}

const KINDS: Record<string, PreviewKind> = {};
for (const [kind, list] of [
  ["image", `png jpg jpeg gif webp bmp svg avif ico ${DECODED}`],
  ["video", "mp4 m4v webm mov mkv ogv avi wmv flv m2ts mts mpg mpeg 3gp vob"],
  ["audio", "mp3 m4a aac wav ogg oga opus flac wma aif aiff ape wv"],
  ["markdown", "md markdown mdx"],
  ["pdf", "pdf"],
  [
    "text",
    "txt log csv tsv json jsonl yaml yml toml xml html htm css scss js mjs cjs jsx ts tsx rs go py rb java kt kts swift c h cpp hpp cc cs php sh zsh bash fish ps1 sql ini cfg conf env lock dart vue svelte lua r diff patch gradle properties",
  ],
] as const) {
  for (const ext of list.split(" ")) KINDS[ext] = kind;
}
const TEXT_NAMES = new Set(["license", "readme", "makefile", "dockerfile", ".gitignore", ".env"]);

/** What Burrow can show of an item: nothing of what is still inside an archive. */
export function previewKind(item: Item): PreviewKind {
  return item.inside ? "none" : kindByName(item);
}

export function kindByName(item: Item): PreviewKind {
  if (item.kind === "folder") return "none";
  const known = KINDS[extension(item.name)];
  return known ?? (TEXT_NAMES.has(item.name.toLowerCase()) ? "text" : "none");
}

export function isMedia(item: Item): boolean {
  const kind = previewKind(item);
  return kind === "image" || kind === "video" || kind === "audio";
}

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let size = bytes;
  let unit = -1;
  do {
    size /= 1000;
    unit += 1;
  } while (size >= 999.5 && unit < units.length - 1);
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${units[unit]}`;
}

export function formatDate(millis: number): string {
  if (!millis) return "";
  return new Date(millis).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** What a click or arrow leaves selected. `focus` is the item keys act on. */
export interface Selection {
  uris: ReadonlySet<string>;
  focus: string | undefined;
}

export const NOTHING: Selection = { uris: new Set(), focus: undefined };

export function select(
  selection: Selection,
  order: readonly string[],
  uri: string,
  mode: "one" | "toggle" | "range",
): Selection {
  if (mode === "toggle") {
    const uris = new Set(selection.uris);
    if (!uris.delete(uri)) uris.add(uri);
    return { uris, focus: uri };
  }
  const from = order.indexOf(selection.focus ?? "");
  const to = order.indexOf(uri);
  if (mode === "range" && from >= 0 && to >= 0) {
    const between = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { uris: new Set([...selection.uris, ...between]), focus: selection.focus };
  }
  return { uris: new Set([uri]), focus: uri };
}

/** The item `step` places from the focus, stopping at the ends. */
export function stepped(order: readonly string[], focus: string | undefined, step: number) {
  if (order.length === 0) return undefined;
  const at = order.indexOf(focus ?? "");
  if (at < 0) return order[0];
  return order[Math.min(order.length - 1, Math.max(0, at + step))];
}

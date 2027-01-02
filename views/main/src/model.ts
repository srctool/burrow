// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

import { keptWidths, type Widths } from "./columns.js";

/** State and rules with no DOM and no host, so they are tested on their own. */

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

/** What a screen shows, which settles the views that work on it. */
export type Screen = "folder" | "media" | "tag" | "mediaTag" | "search";

const SCREENS: Record<Screen, readonly ViewKind[]> = {
  folder: VIEWS,
  media: ["grid", "gallery"],
  tag: ["grid", "gallery"],
  mediaTag: ["list", "grid"],
  search: ["list"],
};

export function viewsFor(screen: Screen): readonly ViewKind[] {
  return SCREENS[screen];
}

/** The chosen view where the screen has it, else grid, else what it has. */
export function viewAmong(chosen: ViewKind, offered: readonly ViewKind[]): ViewKind {
  if (offered.includes(chosen)) return chosen;
  return offered.includes("grid") ? "grid" : (offered[0] ?? "list");
}

export type SortKey = "name" | "size" | "kind" | "modified";

export interface Sort {
  key: SortKey;
  down: boolean;
}

export interface Tab {
  uri: string;
  view: ViewKind;
  /** The view chosen for media folders, kept apart from the ordinary one (FR-38). */
  mediaView?: ViewKind;
  back: string[];
  forward: string[];
}

export interface Session {
  tabs: Tab[];
  active: number;
  sort: Sort;
  hidden: boolean;
  panel: boolean;
  panelWidth: number;
  sidebarWidth: number;
  /** List columns that were dragged to a width. */
  columns: Widths;
  /** Saved since the preview panel started out hidden. */
  previewOptIn: true;
}

/** The view a tab shows: a media folder opens as a grid. */
export function viewOf(tab: Tab, media: boolean): ViewKind {
  return media ? (tab.mediaView ?? "grid") : tab.view;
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
    panel: false,
    panelWidth: 320,
    sidebarWidth: 180,
    columns: {},
    previewOptIn: true,
  };
}

export function rootOf(uri: string, roots: readonly string[]): string | undefined {
  return roots
    .filter((root) => uri === root || uri === root.slice(0, -1) || uri.startsWith(root))
    .sort((a, b) => b.length - a.length)[0];
}

/** A kept session with the tabs that still lead somewhere; `null` when none does. */
export function restore(kept: unknown, roots: readonly string[]): Session | null {
  const first = roots[0];
  if (first === undefined || typeof kept !== "object" || kept === null) return null;
  const from = kept as Partial<Session>;
  const tabs = (Array.isArray(from.tabs) ? from.tabs : [])
    .filter((tab) => typeof tab?.uri === "string" && rootOf(tab.uri, roots) !== undefined)
    .map(
      (tab): Tab => ({
        ...newTab(tab.uri, VIEWS.includes(tab.view) ? tab.view : "list"),
        ...(tab.mediaView && VIEWS.includes(tab.mediaView) && { mediaView: tab.mediaView }),
      }),
    );
  if (tabs.length === 0) return null;
  const base = freshSession(first);
  return {
    ...base,
    tabs,
    active: Math.min(Math.max(0, Number(from.active) || 0), tabs.length - 1),
    sort: from.sort?.key ? { key: from.sort.key, down: Boolean(from.sort.down) } : base.sort,
    hidden: Boolean(from.hidden),
    panel: from.previewOptIn === true && from.panel === true,
    panelWidth: clampPanel(Number(from.panelWidth) || base.panelWidth),
    sidebarWidth: clampSidebar(Number(from.sidebarWidth) || base.sidebarWidth),
    columns: keptWidths(from.columns),
  };
}

export function clampSidebar(width: number): number {
  return Math.min(480, Math.max(120, Math.round(width)));
}

export function clampPanel(width: number): number {
  return Math.min(900, Math.max(200, Math.round(width)));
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

export function extension(name: string): string {
  const at = name.lastIndexOf(".");
  return at <= 0 ? "" : name.slice(at + 1).toLowerCase();
}

export type PreviewKind = "image" | "video" | "audio" | "markdown" | "pdf" | "text" | "none";

const KINDS: Record<string, PreviewKind> = {};
for (const [kind, list] of [
  ["image", "png jpg jpeg gif webp bmp svg avif ico heic heif tif tiff"],
  ["video", "mp4 m4v webm mov mkv ogv"],
  ["audio", "mp3 m4a aac wav ogg oga opus flac"],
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

/** The kind column's words. */
export function kindLabel(item: Item): string {
  if (item.kind === "folder") return "Folder";
  const ext = extension(item.name).toUpperCase();
  if (item.kind === "archive") return ext ? `${ext} archive` : "Archive";
  const kind = kindByName(item);
  if (kind === "markdown") return "Markdown document";
  if (kind === "pdf") return "PDF document";
  if (kind === "text" && (ext === "TXT" || !ext)) return "Plain text";
  if (!ext) return "Document";
  return `${ext} ${kind === "text" || kind === "none" ? "file" : kind}`;
}

/** The list's date: the time for today and yesterday, the day alone before that. */
export function shortDate(millis: number, now = Date.now()): string {
  if (!millis) return "";
  const date = new Date(millis);
  const day = new Date(now);
  const time = () => date.toLocaleTimeString(undefined, { timeStyle: "short" });
  if (date.toDateString() === day.toDateString()) return `Today, ${time()}`;
  day.setDate(day.getDate() - 1);
  if (date.toDateString() === day.toDateString()) return `Yesterday, ${time()}`;
  return date.toLocaleDateString(undefined, { dateStyle: "medium" });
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

/** What a click can land on without letting go of the selection. A gallery always has a pick. */
const HOLDS = "[data-uri], button, video, audio, article, pre, .gallery";

/** Whether a click, given its path, was on nothing. */
export function onEmptySpace(path: readonly { matches?(selector: string): boolean }[]): boolean {
  return !path.some((t) => t.matches?.(HOLDS));
}

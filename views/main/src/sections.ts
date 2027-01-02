// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** A media folder's files, in one section per folder (FR-38). */
import { collator, type Item, nameOf } from "./model.js";

export interface Section {
  uri: string;
  name: string;
  items: Item[];
}

export type GridRow = { head: Section } | { tiles: Item[] };

/** The path's parts are compared one by one, so a folder stays with what is inside it. */
function byPath(a: Section, b: Section): number {
  const [x, y] = [a.uri.split("/"), b.uri.split("/")];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const order = collator.compare(x[i] ?? "", y[i] ?? "");
    if (order) return order;
  }
  return x.length - y.length;
}

/** `top` is the folder on show; without it, sections from several folders go by their own names. */
export function sectionsOf(items: readonly Item[], top?: string): Section[] {
  const made = new Map<string, Section>();
  const from = top?.replace(/\/+$/, "");
  for (const item of items) {
    const uri = item.uri.slice(0, item.uri.lastIndexOf("/"));
    let section = made.get(uri);
    if (!section) {
      const below = from && uri.startsWith(`${from}/`) ? uri.slice(from.length + 1) : "";
      section = { uri, name: below || nameOf(uri), items: [] };
      made.set(uri, section);
    }
    section.items.push(item);
  }
  return [...made.values()].sort(byPath);
}

export interface FolderNode {
  uri: string;
  name: string;
  /** Files in this folder and below it. */
  count: number;
  children: FolderNode[];
}

/** The folders under `top` that hold a section, as a tree, in the sections' order. */
export function folderTree(sections: readonly Section[], top: string): FolderNode[] {
  const from = top.replace(/\/+$/, "");
  const roots: FolderNode[] = [];
  const known = new Map<string, FolderNode>();
  for (const section of sections) {
    if (!section.uri.startsWith(`${from}/`)) continue;
    let siblings = roots;
    let uri = from;
    for (const part of section.uri.slice(from.length + 1).split("/")) {
      uri = `${uri}/${part}`;
      let node = known.get(uri);
      if (!node) {
        node = { uri, name: nameOf(uri), count: 0, children: [] };
        known.set(uri, node);
        siblings.push(node);
      }
      node.count += section.items.length;
      siblings = node.children;
    }
  }
  return roots;
}

export function gridRows(sections: readonly Section[], perRow: number): GridRow[] {
  return sections.flatMap((section) => {
    const rows: GridRow[] = [{ head: section }];
    for (let at = 0; at < section.items.length; at += perRow) {
      rows.push({ tiles: section.items.slice(at, at + perRow) });
    }
    return rows;
  });
}

/** The entry one row up or down in the same column, or the row's last when it is shorter. */
export function rowStep(
  rows: readonly (readonly string[])[],
  focus: string | undefined,
  step: 1 | -1,
): string | undefined {
  const full = rows.filter((row) => row.length);
  const at = full.findIndex((row) => focus !== undefined && row.includes(focus));
  if (at < 0) return full[0]?.[0];
  const next = full[at + step];
  if (!next) return focus;
  return next[Math.min(full[at]?.indexOf(focus ?? "") ?? 0, next.length - 1)];
}

export function formatLength(seconds: number): string {
  if (!Number.isFinite(seconds)) return "";
  const all = Math.floor(seconds);
  const [h, m, s] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** What is asked before a folder of the tree goes: it may hold more than its pictures. */
export function trashQuestion(name: string, path: string, files: number) {
  return {
    title: `Move “${name}” to the Trash?`,
    note: `${path}\n${files} ${files === 1 ? "file" : "files"} in all, including any not shown here.`,
    submit: "Move to Trash",
  };
}

/** The tree's folder above `uri`, or `undefined` when that is `top` itself. */
export function above(uri: string, top: string): string | undefined {
  const up = uri.slice(0, uri.lastIndexOf("/"));
  return up === top.replace(/\/+$/, "") ? undefined : up;
}

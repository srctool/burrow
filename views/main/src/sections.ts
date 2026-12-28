// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** A folder shown with its subfolders in sections, and filtered by kind (FR-23). */
import { collator, type Item, kindByName, type Show } from "./model.js";

export interface Section {
  uri: string;
  /** The folder's path below the one on show; empty for that one itself. */
  name: string;
  items: Item[];
}

export type GridRow = { head: Section; closed: boolean } | { tiles: Item[] };

const KIND = { images: "image", videos: "video", audio: "audio" } as const;

export function shows(item: Item, show: Show | undefined): boolean {
  return !show || (item.kind === "file" && kindByName(item) === KIND[show]);
}

const bare = (uri: string): string => uri.replace(/\/+$/, "");

/** The path's parts are compared one by one, so a folder stays with what is inside it. */
function byPath(a: Section, b: Section): number {
  const [x, y] = [a.name ? a.name.split("/") : [], b.name ? b.name.split("/") : []];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const order = collator.compare(x[i] ?? "", y[i] ?? "");
    if (order) return order;
  }
  return x.length - y.length;
}

export function sectionsOf(items: readonly Item[], top: string): Section[] {
  const made = new Map<string, Section>();
  const from = bare(top).length + 1;
  for (const item of items) {
    const uri = bare(item.uri).slice(0, bare(item.uri).lastIndexOf("/"));
    let section = made.get(uri);
    if (!section) {
      section = { uri, name: uri.slice(from), items: [] };
      made.set(uri, section);
    }
    section.items.push(item);
  }
  return [...made.values()].sort(byPath);
}

export function shownIn(sections: readonly Section[], closed: ReadonlySet<string>): Item[] {
  return sections.flatMap((s) => (closed.has(s.uri) ? [] : s.items));
}

export function gridRows(
  sections: readonly Section[],
  perRow: number,
  closed: ReadonlySet<string>,
): GridRow[] {
  return sections.flatMap((section) => {
    const shut = closed.has(section.uri);
    const rows: GridRow[] = [{ head: section, closed: shut }];
    for (let at = 0; !shut && at < section.items.length; at += perRow) {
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

export function formatLength(ms: number): string {
  const all = Math.floor(ms / 1000);
  const [h, m, s] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

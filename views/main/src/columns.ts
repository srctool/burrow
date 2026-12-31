// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The list view's columns, which can be dragged to a width. */
import type { SortKey } from "./model.js";

export type Widths = Partial<Record<SortKey, number>>;

/** Each column's key, its width until it is dragged, and the narrowest it goes. */
const COLUMN: [SortKey, string, number][] = [
  ["name", "minmax(140px, 1fr)", 140],
  ["size", "minmax(0, 90px)", 50],
  ["kind", "minmax(0, 140px)", 50],
  ["modified", "minmax(0, 180px)", 50],
];
const WIDEST = 900;

export function columnsTemplate(widths: Widths): string {
  return COLUMN.map(([key, free]) => (widths[key] ? `${widths[key]}px` : free)).join(" ");
}

export function clampColumn(key: SortKey, width: number): number {
  const least = COLUMN.find(([k]) => k === key)?.[2] ?? 50;
  return Math.min(WIDEST, Math.max(least, Math.round(width)));
}

/** The width that shows the longest of `texts` whole, with `extra` for what is beside it. */
export function fitted(
  key: SortKey,
  texts: string[],
  measure: (text: string) => number,
  extra: number,
): number {
  const longest = texts.reduce((most, text) => Math.max(most, measure(text)), 0);
  return clampColumn(key, Math.ceil(longest) + extra);
}

/** Kept widths, without what is not a column or not a number. */
export function keptWidths(kept: unknown): Widths {
  const widths: Widths = {};
  if (typeof kept !== "object" || kept === null) return widths;
  for (const [key] of COLUMN) {
    const width = (kept as Record<string, unknown>)[key];
    if (typeof width === "number" && Number.isFinite(width)) widths[key] = clampColumn(key, width);
  }
  return widths;
}

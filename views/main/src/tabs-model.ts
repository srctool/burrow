// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/**
 * The rules of the tab bar, with no DOM. They follow Croft's project tabs (Apache-2.0,
 * `croft-project-chips`), which a sprout can't use.
 */

export interface TabEntry {
  title: string;
  /** The folder, as shown under the name in the menu. */
  where: string;
}

/** The tabs that fit the row, in order. The active one always does. */
export function fitTabs(
  widths: readonly number[],
  available: number,
  active: number,
  gap: number,
): number[] {
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  if (total <= available) return widths.map((_, i) => i);
  const shown = [active];
  let used = widths[active] ?? 0;
  for (const [i, width] of widths.entries()) {
    if (i === active) continue;
    if (used + gap + width > available) break;
    used += gap + width;
    shown.push(i);
  }
  return shown.sort((a, b) => a - b);
}

/** The tabs whose name or folder holds `query`, each with its place in the row. */
export function matchTabs(
  tabs: readonly TabEntry[],
  query: string,
): (TabEntry & { index: number })[] {
  const wanted = query.trim().toLowerCase();
  return tabs
    .map((tab, index) => ({ ...tab, index }))
    .filter((tab) => `${tab.title}\n${tab.where}`.toLowerCase().includes(wanted));
}

/** The tab under `x`, or -1. A tab out of the row has no box. */
export function tabAt(
  boxes: readonly ({ left: number; right: number } | undefined)[],
  x: number,
): number {
  return boxes.findIndex((box) => box !== undefined && x >= box.left && x <= box.right);
}

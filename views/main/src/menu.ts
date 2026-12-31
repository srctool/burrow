// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** What the right-click menu holds, and the keys each system uses for it. */

export interface Entry {
  label: string;
  /** Written as on a Mac; `keyLabel` says it for the system in use. */
  keys?: string;
  off?: boolean;
  /** Entries of one section stay together, with a line between sections. */
  section?: number;
  /** What it is called with several items selected; without it, it acts on one only. */
  many?: string | undefined;
  run: () => unknown;
}

export type Os = "mac" | "windows" | "linux";

export function osOf(platform: string): Os {
  if (/mac|iphone|ipad/i.test(platform)) return "mac";
  return /win/i.test(platform) ? "windows" : "linux";
}

export function forSelection(entries: Entry[], count: number): Entry[] {
  if (count < 2) return entries;
  return entries.flatMap((entry) => (entry.many ? [{ ...entry, label: entry.many }] : []));
}

/** In section order, `null` where a line goes. */
export function inSections(entries: Entry[]): (Entry | null)[] {
  const sorted = [...entries].sort((a, b) => (a.section ?? 0) - (b.section ?? 0));
  return sorted.flatMap((entry, at) => {
    const before = sorted[at - 1];
    return before && before.section !== entry.section ? [null, entry] : [entry];
  });
}

export function keyLabel(keys: string, os: Os): string {
  if (os === "mac") return keys;
  if (keys === "⌘⌫") return "Delete";
  if (keys === "⇧⌘Z" && os === "windows") return "Ctrl+Y";
  return keys.replace("⇧⌘", "Ctrl+Shift+").replace("⌘", "Ctrl+");
}

/** Undo or redo, for a key pressed with ⌘ or Ctrl. */
export function historyKey(
  event: { key: string; shiftKey: boolean },
  os: Os,
): "undo" | "redo" | undefined {
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" && os === "windows" ? "redo" : undefined;
}

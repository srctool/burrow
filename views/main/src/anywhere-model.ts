// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The rules of the search-anywhere box. */

/** The longest wait between the two presses. */
const TWICE = 400;

export class DoubleShift {
  #first: number | undefined;

  /** `true` when this press is the second of a pair. */
  press(
    key: { key: string; repeat: boolean; held: boolean; typing: boolean },
    time: number,
  ): boolean {
    if (key.repeat) return false;
    if (key.key !== "Shift" || key.held || key.typing) {
      this.reset();
      return false;
    }
    const twice = this.#first !== undefined && time - this.#first <= TWICE;
    this.#first = twice ? undefined : time;
    return twice;
  }

  /** A click between two presses breaks the pair. */
  reset(): void {
    this.#first = undefined;
  }
}

export function looksLikePath(text: string): boolean {
  return /^["']?(\/|~($|[/\\])|file:\/\/|[a-z]:[\\/]|\\\\)/i.test(text.trim());
}

export function matching<T extends { label: string }>(entries: T[], query: string): T[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  const rank = (entry: T) => entry.label.toLowerCase().indexOf(wanted);
  return entries
    .filter((entry) => rank(entry) >= 0)
    .sort((a, b) => Number(rank(a) > 0) - Number(rank(b) > 0));
}

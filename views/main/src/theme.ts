// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Croft's theme in the view (ADR-37): its tokens, and the matching native controls. */

/** Whether a surface colour is a dark or a light one; `undefined` for a colour not understood. */
export function schemeOf(color: string | undefined): "dark" | "light" | undefined {
  const value = color?.trim() ?? "";
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  const full = hex?.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  const channels = full
    ? [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16))
    : /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(value)?.slice(1).map(Number);
  if (!channels) return undefined;
  const [red = 0, green = 0, blue = 0] = channels;
  return red * 0.299 + green * 0.587 + blue * 0.114 < 128 ? "dark" : "light";
}

export function applyTheme(tokens: Record<string, string>, root: HTMLElement): void {
  for (const [name, value] of Object.entries(tokens)) {
    if (name.startsWith("--camo-")) root.style.setProperty(name, value);
  }
  // The frame doesn't inherit the shell's scheme, so scrollbars and pop-ups would stay light.
  const scheme = schemeOf(tokens["--camo-color-surface"]);
  if (scheme) root.style.colorScheme = scheme;
}

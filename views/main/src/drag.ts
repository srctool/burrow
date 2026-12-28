// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Dragging the selection onto a folder (FR-22): what a drop on one would do. */
import { inArchive } from "./passwords.js";

export interface Dragged {
  uri: string;
  /** Inside an archive. */
  inside?: boolean;
}

export interface Drop {
  method: "copy" | "move";
  sources: string[];
}

const bare = (uri: string): string => uri.replace(/\/+$/, "");

/** What dropping `dragged` on the folder `into` does, or nothing when it can't be dropped there. */
export function dropOn(dragged: readonly Dragged[], into: string, copy: boolean): Drop | undefined {
  // An archive opens like a folder, but can't be changed.
  if (inArchive(into)) return undefined;
  const target = bare(into);
  const holds = (uri: string) => target === bare(uri) || target.startsWith(`${bare(uri)}/`);
  if (dragged.some((d) => holds(d.uri))) return undefined;
  // What is inside an archive can only be taken out as a copy.
  const method = copy || dragged.some((d) => d.inside) ? "copy" : "move";
  const sources = dragged
    .map((d) => d.uri)
    .filter(
      (uri) => method === "copy" || bare(uri).slice(0, bare(uri).lastIndexOf("/")) !== target,
    );
  return sources.length ? { method, sources } : undefined;
}

/** Whether the key that turns a move into a copy is held: Option on a Mac, Ctrl elsewhere. */
export const copyKey = (event: { altKey: boolean; ctrlKey: boolean }, mac: boolean): boolean =>
  mac ? event.altKey : event.ctrlKey;

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/**
 * Folders in a general field (Croft 0.10): there are no projects to browse, so Burrow opens
 * folders itself. Each becomes a hidden project of Burrow's, and Croft's folder picker is the
 * consent.
 */
type Request = <T>(method: string, params?: unknown) => Promise<T>;

/** Croft's code for a picker the user closed. */
const CANCELLED = -32001;

export async function isGeneral(request: Request): Promise<boolean> {
  try {
    return (await request<{ mode: string }>("fields.current")).mode === "general";
  } catch {
    return false;
  }
}

/** The new project's id, or `undefined` when the picker was closed. */
export async function openFolder(request: Request): Promise<string | undefined> {
  try {
    return (await request<{ project: { id: string } }>("projects.open", {})).project.id;
  } catch (error) {
    if ((error as { code?: number }).code === CANCELLED) return undefined;
    throw error;
  }
}

/** The project of a root's address, `croft://<device>/<project>/`. */
export const projectOf = (root: string): string => new URL(root).pathname.split("/")[1] ?? "";

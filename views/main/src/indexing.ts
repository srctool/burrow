// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Passes what comes and goes under the opened folders on to the sidecar's name index. */

export interface Watcher {
  /** Watches a folder and all below it; `false` when the host can't. */
  watchTree(uri: string, report: (method: string, params: unknown) => void): Promise<boolean>;
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
}

export async function followRoots(host: Watcher, roots: readonly string[]): Promise<void> {
  const report = (method: string, params: unknown) => {
    if (method === "fs.rescan") {
      host.call("burrow.rescan", {}).catch(() => {});
      return;
    }
    const { kind, paths } = params as { kind: string; paths: string[] };
    // An edit doesn't change a name.
    if (kind !== "modified") host.call("burrow.changed", { uris: paths }).catch(() => {});
  };
  const watched = await Promise.all(roots.map((uri) => host.watchTree(uri, report)));
  if (watched.every(Boolean)) await host.call("burrow.watching", {});
}

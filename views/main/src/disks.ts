// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Opening a disk image and leaving a disk before it goes, with no DOM and no host. */
import { newTab, type Session } from "./model.js";

type Call = <T>(method: string, params?: unknown) => Promise<T>;

export const isBundle = (name: string): boolean => /\.sparsebundle$/i.test(name);

export interface Opened {
  /** `false` for a folder to browse as any other. */
  image: boolean;
  /** Where the disk is, once it is there. */
  file: string | null;
}

/**
 * Has the computer mount an image, then asks until the disk is there. macOS asks for the
 * password in its own window and says nothing of a cancel, so the asking gives up in the end.
 */
export async function openImage(
  sidecar: Call,
  wait: { uri: string; still: () => boolean; pause: () => Promise<void>; tries?: number },
): Promise<Opened> {
  const ask = (open: boolean) => sidecar<Opened>("burrow.image", { uri: wait.uri, open });
  let got = await ask(true);
  for (let left = wait.tries ?? 180; left > 0 && got.image && !got.file; left -= 1) {
    if (!wait.still()) break;
    await wait.pause();
    got = await ask(false);
  }
  return got;
}

/** The session with no tab in, or going back into, the disk at `disk`. */
export function tabsOffDisk(session: Session, disk: string, to: string): Session {
  const under = (uri: string) => uri === disk || uri.startsWith(disk.replace(/\/?$/, "/"));
  const tabs = session.tabs.map((tab) =>
    under(tab.uri)
      ? newTab(to, tab.view)
      : {
          ...tab,
          back: tab.back.filter((uri) => !under(uri)),
          forward: tab.forward.filter((uri) => !under(uri)),
        },
  );
  return { ...session, tabs };
}

/**
 * Whether to ask for the places again, `since` milliseconds after the last time. Where the computer
 * tells nothing it is often; where it does, now and then, for cloud folders and anything missed.
 */
export const lookAgain = (watched: boolean | undefined, since: number): boolean =>
  !watched || since >= 30_000;

/**
 * Waits on the sidecar for word of a disk, for as long as the view lives: each asking is
 * answered when one comes or goes, or after a while with nothing new.
 */
export async function followDisks(
  sidecar: Call,
  view: {
    alive: () => boolean;
    watched: (yes: boolean) => void;
    changed: () => void;
    pause: () => Promise<void>;
  },
): Promise<void> {
  let since = 0;
  while (view.alive()) {
    try {
      const got = await sidecar<{ watched: boolean; at: number }>("burrow.disks.wait", { since });
      view.watched(got.watched);
      if (!got.watched) return;
      if (got.at !== since) view.changed();
      since = got.at;
    } catch {
      view.watched(false);
      await view.pause();
    }
  }
}

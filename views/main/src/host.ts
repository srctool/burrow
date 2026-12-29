// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The one way the view reaches Croft and Burrow's sidecar. */
import { connectView } from "@srctool/sprout";

import { needsDecoder } from "./model.js";

export interface Picture {
  url: string;
  /** The original's size, the way it is shown. */
  width: number;
  height: number;
}

type Listener = (params: unknown) => void;

/** A video's tile: one frame as a PNG, and how long it runs. */
export interface Video {
  image?: string;
  durationMs?: number;
}

/** What a sound file shows: a PNG in base64, the peaks of its waveform, or neither. */
export interface Art {
  image?: string;
  peaks?: number[];
}

export class Host {
  readonly client = connectView();
  #events = new Set<(topic: string, payload: unknown) => void>();
  #changed = new Set<Listener>();
  #rescans = new Set<Listener>();
  #fullScreen = new Set<(on: boolean) => void>();
  #images = new Map<string, Promise<string | undefined>>();
  #pending = new Map<string, (url: string | undefined) => void>();

  constructor() {
    // The client keeps one handler for a method, so events are passed on from here.
    this.client.onNotification("events.event", (params) => {
      const event = params as { topic: string; payload?: unknown };
      for (const listener of this.#events) listener(event.topic, event.payload);
    });
    this.client.onNotification("fs.changed", (params) => {
      for (const listener of this.#changed) listener(params);
    });
    this.client.onNotification("fs.rescan", (params) => {
      for (const listener of this.#rescans) listener(params);
    });
    this.client.onNotification("ui.fullScreenChanged", (params) => {
      for (const listener of this.#fullScreen) listener((params as { on: boolean }).on);
    });
    this.client.onNotification("fs.imageReady", (params) => {
      const { uri, size, url } = params as { uri: string; size: string; url: string };
      this.#pending.get(`${size} ${uri}`)?.(url);
    });
  }

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    return this.client.request(method as never, params as never) as Promise<T>;
  }

  /** A method of Burrow's own sidecar (ADR-66). */
  call<T = unknown>(method: string, params: unknown = {}): Promise<T> {
    return this.request<T>("sidecar.call", { method, params });
  }

  onTheme(apply: (tokens: Record<string, string>) => void): void {
    this.client.ready.then((init) => apply(init.theme ?? {}));
    this.onEvent("theme.changed", (payload) => {
      const tokens = (payload as { tokens?: Record<string, string> } | undefined)?.tokens;
      if (tokens) apply(tokens);
    });
  }

  /** Hears when the host enters or leaves full screen; returns what stops it. */
  onFullScreen(heard: (on: boolean) => void): () => void {
    this.#fullScreen.add(heard);
    return () => {
      this.#fullScreen.delete(heard);
    };
  }

  /** Asks for full screen. A host that refuses leaves the view to fill what it has (FR-24). */
  setFullScreen(on: boolean): void {
    this.request("ui.setFullScreen", { on }).catch(() => {});
  }

  /** Listens to events of one topic; returns what stops it. */
  onEvent(topic: string, heard: (payload: unknown) => void): () => void {
    const listener = (given: string, payload: unknown) => {
      if (given === topic) heard(payload);
    };
    this.#events.add(listener);
    this.request("events.subscribe", { topic }).catch(() => {});
    return () => {
      this.#events.delete(listener);
    };
  }

  /** Watches one folder; returns what stops it. */
  watch(uri: string, changed: () => void, recursive = false): () => void {
    let watchId: string | undefined;
    let stopped = false;
    const listener: Listener = (params) => {
      if ((params as { watchId?: string }).watchId === watchId) changed();
    };
    this.#changed.add(listener);
    this.request<{ watchId: string }>("fs.watch", { uri, ...(recursive && { recursive }) })
      .then((made) => {
        if (stopped) this.request("fs.unwatch", { watchId: made.watchId }).catch(() => {});
        else watchId = made.watchId;
      })
      .catch(() => {});
    return () => {
      stopped = true;
      this.#changed.delete(listener);
      if (watchId) this.request("fs.unwatch", { watchId }).catch(() => {});
    };
  }

  /** Watches a folder and everything below it, for as long as the view lives. */
  async watchTree(
    uri: string,
    report: (method: string, params: unknown) => void,
  ): Promise<boolean> {
    try {
      const made = this.request<{ watchId: string }>("fs.watch", { uri, recursive: true });
      const { watchId } = await made;
      const mine = (method: string) => (params: unknown) => {
        if ((params as { watchId?: string }).watchId === watchId) report(method, params);
      };
      this.#changed.add(mine("fs.changed"));
      this.#rescans.add(mine("fs.rescan"));
      return true;
    } catch {
      return false;
    }
  }

  async streamUrl(uri: string): Promise<string | undefined> {
    try {
      return (await this.request<{ url: string }>("fs.streamUrl", { uri })).url;
    } catch {
      return undefined;
    }
  }

  #videos = new Map<string, Promise<Video>>();

  /** A video's picture and length from the sidecar, asked once per version of the file. */
  video(uri: string, modified: number): Promise<Video> {
    const key = `${uri} ${modified}`;
    let made = this.#videos.get(key);
    if (!made) {
      made = this.call<Video>("burrow.video", { uri }).catch(() => ({}));
      this.#videos.set(key, made);
      if (this.#videos.size > 500) {
        const oldest = this.#videos.keys().next().value;
        if (oldest !== undefined) this.#videos.delete(oldest);
      }
    }
    return made;
  }

  #art = new Map<string, Promise<Art>>();

  /** A sound file's cover art or waveform, asked once per version and size. */
  art(uri: string, large: boolean, modified: number): Promise<Art> {
    const key = `${large} ${uri} ${modified}`;
    let made = this.#art.get(key);
    if (!made) {
      made = this.call<Art>("burrow.art", { uri, large }).catch(() => ({}));
      this.#art.set(key, made);
      if (this.#art.size > 300) {
        const oldest = this.#art.keys().next().value;
        if (oldest !== undefined) this.#art.delete(oldest);
      }
    }
    return made;
  }

  #pictures = new Map<string, Promise<Picture | undefined>>();

  /** A picture the webview can't show, decoded by the sidecar, once per version and size. */
  picture(uri: string, large: boolean, modified: number): Promise<Picture | undefined> {
    const key = `${large} ${uri} ${modified}`;
    let made = this.#pictures.get(key);
    if (!made) {
      made = this.call<{ image: string; type: string; width: number; height: number }>(
        "burrow.picture",
        { uri, large },
      )
        .then(({ image, type, width, height }) => ({
          url: `data:${type};base64,${image}`,
          width,
          height,
        }))
        .catch(() => undefined);
      this.#pictures.set(key, made);
      // Previews are big, so only a few are held.
      if (this.#pictures.size > 300) {
        const oldest = this.#pictures.keys().next().value;
        if (oldest !== undefined) this.#pictures.delete(oldest);
      }
    }
    return made;
  }

  /** A picture at thumbnail or preview size from Croft's image cache. */
  image(uri: string, size: "grid" | "carousel", modified: number): Promise<string | undefined> {
    if (needsDecoder(uri)) {
      return this.picture(uri, size === "carousel", modified).then((made) => made?.url);
    }
    const key = `${size} ${uri} ${modified}`;
    let made = this.#images.get(key);
    if (!made) {
      made = this.#makeImage(uri, size);
      this.#images.set(key, made);
      if (this.#images.size > 2000) {
        const oldest = this.#images.keys().next().value;
        if (oldest !== undefined) this.#images.delete(oldest);
      }
    }
    return made;
  }

  async #makeImage(uri: string, size: "grid" | "carousel"): Promise<string | undefined> {
    const key = `${size} ${uri}`;
    const later = new Promise<string | undefined>((resolve) => {
      this.#pending.set(key, resolve);
      setTimeout(() => resolve(undefined), 8000);
    });
    try {
      const made = await this.request<{ state: string; url?: string }>("fs.imageUrl", {
        uri,
        size,
      });
      if (made.state === "ready") return made.url;
      return made.state === "pending" ? await later : undefined;
    } catch {
      return undefined;
    } finally {
      this.#pending.delete(key);
    }
  }

  /** A file's bytes through the sidecar, up to `limit`. */
  async bytes(
    uri: string,
    limit: number,
  ): Promise<{ data: Uint8Array<ArrayBuffer>; size: number }> {
    const parts: Uint8Array[] = [];
    let offset = 0;
    let size = 0;
    do {
      const got = await this.call<{ data: string; size: number }>("burrow.read", {
        uri,
        offset,
        length: Math.min(limit - offset, 1 << 20),
      });
      const part = Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0));
      if (part.length === 0) break;
      parts.push(part);
      offset += part.length;
      size = got.size;
    } while (offset < Math.min(size, limit));
    const data = new Uint8Array(offset);
    let at = 0;
    for (const part of parts) {
      data.set(part, at);
      at += part.length;
    }
    return { data, size };
  }
}

export const message = (error: unknown): string =>
  (error as { message?: string } | null)?.message ?? String(error);

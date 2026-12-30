// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors
import { rootOf } from "./model.js";

/**
 * A general field answers file calls only for the folder opened last. This opens a call's folder
 * before the call, one call at a time, so none is answered for another's. Opening a folder again
 * asks the user nothing.
 */
type Request = <T>(method: string, params?: unknown) => Promise<T>;

export class Active {
  /** The opened folders of a general field; none in a project field, which is left alone. */
  roots: { uri: string; file: string }[] = [];
  #newest: string | undefined;
  #tail: Promise<unknown> = Promise.resolve();

  constructor(private request: Request) {}

  /** Makes a call about `uri` with its folder opened. */
  use<T>(uri: string, call: () => Promise<T>): Promise<T> {
    if (!this.roots.length) return call();
    return this.#next(async () => {
      const found = rootOf(
        uri,
        this.roots.map((r) => r.uri),
      );
      const root = this.roots.find((r) => r.uri === found);
      if (root && root.uri !== this.#newest) {
        await this.request("projects.open", { uri: root.file });
        this.#newest = root.uri;
      }
      return call();
    });
  }

  /** Runs a job that opens a folder itself and needs it to stay the newest until it ends. */
  opening<T>(job: () => Promise<T>): Promise<T> {
    return this.#next(() => {
      this.#newest = undefined;
      return job();
    });
  }

  #next<T>(job: () => Promise<T>): Promise<T> {
    const done = this.#tail.then(job);
    this.#tail = done.catch(() => {});
    return done;
  }
}

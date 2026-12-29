// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** An item's picture: a thumbnail from Croft for images, an icon for everything else. */
import { css, html, LitElement, nothing, type PropertyValues } from "lit";

import type { Host } from "./host.js";
import { type Item, kindByName, previewKind } from "./model.js";
import { formatLength } from "./sections.js";
import { wavePath } from "./wave.js";

export function icon(item: Item): string {
  if (item.kind === "folder") return "📁";
  if (item.kind === "archive") return "🗜️";
  const kind = kindByName(item);
  return { image: "🖼️", video: "🎞️", audio: "🎵", pdf: "📕", markdown: "📝", text: "📄", none: "📄" }[
    kind
  ];
}

export class BurrowThumb extends LitElement {
  static override properties = {
    item: { attribute: false },
    large: { attribute: false },
    url: { state: true },
    length: { state: true },
    peaks: { state: true },
  };

  declare item: Item;
  /** Drawn large enough that the small picture would not fill it. */
  declare large: boolean;
  declare host: Host;
  declare private url: string | undefined;
  declare private length: string | undefined;
  declare private peaks: number[] | undefined;

  protected override willUpdate(changed: PropertyValues): void {
    if (!changed.has("item") && !changed.has("large")) return;
    const item = this.item;
    const before = changed.get("item") as Item | undefined;
    const same = before?.uri === item.uri && before.modified === item.modified;
    if (same && !changed.has("large")) return;
    if (!changed.has("large")) {
      this.url = undefined;
      this.length = undefined;
      this.peaks = undefined;
    }
    if (previewKind(item) === "video") {
      void this.host.video(item.uri, item.modified).then((video) => {
        if (this.item.uri !== item.uri) return;
        this.url = video.image && `data:image/png;base64,${video.image}`;
        this.length = video.durationMs === undefined ? undefined : formatLength(video.durationMs);
      });
      return;
    }
    if (previewKind(item) === "audio") {
      void this.host.art(item.uri, this.large, item.modified).then((art) => {
        if (this.item.uri !== item.uri) return;
        this.url = art.image && `data:image/png;base64,${art.image}`;
        this.peaks = art.peaks;
      });
      return;
    }
    if (previewKind(item) !== "image") return;
    void this.host.image(item.uri, this.large ? "carousel" : "grid", item.modified).then((url) => {
      // The virtualizer may have given this element another item by now.
      if (this.item.uri === item.uri) this.url = url;
    });
  }

  override render() {
    if (this.peaks && !this.url) {
      return html`<svg
        viewBox="0 0 ${this.peaks.length} 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path d=${wavePath(this.peaks)} />
      </svg>`;
    }
    const picture = this.url
      ? html`<img src=${this.url} alt="" draggable="false" />`
      : html`<span aria-hidden="true">${icon(this.item)}</span>`;
    if (previewKind(this.item) !== "video" || !this.url) return picture;
    return html`${picture}<b class="play" aria-hidden="true">▶</b>
      ${this.length ? html`<b class="length">${this.length}</b>` : nothing}`;
  }

  static override styles = css`
    :host {
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--thumb, 96px);
      height: var(--thumb, 96px);
      font-size: calc(var(--thumb, 96px) * 0.6);
      line-height: 1;
      position: relative;
    }
    b {
      position: absolute;
      padding: 2px 5px;
      border-radius: 4px;
      background: rgb(0 0 0 / 60%);
      color: #fff;
      font: 11px/1.2 sans-serif;
    }
    .play {
      left: 4px;
      bottom: 4px;
    }
    .length {
      right: 4px;
      bottom: 4px;
    }
    svg {
      width: 100%;
      height: 70%;
    }
    path {
      stroke: var(--camo-color-primary, currentColor);
      stroke-width: 0.6;
    }
    img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      border-radius: 3px;
    }
  `;
}
customElements.define("burrow-thumb", BurrowThumb);

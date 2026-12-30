// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** An item's picture: a thumbnail from Croft for images, an icon for everything else. */
import { css, html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";

import type { Host } from "./host.js";
import { type Glyph, symbol } from "./icons.js";
import { type Item, kindByName, type PreviewKind, previewKind } from "./model.js";
import { formatLength } from "./sections.js";

const GLYPHS: Record<PreviewKind, Glyph> = {
  image: "image",
  video: "video",
  audio: "audio",
  pdf: "pdf",
  markdown: "document",
  text: "document",
  none: "document",
};

export function icon(item: Item): TemplateResult {
  if (item.kind === "folder") return symbol("folder");
  if (item.kind === "archive") return symbol("zip");
  return symbol(GLYPHS[kindByName(item)]);
}

export class BurrowThumb extends LitElement {
  static override properties = {
    item: { attribute: false },
    url: { state: true },
    video: { state: true },
    length: { state: true },
  };

  declare item: Item;
  declare host: Host;
  declare private url: string | undefined;
  /** A video plays nothing here: its first second is the picture. */
  declare private video: string | undefined;
  declare private length: string;

  protected override willUpdate(changed: PropertyValues): void {
    if (!changed.has("item")) return;
    const item = this.item;
    const before = changed.get("item") as Item | undefined;
    if (before?.uri === item.uri && before.modified === item.modified) return;
    this.url = undefined;
    this.video = undefined;
    this.length = "";
    if (previewKind(item) === "video") {
      void this.host.streamUrl(item.uri).then((url) => {
        if (this.item.uri === item.uri) this.video = url;
      });
    }
    if (previewKind(item) !== "image") return;
    void this.host.image(item.uri, "grid", item.modified).then((url) => {
      // The virtualizer may have given this element another item by now.
      if (this.item.uri === item.uri) this.url = url;
    });
  }

  override render() {
    if (this.url) return html`<img src=${this.url} alt="" draggable="false" />`;
    if (!this.video) return html`<span aria-hidden="true">${icon(this.item)}</span>`;
    // A video the webview can't play falls back to the icon.
    return html`<video
        src=${`${this.video}#t=1`}
        muted
        preload="metadata"
        @loadedmetadata=${(e: Event) => {
          this.length = formatLength((e.target as HTMLVideoElement).duration);
        }}
        @error=${() => {
          this.video = undefined;
        }}
      ></video>
      ${this.length ? html`<small>▶ ${this.length}</small>` : nothing}`;
  }

  static override styles = css`
    :host {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--thumb, 96px);
      height: var(--thumb, 96px);
    }
    .symbol {
      display: flex;
      opacity: 0.75;
    }
    .symbol svg {
      width: calc(var(--thumb, 96px) * 0.65);
      height: calc(var(--thumb, 96px) * 0.65);
      fill: currentColor;
    }
    video {
      pointer-events: none;
    }
    small {
      position: absolute;
      right: 4px;
      bottom: 4px;
      padding: 0 4px;
      border-radius: 4px;
      font-size: 10px;
      color: #fff;
      background: rgb(0 0 0 / 65%);
    }
    img,
    video {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      border-radius: 3px;
    }
  `;
}
customElements.define("burrow-thumb", BurrowThumb);

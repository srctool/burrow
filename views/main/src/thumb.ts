// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** An item's picture: a thumbnail from Croft for images, an icon for everything else. */
import { css, html, LitElement, type PropertyValues, type TemplateResult } from "lit";

import type { Host } from "./host.js";
import { type Glyph, symbol } from "./icons.js";
import { type Item, kindByName, type PreviewKind, previewKind } from "./model.js";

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
  static override properties = { item: { attribute: false }, url: { state: true } };

  declare item: Item;
  declare host: Host;
  declare private url: string | undefined;

  protected override willUpdate(changed: PropertyValues): void {
    if (!changed.has("item")) return;
    const item = this.item;
    const before = changed.get("item") as Item | undefined;
    if (before?.uri === item.uri && before.modified === item.modified) return;
    this.url = undefined;
    if (previewKind(item) !== "image") return;
    void this.host.image(item.uri, "grid", item.modified).then((url) => {
      // The virtualizer may have given this element another item by now.
      if (this.item.uri === item.uri) this.url = url;
    });
  }

  override render() {
    return this.url
      ? html`<img src=${this.url} alt="" draggable="false" />`
      : html`<span aria-hidden="true">${icon(this.item)}</span>`;
  }

  static override styles = css`
    :host {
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
    img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      border-radius: 3px;
    }
  `;
}
customElements.define("burrow-thumb", BurrowThumb);

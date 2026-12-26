// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** An item's picture: a thumbnail from Croft for images, an icon for everything else. */
import { css, html, LitElement, type PropertyValues } from "lit";

import type { Host } from "./host.js";
import { type Item, kindByName, previewKind } from "./model.js";

export function icon(item: Item): string {
  if (item.kind === "folder") return "📁";
  if (item.kind === "archive") return "🗜️";
  const kind = kindByName(item);
  return { image: "🖼️", video: "🎞️", audio: "🎵", pdf: "📕", markdown: "📝", text: "📄", none: "📄" }[
    kind
  ];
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
      font-size: calc(var(--thumb, 96px) * 0.6);
      line-height: 1;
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

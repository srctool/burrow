// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/**
 * One file, shown: used by the side panel, Quick Look and the gallery. Markdown keeps raw HTML
 * off, and PDF.js gets bytes and draws on canvases with no worker and no WebAssembly (spike S4).
 */
import { css, html, LitElement, nothing, type PropertyValues } from "lit";
import MarkdownIt from "markdown-it";

import { type Host, message } from "./host.js";
import { symbol } from "./icons.js";
import { formatDate, formatSize, type Item, previewKind } from "./model.js";
import { icon } from "./thumb.js";

const TEXT_LIMIT = 1 << 20;
const PDF_LIMIT = 128 << 20;
const PDF_PAGES = 200;

const markdown = new MarkdownIt({ html: false, linkify: true });

type Shown =
  | { as: "wait" }
  | { as: "image" | "video" | "audio"; url: string }
  | { as: "markdown" | "text"; text: string; cut: boolean }
  | { as: "pdf"; pages: number }
  | { as: "info"; why?: string };

export class BurrowPreview extends LitElement {
  static override properties = {
    item: { attribute: false },
    folder: { attribute: false },
    large: { type: Boolean },
    details: { type: Boolean },
    shown: { state: true },
  };

  declare item: Item | undefined;
  /** The folder on show, for when nothing is picked. */
  declare folder: { name: string; count: number } | undefined;
  declare host: Host;
  declare large: boolean;
  declare details: boolean;
  declare private shown: Shown;

  #asked = 0;
  #pdf: { destroy(): Promise<void> } | undefined;

  constructor() {
    super();
    this.large = false;
    this.details = true;
    this.shown = { as: "wait" };
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#asked += 1;
    this.#drop();
  }

  #drop(): void {
    this.#pdf?.destroy();
    this.#pdf = undefined;
  }

  protected override updated(changed: PropertyValues): void {
    if (!changed.has("item")) return;
    const before = changed.get("item") as Item | undefined;
    if (before && before.uri === this.item?.uri && before.modified === this.item.modified) return;
    void this.#load();
  }

  async #load(): Promise<void> {
    const asked = ++this.#asked;
    this.#drop();
    const item = this.item;
    const set = (shown: Shown) => {
      if (asked === this.#asked) this.shown = shown;
    };
    if (!item) return set({ as: "info" });
    set({ as: "wait" });
    const kind = previewKind(item);
    try {
      if (kind === "image") {
        // The cache handles big and odd formats; the stream is the fallback.
        const url =
          (await this.host.image(item.uri, "carousel", item.modified)) ??
          (await this.host.streamUrl(item.uri));
        return set(url ? { as: "image", url } : { as: "info" });
      }
      if (kind === "video" || kind === "audio") {
        const url = await this.host.streamUrl(item.uri);
        return set(url ? { as: kind, url } : { as: "info" });
      }
      if (kind === "markdown" || kind === "text") {
        const got = await this.host.bytes(item.uri, TEXT_LIMIT);
        const text = new TextDecoder().decode(got.data);
        return set({ as: kind, text, cut: got.size > got.data.length });
      }
      if (kind === "pdf") {
        if (item.size > PDF_LIMIT) return set({ as: "info", why: "Too big to preview." });
        return await this.#pdfPages(item, asked, set);
      }
      set(item.inside ? { as: "info", why: "Extract it to see it." } : { as: "info" });
    } catch (error) {
      set({ as: "info", why: message(error) });
    }
  }

  async #pdfPages(item: Item, asked: number, set: (shown: Shown) => void): Promise<void> {
    const { data } = await this.host.bytes(item.uri, PDF_LIMIT);
    const [pdfjs, worker] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs" as string),
    ]);
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    if (asked !== this.#asked) return;
    const task = pdfjs.getDocument({ data, useWasm: false });
    const doc = await task.promise;
    if (asked !== this.#asked) return void task.destroy();
    this.#pdf = task;
    const count = Math.min(doc.numPages, PDF_PAGES);
    set({ as: "pdf", pages: count });
    await this.updateComplete;
    const holder = this.renderRoot.querySelector<HTMLElement>(".pdf");
    if (!holder) return;
    holder.replaceChildren();
    // A page is drawn when it comes near the screen.
    const draw = async (canvas: HTMLCanvasElement) => {
      const page = await doc.getPage(Number(canvas.dataset.page));
      const base = page.getViewport({ scale: 1 });
      const scale = ((holder.clientWidth || 600) / base.width) * window.devicePixelRatio;
      const viewport = page.getViewport({ scale });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const context = canvas.getContext("2d");
      if (context) await page.render({ canvas, canvasContext: context, viewport }).promise;
    };
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          seen.unobserve(entry.target);
          draw(entry.target as HTMLCanvasElement).catch(() => {});
        }
      },
      { root: holder, rootMargin: "400px" },
    );
    const first = await doc.getPage(1);
    const shape = first.getViewport({ scale: 1 });
    for (let page = 1; page <= count; page++) {
      const canvas = document.createElement("canvas");
      canvas.dataset.page = String(page);
      canvas.style.aspectRatio = `${shape.width} / ${shape.height}`;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${page} of ${doc.numPages}`);
      holder.append(canvas);
      seen.observe(canvas);
    }
  }

  /** Links in a document open through Croft, never in the view. */
  #follow(event: Event): void {
    const link = event
      .composedPath()
      .find((t): t is HTMLAnchorElement => t instanceof HTMLAnchorElement);
    if (link) event.preventDefault();
  }

  #body() {
    const shown = this.shown;
    switch (shown.as) {
      case "wait":
        return html`<p class="note">Loading…</p>`;
      case "image":
        return html`<img src=${shown.url} alt=${this.item?.name ?? ""} />`;
      case "video":
        return html`<video src=${shown.url} controls></video>`;
      case "audio":
        return html`<audio src=${shown.url} controls></audio>`;
      case "text":
        return html`<pre tabindex="0">${shown.text}</pre>
          ${shown.cut ? html`<p class="note">Only the first 1 MB is shown.</p>` : nothing}`;
      case "markdown": {
        const box = document.createElement("article");
        box.tabIndex = 0;
        // Safe: markdown-it escapes raw HTML (`html: false`) and refuses script addresses.
        box.innerHTML = markdown.render(shown.text);
        box.addEventListener("click", (e) => this.#follow(e));
        return box;
      }
      case "pdf":
        return html`<div class="pdf" tabindex="0"></div>`;
      default:
        return html`<div class="big" aria-hidden="true">
            ${this.item ? icon(this.item) : nothing}
          </div>
          ${shown.why ? html`<p class="note">${shown.why}</p>` : nothing}`;
    }
  }

  override render() {
    const item = this.item;
    if (!item) {
      const folder = this.folder;
      if (!folder) return html`<p class="note">Nothing selected</p>`;
      return html`<div class="body">
        <div class="big" aria-hidden="true">${symbol("folder")}</div>
        <p class="note">${folder.name}<br />${folder.count} ${folder.count === 1 ? "item" : "items"}</p>
      </div>`;
    }
    return html`<div class="body">${this.#body()}</div>
      ${
        this.details
          ? html`<dl>
              <dt>Name</dt>
              <dd>${item.name}</dd>
              ${
                item.kind === "folder"
                  ? nothing
                  : html`<dt>Size</dt>
                    <dd>${formatSize(item.size)}</dd>`
              }
              <dt>Modified</dt>
              <dd>${formatDate(item.modified)}</dd>
              ${
                item.tags?.length
                  ? html`<dt>Tags</dt>
                    <dd>${item.tags.join(", ")}</dd>`
                  : nothing
              }
            </dl>`
          : nothing
      }`;
  }

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      height: 100%;
      gap: 8px;
    }
    .body {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      justify-content: center;
    }
    img,
    video {
      max-width: 100%;
      max-height: 100%;
      min-height: 0;
      object-fit: contain;
      margin: auto;
    }
    pre,
    article,
    .pdf {
      flex: 1;
      min-height: 0;
      overflow: auto;
      margin: 0;
      padding: 8px;
      user-select: text;
    }
    pre {
      font: 12px/1.5 var(--camo-font-mono, ui-monospace, monospace);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    article {
      line-height: 1.55;
      overflow-wrap: anywhere;
    }
    article img {
      max-width: 100%;
    }
    article pre {
      flex: none;
      background: var(--camo-color-surface-container-high, Canvas);
      border-radius: 6px;
    }
    article table {
      border-collapse: collapse;
    }
    article td,
    article th {
      border: 1px solid var(--camo-color-outline-variant, GrayText);
      padding: 2px 8px;
    }
    .pdf canvas {
      display: block;
      width: 100%;
      margin-bottom: 8px;
      background: #fff;
    }
    .big {
      display: flex;
      justify-content: center;
      opacity: 0.75;
    }
    .big svg {
      width: 72px;
      height: 72px;
      fill: currentColor;
    }
    .note {
      text-align: center;
      opacity: 0.7;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 2px 10px;
      margin: 0;
      font-size: 12px;
    }
    dt {
      opacity: 0.6;
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
  `;
}
customElements.define("burrow-preview", BurrowPreview);

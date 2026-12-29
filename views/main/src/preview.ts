// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/**
 * One file, shown: used by the side panel, Quick Look and the gallery. Markdown keeps raw HTML
 * off, and PDF.js gets bytes and draws on canvases with no worker and no WebAssembly (spike S4).
 */
import { css, html, LitElement, nothing, type PropertyValues } from "lit";
import MarkdownIt from "markdown-it";

import { type Host, message } from "./host.js";
import "./media/player.js";
import { formatDate, formatSize, type Item, needsDecoder, previewKind } from "./model.js";
import {
  detailLines,
  FIT,
  type Fit,
  type Media,
  pan,
  wheelFactor,
  type Zoom,
  zoomAt,
} from "./zoom.js";

const TEXT_LIMIT = 1 << 20;
const PDF_LIMIT = 128 << 20;
const PDF_PAGES = 200;
/** A picture up to this size is loaded as it is, so zooming stays sharp. */
const ORIGINAL_LIMIT = 64 << 20;

const markdown = new MarkdownIt({ html: false, linkify: true });

type Shown =
  | { as: "wait" }
  | { as: "image"; url: string }
  | { as: "play" }
  | { as: "markdown" | "text"; text: string; cut: boolean }
  | { as: "pdf"; pages: number }
  | { as: "info"; why?: string };

export class BurrowPreview extends LitElement {
  static override properties = {
    item: { attribute: false },
    large: { type: Boolean },
    details: { type: Boolean },
    idle: { type: Boolean },
    shown: { state: true },
    media: { state: true },
    zoom: { state: true },
  };

  declare item: Item | undefined;
  declare host: Host;
  declare large: boolean;
  declare details: boolean;
  /** Video and sound are played by another preview. */
  declare idle: boolean;
  declare private shown: Shown;
  declare private media: Media | undefined;
  declare private zoom: Zoom;

  #asked = 0;
  #drag: { x: number; y: number } | undefined;
  #pinched = 1;
  #pdf: { destroy(): Promise<void> } | undefined;

  constructor() {
    super();
    this.large = false;
    this.details = true;
    this.idle = false;
    this.shown = { as: "wait" };
    this.zoom = FIT;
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
    this.zoom = FIT;
    this.media = undefined;
    const kind = previewKind(item);
    try {
      if (kind === "image" && needsDecoder(item.name)) {
        const made = await this.host.picture(item.uri, true, item.modified);
        if (asked !== this.#asked) return;
        if (!made) return set({ as: "info", why: "Burrow can't read this picture." });
        this.media = { width: made.width, height: made.height };
        return set({ as: "image", url: made.url });
      }
      if (kind === "image") {
        // The cache handles big and odd formats; the stream is the fallback.
        const url =
          (await this.host.image(item.uri, "carousel", item.modified)) ??
          (await this.host.streamUrl(item.uri));
        set(url ? { as: "image", url } : { as: "info" });
        if (url) await this.#original(item, asked, set);
        return;
      }
      // The player asks for what it needs itself.
      if (kind === "video" || kind === "audio") {
        set({ as: "play" });
        if (this.details) await this.#describe(item, asked);
        return;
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

  /**
   * The picture itself, once the webview has read it: it is sharp when zoomed and gives the
   * picture's size, turned the way it is shown. Without it the cached one stays.
   */
  async #original(item: Item, asked: number, set: (shown: Shown) => void): Promise<void> {
    if (item.size > ORIGINAL_LIMIT) return;
    const url = await this.host.streamUrl(item.uri);
    if (!url || asked !== this.#asked) return;
    const picture = new Image();
    picture.src = url;
    try {
      await picture.decode();
    } catch {
      return;
    }
    if (asked !== this.#asked || !picture.naturalWidth) return;
    this.media = { width: picture.naturalWidth, height: picture.naturalHeight };
    set({ as: "image", url });
  }

  async #describe(item: Item, asked: number): Promise<void> {
    const media = await this.host
      .call<Media>("burrow.media", { uri: item.uri })
      .catch(() => undefined);
    if (asked === this.#asked) this.media = media;
  }

  /** The picture as drawn at fit and the box around it. */
  #fit(): Fit | undefined {
    const box = this.renderRoot.querySelector<HTMLElement>(".picture");
    const picture = box?.querySelector("img");
    if (!box || !picture) return undefined;
    return {
      width: picture.offsetWidth,
      height: picture.offsetHeight,
      boxWidth: box.clientWidth,
      boxHeight: box.clientHeight,
    };
  }

  /** Zooms around a point of the window. */
  #zoomBy(factor: number, clientX: number, clientY: number): void {
    const fit = this.#fit();
    const box = this.renderRoot.querySelector(".picture")?.getBoundingClientRect();
    if (!fit || !box) return;
    const x = clientX - box.left - box.width / 2;
    const y = clientY - box.top - box.height / 2;
    this.zoom = zoomAt(this.zoom, factor, x, y, fit);
  }

  #wheel(event: WheelEvent): void {
    event.preventDefault();
    // A pinch is a wheel with Ctrl and small steps.
    this.#zoomBy(wheelFactor(event.deltaY * (event.ctrlKey ? 4 : 1)), event.clientX, event.clientY);
  }

  /** WebKit reports a trackpad pinch as gesture events instead. */
  #pinch(event: Event): void {
    event.preventDefault();
    const {
      scale = 1,
      clientX,
      clientY,
    } = event as Event &
      Partial<MouseEvent> & {
        scale?: number;
      };
    if (event.type === "gesturechange") {
      this.#zoomBy(scale / this.#pinched, clientX ?? 0, clientY ?? 0);
    }
    this.#pinched = scale;
  }

  /** `+` and `−` zoom the focused picture, `0` fits it. */
  #key(event: KeyboardEvent): void {
    const factor = { "+": 1.25, "=": 1.25, "-": 0.8 }[event.key];
    if (event.metaKey || event.ctrlKey || (!factor && event.key !== "0")) return;
    event.preventDefault();
    event.stopPropagation();
    const fit = this.#fit();
    this.zoom = factor && fit ? zoomAt(this.zoom, factor, 0, 0, fit) : FIT;
  }

  #press(event: PointerEvent): void {
    if (event.button !== 0 || this.zoom.scale === 1) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.#drag = { x: event.clientX, y: event.clientY };
  }

  #moved(event: PointerEvent): void {
    const from = this.#drag;
    const fit = from && this.#fit();
    if (!from || !fit) return;
    this.zoom = pan(this.zoom, event.clientX - from.x, event.clientY - from.y, fit);
    this.#drag = { x: event.clientX, y: event.clientY };
  }

  #picture(url: string) {
    const { scale, x, y } = this.zoom;
    const pinch = (e: Event) => this.#pinch(e);
    return html`<div
      class="picture ${scale > 1 ? "zoomed" : ""}"
      tabindex="0"
      role="group"
      aria-label="Picture, plus and minus zoom, zero fits"
      @keydown=${(e: KeyboardEvent) => this.#key(e)}
      @wheel=${(e: WheelEvent) => this.#wheel(e)}
      @gesturestart=${pinch}
      @gesturechange=${pinch}
      @pointerdown=${(e: PointerEvent) => this.#press(e)}
      @pointermove=${(e: PointerEvent) => this.#moved(e)}
      @pointerup=${() => (this.#drag = undefined)}
      @pointercancel=${() => (this.#drag = undefined)}
      @dblclick=${() => (this.zoom = FIT)}
    >
      <img
        src=${url}
        alt=${this.item?.name ?? ""}
        draggable="false"
        style="transform: translate(${x}px, ${y}px) scale(${scale})"
      />
    </div>`;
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
        return this.#picture(shown.url);
      case "play":
        return html`<burrow-player
          .host=${this.host}
          .item=${this.item}
          .idle=${this.idle}
        ></burrow-player>`;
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
            ${this.item?.kind === "folder" ? "📁" : "📄"}
          </div>
          ${shown.why ? html`<p class="note">${shown.why}</p>` : nothing}`;
    }
  }

  override render() {
    const item = this.item;
    if (!item) return html`<p class="note">Nothing selected</p>`;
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
              ${detailLines(this.media).map(
                ([name, value]) =>
                  html`<dt>${name}</dt>
                    <dd>${value}</dd>`,
              )}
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
    .picture {
      flex: 1;
      min-height: 0;
      overflow: hidden;
      display: grid;
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      place-items: center;
      touch-action: none;
    }
    .picture.zoomed {
      cursor: grab;
    }
    .picture img {
      max-width: 100%;
      max-height: 100%;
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
      font-size: 72px;
      text-align: center;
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

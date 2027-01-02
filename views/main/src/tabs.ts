// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

import { css, html, LitElement, nothing, type PropertyValues } from "lit";
/**
 * Burrow's tabs, drawn as Croft draws its project tabs: rounded tops, the active one flowing
 * into the toolbar, `▾` on it, and what doesn't fit moved into that menu.
 */
import { keyLabel, osOf } from "./menu.js";

import { fitTabs, matchTabs, type TabEntry, tabAt } from "./tabs-model.js";

const GAP = 2;
/** How far the pointer moves before a press on a tab becomes a drag. */
const SLOP = 5;

export class BurrowTabs extends LitElement {
  static override properties = {
    tabs: { attribute: false },
    active: { type: Number },
    shown: { state: true },
    query: { state: true },
  };

  static override styles = css`
    :host {
      display: flex;
      flex: none;
      align-items: flex-end;
      gap: 6px;
      height: 36px;
      padding: 0 8px 4px;
      box-sizing: border-box;
      position: relative;
      background: var(--camo-color-outline-variant, ButtonShadow);
      user-select: none;
    }
    /* The strip along the foot is the content the tab grows from. */
    :host::after {
      content: "";
      position: absolute;
      inset: auto 0 0;
      height: 4px;
      background: var(--camo-color-surface-container-high, ButtonFace);
    }
    .row {
      position: relative;
      display: flex;
      flex: 0 1 auto;
      min-width: 0;
      height: 28px;
      gap: ${GAP}px;
      overflow: hidden;
      padding: 0 8px;
    }
    .chip {
      position: relative;
      display: inline-flex;
      flex: none;
      align-items: center;
      border-radius: 8px 8px 0 0;
    }
    .chip:not([data-active]):hover {
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
    .chip[data-active] {
      background: var(--camo-color-surface-container-high, ButtonFace);
    }
    /* The curves where the active tab meets the strip. */
    .chip[data-active]::before,
    .chip[data-active]::after {
      content: "";
      position: absolute;
      bottom: 0;
      width: 8px;
      height: 8px;
    }
    .chip[data-active]::before {
      left: -8px;
      background: radial-gradient(
        circle at 0 0,
        transparent 8px,
        var(--camo-color-surface-container-high, ButtonFace) 8.5px
      );
    }
    .chip[data-active]::after {
      right: -8px;
      background: radial-gradient(
        circle at 100% 0,
        transparent 8px,
        var(--camo-color-surface-container-high, ButtonFace) 8.5px
      );
    }
    .chip[data-overflow] {
      position: absolute;
      visibility: hidden;
    }
    button {
      all: unset;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      height: 28px;
      cursor: pointer;
      white-space: nowrap;
    }
    button:focus-visible {
      outline: 2px solid var(--camo-color-primary, Highlight);
      outline-offset: -2px;
    }
    .tab {
      padding: 0 12px;
      border-radius: 8px 8px 0 0;
      font-size: 12px;
      max-width: 220px;
      overflow: hidden;
      text-overflow: ellipsis;
      display: inline-block;
      line-height: 28px;
    }
    .chip[data-active] .tab {
      padding-right: 4px;
    }
    .more,
    .add {
      width: 28px;
      justify-content: center;
      border-radius: 6px;
    }
    [popover] {
      position: fixed;
      inset: 40px auto auto 50%;
      translate: -50% 0;
      margin: 0;
      width: min(420px, 90vw);
      max-height: calc(100vh - 56px);
      overflow: auto;
      padding: 10px;
      box-sizing: border-box;
      border: 1px solid var(--camo-color-outline-variant, GrayText);
      border-radius: 12px;
      background: var(--camo-color-surface-container-high, ButtonFace);
      color: inherit;
    }
    input {
      width: 100%;
      box-sizing: border-box;
      font: inherit;
      color: inherit;
      background: var(--camo-color-surface, Canvas);
      border: 1px solid var(--camo-color-outline-variant, GrayText);
      border-radius: 8px;
      padding: 6px 10px;
    }
    h2 {
      margin: 12px 8px 4px;
      font-size: 11px;
      font-weight: 500;
      opacity: 0.7;
    }
    .item {
      display: block;
      width: 100%;
      height: auto;
      padding: 4px 8px;
      border-radius: 8px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .item:hover,
    .item[aria-current="true"] {
      background: color-mix(in srgb, currentColor 10%, transparent);
    }
    .item small {
      display: block;
      opacity: 0.7;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    hr {
      border: 0;
      border-top: 1px solid var(--camo-color-outline-variant, GrayText);
    }
    .item:disabled {
      opacity: 0.4;
    }
  `;

  declare tabs: readonly TabEntry[];
  declare active: number;
  declare private shown: ReadonlySet<number> | undefined;
  declare private query: string;

  #observer = new ResizeObserver(() => this.fit());
  #drag: { from: number; x: number; moved: boolean } | undefined;
  /** The click that ends a drag must not also activate the tab. */
  #swallow = false;

  constructor() {
    super();
    this.tabs = [];
    this.active = 0;
    this.query = "";
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#observer.observe(this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#observer.disconnect();
  }

  protected override updated(changed: PropertyValues): void {
    if (changed.has("tabs") || changed.has("active")) this.fit();
  }

  private chips(): HTMLElement[] {
    return [...this.renderRoot.querySelectorAll<HTMLElement>(".chip")];
  }

  private fit(): void {
    // The row's padding, the + button and the space beside it are not for tabs.
    const available = this.clientWidth - 16 - 28 - 6 - 16;
    const next = new Set(
      fitTabs(
        this.chips().map((chip) => chip.offsetWidth),
        available,
        this.active,
        GAP,
      ),
    );
    const same = this.shown?.size === next.size && [...next].every((i) => this.shown?.has(i));
    if (!same) this.shown = next;
  }

  private emit(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  private onArrows(event: KeyboardEvent): void {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const buttons = [
      ...this.renderRoot.querySelectorAll<HTMLElement>(".chip:not([data-overflow]) .tab"),
    ];
    const at = buttons.indexOf(event.composedPath()[0] as HTMLElement);
    if (at < 0) return;
    // The file list moves on arrows too; these are the tab bar's.
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === "ArrowRight" ? 1 : -1;
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  }

  // Pointer events, not HTML5 drag and drop: Tauri's file-drop handler blocks that on Windows.
  private dragStart(event: PointerEvent, from: number): void {
    this.#swallow = false;
    if (event.button !== 0) return;
    this.#drag = { from, x: event.clientX, moved: false };
    window.addEventListener("pointermove", this.#dragMove);
    window.addEventListener("pointerup", this.#dragEnd, { once: true });
  }

  #dragMove = (event: PointerEvent): void => {
    if (this.#drag && Math.abs(event.clientX - this.#drag.x) > SLOP) this.#drag.moved = true;
  };

  #dragEnd = (event: PointerEvent): void => {
    window.removeEventListener("pointermove", this.#dragMove);
    const drag = this.#drag;
    this.#drag = undefined;
    if (!drag?.moved) return;
    this.#swallow = true;
    const boxes = this.chips().map((chip) =>
      chip.hasAttribute("data-overflow") ? undefined : chip.getBoundingClientRect(),
    );
    const to = tabAt(boxes, event.clientX);
    if (to >= 0 && to !== drag.from) this.emit("tab-move", { from: drag.from, to });
  };

  private menu(): HTMLElement | null {
    return this.renderRoot.querySelector<HTMLElement>("[popover]");
  }

  private toggleMenu(): void {
    this.query = "";
    this.menu()?.togglePopover();
    this.renderRoot.querySelector<HTMLInputElement>("input")?.focus();
  }

  private pick(name: string, index: number): void {
    this.menu()?.hidePopover();
    this.emit(name, { index });
  }

  private chip(tab: TabEntry, i: number) {
    const active = i === this.active;
    return html`<span
      class="chip"
      ?data-active=${active}
      ?data-overflow=${this.shown !== undefined && !this.shown.has(i)}
      @pointerdown=${(e: PointerEvent) => this.dragStart(e, i)}
    >
      <button
        type="button"
        class="tab"
        role="tab"
        aria-selected=${active}
        title=${tab.where}
        @click=${() => {
          if (!this.#swallow) this.emit("tab-activate", { index: i });
          this.#swallow = false;
        }}
      >
        ${tab.title}
      </button>
      ${
        active
          ? html`<button type="button" class="more" aria-label="Tab menu" title="Tab menu" @click=${this.toggleMenu}>
              ▾
            </button>`
          : nothing
      }
    </span>`;
  }

  override render() {
    return html`<div class="row" role="tablist" @keydown=${this.onArrows}>
        ${this.tabs.map((tab, i) => this.chip(tab, i))}
      </div>
      <button
        type="button"
        class="add"
        aria-label="New tab"
        title="New tab (${keyLabel("⌘T", osOf(navigator.platform))})"
        @click=${() => this.emit("tab-new")}
      >
        ＋
      </button>
      <div
        popover="auto"
        role="dialog"
        aria-label="Tabs"
        @keydown=${(e: KeyboardEvent) => {
          // Escape still closes the menu; nothing else is for the window.
          e.stopPropagation();
        }}
      >
        <input
          type="search"
          placeholder="Find a tab"
          aria-label="Find a tab"
          .value=${this.query}
          @input=${(e: Event) => {
            this.query = (e.target as HTMLInputElement).value;
          }}
        />
        <h2>Open tabs</h2>
        ${matchTabs(this.tabs, this.query).map(
          (tab) => html`<button
            type="button"
            class="item"
            aria-current=${tab.index === this.active}
            @click=${() => this.pick("tab-activate", tab.index)}
          >
            ${tab.title}<small>${tab.where}</small>
          </button>`,
        )}
        <hr />
        <button
          type="button"
          class="item"
          ?disabled=${this.tabs.length < 2}
          @click=${() => this.pick("tab-close", this.active)}
        >
          Close tab
        </button>
      </div>`;
  }
}

customElements.define("burrow-tabs", BurrowTabs);

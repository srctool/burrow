// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The dialog that renames several entries together (FR-21). */
import { css, html, LitElement, nothing } from "lit";

import { type Host, message } from "./host.js";
import { BLANK, type Options, patternOf, type Row, verdict } from "./rename-model.js";
import { styles } from "./styles.js";

const WORDS = {
  ok: "",
  unchanged: "Unchanged",
  duplicate: "Duplicate",
  taken: "Taken",
  invalid: "Invalid",
};

export class BurrowRename extends LitElement {
  static override styles = [
    styles,
    css`
      /* The shared sheet styles the whole view's host; this element is only its overlay. */
      :host {
        display: contents;
      }
      .sheet {
        width: min(720px, 94vw);
        max-height: 90vh;
      }
      .fields {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .fields input[type="text"] {
        flex: 1;
        min-width: 140px;
      }
      .fields input[type="number"] {
        width: 5em;
      }
      .rows {
        overflow: auto;
        min-height: 120px;
        flex: 1;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      th,
      td {
        text-align: left;
        padding: 2px 6px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      th:last-child {
        width: 6.5em;
      }
      tr.unchanged {
        opacity: 0.6;
      }
      tr.duplicate,
      tr.taken,
      tr.invalid {
        color: var(--camo-color-danger, #c62828);
      }
      .foot {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .foot span {
        flex: 1;
      }
    `,
  ];
  static override properties = {
    uris: { attribute: false },
    options: { state: true },
    rows: { state: true },
    error: { state: true },
    stale: { state: true },
  };

  declare uris: string[];
  declare host: Host;
  declare private options: Options;
  declare private rows: Row[];
  declare private error: string;
  /** The table is behind the options. */
  declare private stale: boolean;

  #asked = 0;

  constructor() {
    super();
    this.uris = [];
    this.options = { ...BLANK };
    this.rows = [];
    this.error = "";
    this.stale = true;
  }

  protected override firstUpdated(): void {
    this.renderRoot.querySelector<HTMLInputElement>("input[name=find]")?.focus();
    void this.#preview();
  }

  async #preview(): Promise<void> {
    const asked = ++this.#asked;
    this.stale = true;
    try {
      const made = await this.host.call<{ rows: Row[] }>("burrow.rename.preview", {
        uris: this.uris,
        pattern: patternOf(this.options),
      });
      if (asked !== this.#asked) return;
      this.rows = made.rows;
      this.error = "";
      this.stale = false;
    } catch (error) {
      if (asked === this.#asked) this.error = message(error);
    }
  }

  #set(name: keyof Options, value: string | boolean): void {
    this.options = { ...this.options, [name]: value };
    void this.#preview();
  }

  #text(name: "find" | "replace" | "separator", label: string) {
    return html`<input
      type="text"
      name=${name}
      aria-label=${label}
      placeholder=${label}
      autocomplete="off"
      spellcheck="false"
      .value=${this.options[name]}
      @input=${(e: Event) => this.#set(name, (e.target as HTMLInputElement).value)}
    />`;
  }

  #count(name: "start" | "step" | "digits", label: string) {
    return html`<label
      >${label}
      <input
        type="number"
        min="0"
        .value=${this.options[name]}
        @input=${(e: Event) => this.#set(name, (e.target as HTMLInputElement).value)}
    /></label>`;
  }

  #check(name: "regex" | "matchCase" | "extension" | "numbering", label: string) {
    return html`<label
      ><input
        type="checkbox"
        .checked=${this.options[name]}
        @change=${(e: Event) => this.#set(name, (e.target as HTMLInputElement).checked)}
      />
      ${label}</label
    >`;
  }

  #emit(name: "rename" | "close", detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  override render() {
    const { ready, summary } = verdict(this.rows);
    const why = this.rows.find((r) => r.message)?.message;
    return html`<div class="overlay">
      <form
        class="sheet"
        role="dialog"
        aria-label="Rename ${this.uris.length} items"
        @submit=${(e: Event) => {
          e.preventDefault();
          if (ready && !this.stale) this.#emit("rename", patternOf(this.options));
        }}
      >
        <strong>Rename ${this.uris.length} items</strong>
        <div class="fields">
          ${this.#text("find", "Find")} ${this.#text("replace", "Replace with")}
        </div>
        <div class="fields">
          ${this.#check("regex", "Regular expression")} ${this.#check("matchCase", "Match case")}
          ${this.#check("extension", "Include extension")} ${this.#check("numbering", "Number them")}
        </div>
        ${
          this.options.numbering
            ? html`<div class="fields">
                <select
                  aria-label="Where the number goes"
                  @change=${(e: Event) =>
                    this.#set("prefix", (e.target as HTMLSelectElement).value === "prefix")}
                >
                  <option value="suffix">After the name</option>
                  <option value="prefix">Before the name</option>
                </select>
                ${this.#count("start", "Start")} ${this.#count("step", "Step")}
                ${this.#count("digits", "Digits")} ${this.#text("separator", "Separator")}
              </div>`
            : nothing
        }
        <div class="rows">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>New name</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${this.rows.map(
                (row) => html`<tr class=${row.status}>
                  <td title=${row.name}>${row.name}</td>
                  <td title=${row.newName}>${row.newName}</td>
                  <td>${WORDS[row.status]}</td>
                </tr>`,
              )}
            </tbody>
          </table>
        </div>
        <div class="foot">
          <span role="status">${this.error || why || summary}</span>
          <button type="button" @click=${() => this.#emit("close")}>Cancel</button>
          <button type="submit" ?disabled=${!ready || this.stale}>Rename</button>
        </div>
      </form>
    </div>`;
  }
}

customElements.define("burrow-rename", BurrowRename);

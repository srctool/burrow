// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** A media folder's subfolders with their counts, as Bloom shows them (FR-38). */
import { css, html, nothing, type TemplateResult } from "lit";

import { symbol } from "./icons.js";
import type { FolderNode } from "./sections.js";

export interface Tree {
  /** The media folder itself: its name, and every picture and video in it. */
  name: string;
  total: number;
  nodes: FolderNode[];
  /** The folders showing their subfolders; all start closed. */
  open: ReadonlySet<string>;
  /** The chosen folder; none is the whole of it. */
  at: string | undefined;
  toggle: (uri: string) => void;
  choose: (uri: string | undefined) => void;
  /** The menu of a folder below the media folder; the folder itself has none. */
  menu: (uri: string, x: number, y: number) => void;
}

export function folderTreeView(tree: Tree): TemplateResult {
  const row = (name: string, count: number, uri: string | undefined, depth: number) => html`<button
    class="choose"
    style="padding-left:${depth * 12 + 4}px"
    title=${name}
    aria-current=${tree.at === uri ? "true" : "false"}
    data-folder=${uri ?? nothing}
    @contextmenu=${(e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (uri) tree.menu(uri, e.clientX, e.clientY);
    }}
    @click=${() => tree.choose(uri)}
  >
    <span class="name">${symbol("folder")} ${name}</span><span class="count">${count}</span>
  </button>`;
  const node = (n: FolderNode, depth: number): TemplateResult => {
    const open = tree.open.has(n.uri);
    return html`<li>
      <div class="folder">
        ${
          n.children.length
            ? html`<button
                class="toggle"
                style="left:${depth * 12}px"
                aria-label="${open ? "Collapse" : "Expand"} ${n.name}"
                aria-expanded=${open}
                @click=${() => tree.toggle(n.uri)}
              >
                ${symbol(open ? "expandMore" : "chevronRight")}
              </button>`
            : nothing
        }
        ${row(n.name, n.count, n.uri, depth + 1)}
      </div>
      ${open ? html`<ul>${n.children.map((child) => node(child, depth + 1))}</ul>` : nothing}
    </li>`;
  };
  return html`<div class="folders" role="navigation" aria-label="Folders">
    <ul>
      <li><div class="folder">${row(tree.name, tree.total, undefined, 0)}</div></li>
      ${tree.nodes.map((n) => node(n, 0))}
    </ul>
  </div>`;
}

export const folderTreeStyles = css`
  .media {
    flex: 1;
    display: flex;
    min-height: 0;
  }
  .media > .shown {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .folders {
    width: 200px;
    flex: none;
    overflow: auto;
    padding: 4px;
    border-right: 1px solid var(--camo-color-outline-variant, GrayText);
  }
  .folders ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .folder {
    position: relative;
    display: flex;
  }
  .folders button {
    border: 0;
    background: none;
  }
  .folders .choose {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 6px;
  }
  .folders .choose[aria-current="true"] {
    background: var(--camo-color-surface-container-high, ButtonFace);
  }
  .folders .name {
    flex: 1;
    min-width: 0;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .folders .count {
    opacity: 0.6;
  }
  .folders .toggle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 16px;
    padding: 0;
    display: flex;
    align-items: center;
  }
  .folders .symbol svg {
    width: 16px;
    height: 16px;
    vertical-align: -3px;
  }
`;

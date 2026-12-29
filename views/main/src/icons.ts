// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The toolbar's pictures: Material Symbols, the set Croft draws its own buttons with. */

import arrowBack from "@material-symbols/svg-400/outlined/arrow_back.svg?raw";
import arrowForward from "@material-symbols/svg-400/outlined/arrow_forward.svg?raw";
import arrowUp from "@material-symbols/svg-400/outlined/arrow_upward.svg?raw";
import newFolder from "@material-symbols/svg-400/outlined/create_new_folder.svg?raw";
import grid from "@material-symbols/svg-400/outlined/grid_view.svg?raw";
import redo from "@material-symbols/svg-400/outlined/redo.svg?raw";
import preview from "@material-symbols/svg-400/outlined/right_panel_open.svg?raw";
import undo from "@material-symbols/svg-400/outlined/undo.svg?raw";
import gallery from "@material-symbols/svg-400/outlined/view_carousel.svg?raw";
import columns from "@material-symbols/svg-400/outlined/view_column.svg?raw";
import list from "@material-symbols/svg-400/outlined/view_list.svg?raw";
import hidden from "@material-symbols/svg-400/outlined/visibility.svg?raw";
import { html, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

const ICONS = {
  arrowBack,
  arrowForward,
  arrowUp,
  columns,
  gallery,
  grid,
  hidden,
  list,
  newFolder,
  preview,
  redo,
  undo,
};

/** One picture. The button around it carries the name. */
export function symbol(name: keyof typeof ICONS): TemplateResult {
  // The text is the package's own file, bundled at build time.
  return html`<span class="symbol" aria-hidden="true">${unsafeHTML(ICONS[name])}</span>`;
}

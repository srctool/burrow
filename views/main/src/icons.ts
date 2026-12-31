// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Burrow's pictures: Material Symbols, the set Croft draws its own buttons with. */

import arrowBack from "@material-symbols/svg-300/outlined/arrow_back.svg?raw";
import arrowForward from "@material-symbols/svg-300/outlined/arrow_forward.svg?raw";
import arrowUp from "@material-symbols/svg-300/outlined/arrow_upward.svg?raw";
import chevronRight from "@material-symbols/svg-300/outlined/chevron_right.svg?raw";
import glyphCloud from "@material-symbols/svg-300/outlined/cloud.svg?raw";
import newFolder from "@material-symbols/svg-300/outlined/create_new_folder.svg?raw";
import glyphDocument from "@material-symbols/svg-300/outlined/description.svg?raw";
import eject from "@material-symbols/svg-300/outlined/eject.svg?raw";
import glyphFolder from "@material-symbols/svg-300/outlined/folder.svg?raw";
import glyphZip from "@material-symbols/svg-300/outlined/folder_zip.svg?raw";
import grid from "@material-symbols/svg-300/outlined/grid_view.svg?raw";
import glyphDisk from "@material-symbols/svg-300/outlined/hard_drive.svg?raw";
import glyphHome from "@material-symbols/svg-300/outlined/home.svg?raw";
import glyphImage from "@material-symbols/svg-300/outlined/image.svg?raw";
import expandMore from "@material-symbols/svg-300/outlined/keyboard_arrow_down.svg?raw";
import glyphVideo from "@material-symbols/svg-300/outlined/movie.svg?raw";
import glyphAudio from "@material-symbols/svg-300/outlined/music_note.svg?raw";
import glyphPdf from "@material-symbols/svg-300/outlined/picture_as_pdf.svg?raw";
import redo from "@material-symbols/svg-300/outlined/redo.svg?raw";
import preview from "@material-symbols/svg-300/outlined/right_panel_open.svg?raw";
import undo from "@material-symbols/svg-300/outlined/undo.svg?raw";
import gallery from "@material-symbols/svg-300/outlined/view_carousel.svg?raw";
import columns from "@material-symbols/svg-300/outlined/view_column.svg?raw";
import list from "@material-symbols/svg-300/outlined/view_list.svg?raw";
import hidden from "@material-symbols/svg-300/outlined/visibility.svg?raw";
import { html, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

const ICONS = {
  cloud: glyphCloud,
  document: glyphDocument,
  folder: glyphFolder,
  zip: glyphZip,
  disk: glyphDisk,
  home: glyphHome,
  image: glyphImage,
  video: glyphVideo,
  audio: glyphAudio,
  pdf: glyphPdf,
  arrowBack,
  arrowForward,
  arrowUp,
  chevronRight,
  eject,
  expandMore,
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

/** One picture. What is around it carries the name. */
export type Glyph = keyof typeof ICONS;

export function symbol(name: Glyph): TemplateResult {
  // The text is the package's own file, bundled at build time.
  return html`<span class="symbol" aria-hidden="true">${unsafeHTML(ICONS[name])}</span>`;
}

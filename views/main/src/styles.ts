// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** Colours come from Croft's theme (ADR-37), with system colours as the fallback. */
import { css } from "lit";

export const styles = css`
  :host {
    display: flex;
    flex-direction: column;
    height: 100vh;
    color: var(--camo-color-on-surface, CanvasText);
    background: var(--camo-color-surface, Canvas);
    font: 13px/1.4 var(--camo-font-sans, system-ui, sans-serif);
    user-select: none;
  }
  button,
  input,
  select {
    font: inherit;
    color: inherit;
    background: var(--camo-color-surface-container-high, ButtonFace);
    border: 1px solid var(--camo-color-outline-variant, GrayText);
    border-radius: 6px;
    padding: 2px 8px;
  }
  button:disabled {
    opacity: 0.4;
  }
  button[aria-pressed="true"],
  .selected {
    background: var(--camo-color-primary, Highlight);
    color: var(--camo-color-on-primary, HighlightText);
  }
  :focus-visible {
    outline: 2px solid var(--camo-color-primary, Highlight);
    outline-offset: -2px;
  }
  .tool {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 32px;
    min-width: 32px;
    padding: 0 6px;
  }
  .tool.wide {
    padding: 0 10px;
  }
  .symbol {
    display: inline-flex;
  }
  .symbol svg {
    width: 20px;
    height: 20px;
    fill: currentColor;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--camo-color-outline-variant, GrayText);
  }
  /* The colour of the active tab, which flows into this. */
  .tools {
    background: var(--camo-color-surface-container-high, ButtonFace);
  }
  .crumbs {
    flex: 1;
    display: flex;
    overflow: hidden;
    white-space: nowrap;
  }
  .crumbs button {
    border: 0;
    background: none;
    padding: 2px 4px;
  }
  .main {
    flex: 1;
    display: flex;
    min-height: 0;
  }
  nav {
    width: 180px;
    flex: none;
    overflow: auto;
    padding: 8px;
    box-sizing: border-box;
  }
  nav h2 {
    font-size: 11px;
    opacity: 0.6;
    margin: 8px 0 4px;
    text-transform: uppercase;
  }
  nav button {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  nav .disk {
    display: flex;
    align-items: center;
  }
  nav .disk button {
    min-width: 0;
  }
  nav .disk .eject {
    width: auto;
    flex: none;
    opacity: 0.6;
  }
  .content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    /* Room to right-click the folder itself when it is full. */
    padding-bottom: 24px;
  }
  lit-virtualizer {
    flex: 1;
    min-height: 0;
  }
  .row {
    display: grid;
    grid-template-columns: var(
      --columns,
      minmax(140px, 1fr) minmax(0, 90px) minmax(0, 140px) minmax(0, 180px)
    );
    gap: 8px;
    width: 100%;
    box-sizing: border-box;
    padding: 3px 10px;
    align-items: center;
    cursor: default;
  }
  .row > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row[role="option"]:hover:not(.selected) {
    background: var(--camo-color-surface-container-high, ButtonFace);
  }
  .row .symbol,
  nav .symbol {
    vertical-align: -4px;
    opacity: 0.75;
  }
  .row .symbol svg,
  nav .symbol svg {
    width: 17px;
    height: 17px;
  }
  .row.head > .cell {
    /* Its drag line sits outside it. */
    overflow: visible;
    position: relative;
    display: flex;
    min-width: 0;
  }
  .head .cell button {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  /* On the line between two headers, above the header that follows. */
  .grip {
    position: absolute;
    z-index: 1;
    top: -3px;
    bottom: -3px;
    right: -8px;
    width: 9px;
    touch-action: none;
    cursor: col-resize;
    background: linear-gradient(
      to right,
      transparent 4px,
      var(--camo-color-outline-variant, GrayText) 4px,
      var(--camo-color-outline-variant, GrayText) 5px,
      transparent 5px
    );
  }
  .head button {
    border: 0;
    background: none;
    text-align: left;
    padding: 0;
    opacity: 0.7;
  }
  .section {
    width: 100%;
    box-sizing: border-box;
    margin: 0;
    padding: 10px 16px 4px;
    font-size: 13px;
  }
  .section span {
    opacity: 0.6;
    font-weight: 400;
  }
  .tiles {
    display: flex;
    width: 100%;
    padding: 0 8px;
    box-sizing: border-box;
    gap: 8px;
  }
  .tile {
    width: 112px;
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 6px 0;
    border-radius: 8px;
  }
  .tile > span {
    max-width: 104px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 2px;
  }
  .columns {
    flex: 1;
    display: flex;
    overflow-x: auto;
    min-height: 0;
  }
  .column {
    width: 220px;
    flex: none;
    overflow-y: auto;
    border-right: 1px solid var(--camo-color-outline-variant, GrayText);
  }
  .column .row {
    grid-template-columns: 18px minmax(0, 1fr);
    gap: 6px;
  }
  .column .trail {
    background: var(--camo-color-surface-container-high, ButtonFace);
  }
  .gallery {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .gallery burrow-preview {
    flex: 1;
    min-height: 0;
  }
  .strip {
    display: flex;
    height: 102px;
    /* The virtualizer gives itself a 150px minimum, inline, which left a gap under the tiles. */
    min-height: 102px !important;
    flex: none;
    scrollbar-width: thin;
  }
  .strip .tile {
    width: 80px;
    --thumb: 64px;
    margin-right: 4px;
  }
  .split {
    width: 5px;
    touch-action: none;
    flex: none;
    cursor: col-resize;
    background: var(--camo-color-outline-variant, GrayText);
    opacity: 0.5;
  }
  aside {
    flex: none;
    padding: 8px;
    min-width: 0;
    box-sizing: border-box;
  }
  .empty {
    margin: auto;
    opacity: 0.7;
    text-align: center;
    padding: 16px;
  }
  .status {
    padding: 2px 10px;
    font-size: 12px;
    opacity: 0.7;
    border-top: 1px solid var(--camo-color-outline-variant, GrayText);
  }
  .overlay {
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 50%);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10;
  }
  .sheet {
    background: var(--camo-color-surface, Canvas);
    border: 1px solid var(--camo-color-outline-variant, GrayText);
    border-radius: 12px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .quick {
    width: 90vw;
    height: 90vh;
  }
  .quick burrow-preview {
    flex: 1;
    min-height: 0;
  }
  .quick header {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .quick header strong {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

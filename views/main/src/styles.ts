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
  .bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--camo-color-outline-variant, GrayText);
  }
  .tabs {
    overflow-x: auto;
  }
  .tab {
    display: flex;
    align-items: center;
    border-radius: 6px;
    border: 1px solid var(--camo-color-outline-variant, GrayText);
    white-space: nowrap;
  }
  .tab button {
    border: 0;
    background: none;
  }
  .tab.on {
    background: var(--camo-color-surface-container-high, ButtonFace);
    font-weight: 600;
  }
  /* A narrow window wraps the buttons rather than hide where you are. */
  .bar[role="toolbar"] {
    flex-wrap: wrap;
  }
  .crumbs {
    flex: 1;
    min-width: 140px;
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
    position: relative;
    flex: 1;
    display: flex;
    min-height: 0;
  }
  nav {
    width: 160px;
    flex: none;
    overflow: auto;
    padding: 8px;
    border-right: 1px solid var(--camo-color-outline-variant, GrayText);
  }
  .place {
    display: flex;
  }
  nav .place .close {
    width: auto;
    flex: none;
  }
  .peek {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 5;
    overflow: auto;
    padding: 8px;
    background: var(--camo-color-surface-container-high, Canvas);
    border-right: 1px solid var(--camo-color-outline-variant, GrayText);
    box-shadow: 4px 0 16px rgb(0 0 0 / 30%);
  }
  nav h2,
  .peek h2 {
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
  .content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .panes {
    flex: 1;
    display: flex;
    min-height: 0;
  }
  .pane {
    container-type: inline-size;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    border: 2px solid transparent;
  }
  .pane + .pane {
    border-left-color: var(--camo-color-outline-variant, GrayText);
  }
  .pane.on {
    border-color: var(--camo-color-primary, Highlight);
  }
  .pane-name {
    padding: 2px 10px;
    font-size: 12px;
    opacity: 0.7;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pane .row {
    grid-template-columns: minmax(120px, 1fr) minmax(0, 70px) minmax(0, 50px) minmax(0, 130px);
  }
  .pane .column .row {
    grid-template-columns: 18px minmax(0, 1fr);
  }
  /* A narrow side keeps the name and size. */
  @container (max-width: 420px) {
    .pane .row {
      grid-template-columns: minmax(0, 1fr) 70px;
    }
    .pane .row > :nth-child(n + 3) {
      display: none;
    }
    .pane .column .row {
      grid-template-columns: 18px minmax(0, 1fr);
    }
  }
  lit-virtualizer {
    flex: 1;
    min-height: 0;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(140px, 1fr) minmax(0, 90px) minmax(0, 80px) minmax(0, 180px);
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
  .head button {
    border: 0;
    background: none;
    text-align: left;
    padding: 0;
    opacity: 0.7;
  }
  .section {
    display: flex;
    width: 100%;
    gap: 8px;
    border: 0;
    background: none;
    text-align: left;
    font-weight: 600;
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
    width: var(--tile, 112px);
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 6px 0;
    border-radius: 8px;
  }
  .tile > span {
    max-width: calc(var(--tile, 112px) - 8px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 2px;
  }
  .tile-size {
    width: 90px;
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
    height: 92px;
    flex: none;
  }
  .strip .tile {
    width: 80px;
    --thumb: 64px;
    margin-right: 4px;
  }
  .split {
    width: 5px;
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
  .quick.full {
    box-sizing: border-box;
    width: 100vw;
    height: 100vh;
    border: 0;
    border-radius: 0;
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

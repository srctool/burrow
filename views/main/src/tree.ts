// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The folder tree (FR-26), built from the sidecar's flat list of folders. */
import { collator, parentOf } from "./model.js";

export interface Folder {
  uri: string;
  name: string;
  /** Files directly in it. */
  files: number;
}

export interface FolderNode {
  uri: string;
  name: string;
  /** Files in it and below it. */
  count: number;
  children: FolderNode[];
}

/** `folders` come nearest first, so a folder's parent is always before it. */
export function folderTree(root: string, name: string, folders: readonly Folder[]): FolderNode {
  const top: FolderNode = { uri: root, name, count: 0, children: [] };
  const known = new Map([[root, top]]);
  const above = new Map<FolderNode, FolderNode>();
  for (const folder of [...folders].sort((a, b) => a.uri.length - b.uri.length)) {
    let node = known.get(folder.uri);
    if (!node) {
      const parent = known.get(parentOf(folder.uri, [root]) ?? "");
      if (!parent) continue;
      node = { uri: folder.uri, name: folder.name, count: 0, children: [] };
      known.set(folder.uri, node);
      parent.children.push(node);
      above.set(node, parent);
    }
    for (let at: FolderNode | undefined = node; at; at = above.get(at)) at.count += folder.files;
  }
  for (const node of known.values()) {
    node.children.sort((a, b) => collator.compare(a.name, b.name));
  }
  return top;
}

export interface Row {
  node: FolderNode;
  depth: number;
  open: boolean;
}

/** The rows on screen: the top folder is always open. */
export function rows(top: FolderNode, open: ReadonlySet<string>, depth = 0): Row[] {
  const shown = depth === 0 || open.has(top.uri);
  return [
    { node: top, depth, open: shown },
    ...(shown ? top.children.flatMap((child) => rows(child, open, depth + 1)) : []),
  ];
}

/** The folders between the root and `uri`, the ones to open so that it shows. */
export function ancestors(root: string, uri: string): string[] {
  const found: string[] = [];
  for (let at = parentOf(uri, [root]); at && at !== root; at = parentOf(at, [root])) {
    found.unshift(at);
  }
  return found;
}

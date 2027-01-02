// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/** The sidebar of a general field, with no DOM and no host. */
export { clampSidebar } from "./model.js";

export interface Place {
  name: string;
  /** The `file://` address Croft opens it by. */
  file: string;
  /** Its address in Burrow, once it is inside an opened folder. */
  uri?: string;
  /** The person's own home folder. */
  home?: boolean;
  /** A disk that can be ejected. */
  eject?: boolean;
}

export interface Places {
  favourites: Place[];
  cloud: Place[];
  disks: Place[];
}

const holds = (place: string, uri: string): boolean =>
  uri === place || uri.startsWith(place.endsWith("/") ? place : `${place}/`);

/** The `file` of the nearest place that holds `uri`. */
export function currentPlace(places: Places, uri: string): string | undefined {
  let best: Place | undefined;
  for (const place of [...places.favourites, ...places.cloud, ...places.disks]) {
    if (place.uri && holds(place.uri, uri) && place.uri.length > (best?.uri?.length ?? 0)) {
      best = place;
    }
  }
  return best?.file;
}

/** Opened folders that no place stands for, such as a start folder outside home. */
export function otherRoots<R extends { uri: string }>(places: Places, roots: readonly R[]): R[] {
  const all = [...places.favourites, ...places.cloud, ...places.disks];
  return roots.filter((root) => !all.some((place) => place.uri && holds(place.uri, root.uri)));
}

/** Where the path of `uri` is shown from: its cloud folder, or else its root. */
export function pathBase<R extends { uri: string; name: string }>(
  places: Places | undefined,
  root: R,
  uri: string,
): { uri: string; name: string } {
  const cloud = places?.cloud.find((place) => place.uri && holds(place.uri, uri));
  return cloud?.uri ? { uri: cloud.uri, name: cloud.name } : root;
}

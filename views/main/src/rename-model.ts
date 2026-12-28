// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

export interface Row {
  name: string;
  newName: string;
  status: "ok" | "unchanged" | "duplicate" | "taken" | "invalid";
  message: string | null;
}

export const BLANK = {
  find: "",
  replace: "",
  regex: false,
  matchCase: false,
  extension: false,
  numbering: false,
  prefix: false,
  start: "1",
  step: "1",
  digits: "1",
  separator: "_",
};

export type Options = typeof BLANK;

/** What the sidecar is asked to do. */
export function patternOf(options: Options) {
  const count = (text: string, otherwise: number) => {
    const value = Number.parseInt(text, 10);
    return value >= 0 ? value : otherwise;
  };
  return {
    find: options.find,
    replace: options.replace,
    regex: options.regex,
    matchCase: options.matchCase,
    extension: options.extension,
    number: options.numbering
      ? {
          prefix: options.prefix,
          start: count(options.start, 1),
          step: count(options.step, 1),
          digits: count(options.digits, 1),
          separator: options.separator,
        }
      : null,
  };
}

/** Whether the batch may be renamed, and the line that says why. */
export function verdict(rows: Row[]): { ready: boolean; summary: string } {
  const count = (status: Row["status"]) => rows.filter((r) => r.status === status).length;
  const changing = count("ok");
  const bad = rows.length - changing - count("unchanged");
  if (bad) {
    return { ready: false, summary: `${bad} ${bad === 1 ? "name" : "names"} can't be used` };
  }
  if (!changing) return { ready: false, summary: "No name changes" };
  return { ready: true, summary: `${changing} of ${rows.length} names change` };
}

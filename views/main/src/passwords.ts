// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/**
 * Archive passwords the user asked to keep, in Croft's `secrets` (the OS keychain). A sprout
 * declares its secrets' names, so there is one, holding them all under a hash of each address.
 */

export interface Secrets {
  request<T = unknown>(method: string, params?: unknown): Promise<T>;
}

const SECRET = "archive-passwords";
/** Windows keeps about 1,200 characters in one entry; the oldest passwords make room. */
const MOST = 1200;
const INSIDE = /^(.*?\.(?:zip|7z|rar|tar|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz|txz))(?:\/|$)/i;

export const inArchive = (uri: string): boolean => INSIDE.test(uri);

/** The archive's own address, for any address in it. */
export const archiveOf = (uri: string): string => INSIDE.exec(uri)?.[1] ?? uri;

/** FNV-1a, 64 bit. A clash only offers a password that the check then refuses. */
function keyOf(uri: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(archiveOf(uri))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(36);
}

async function read(host: Secrets): Promise<[string, string][]> {
  const { value } = await host.request<{ value: string | null }>("secrets.get", { name: SECRET });
  try {
    const kept: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(kept) ? (kept as [string, string][]) : [];
  } catch {
    return [];
  }
}

async function write(host: Secrets, kept: [string, string][]): Promise<void> {
  while (kept.length && JSON.stringify(kept).length > MOST) kept.shift();
  await host.request("secrets.set", { name: SECRET, value: JSON.stringify(kept) });
}

export async function remembered(host: Secrets, uri: string): Promise<string | undefined> {
  const key = keyOf(uri);
  try {
    return (await read(host)).find(([k]) => k === key)?.[1];
  } catch {
    return undefined;
  }
}

/** Without a keychain the password just isn't kept. */
export async function remember(host: Secrets, uri: string, password: string): Promise<void> {
  const key = keyOf(uri);
  try {
    const kept = (await read(host)).filter(([k]) => k !== key);
    await write(host, [...kept, [key, password]]);
  } catch {}
}

export async function forget(host: Secrets, uri: string): Promise<void> {
  const key = keyOf(uri);
  try {
    const kept = await read(host);
    if (kept.some(([k]) => k === key)) {
      await write(
        host,
        kept.filter(([k]) => k !== key),
      );
    }
  } catch {}
}

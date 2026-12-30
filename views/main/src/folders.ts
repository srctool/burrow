// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

/**
 * Folders in a general field (Croft 0.10): there are no projects to browse, so Burrow opens
 * folders itself. Each becomes a hidden project of Burrow's. It starts in the home folder, or the one
 * set in Croft's Settings; the sidebar opens the rest. With the whole-computer
 * permission, accepted at install, Croft asks about none of them; if it was taken back, about each once.
 */
type Request = <T>(method: string, params?: unknown) => Promise<T>;

/** Croft's code for a user who said no. */
const REFUSED = -32000;

export async function isGeneral(request: Request): Promise<boolean> {
  try {
    return (await request<{ mode: string }>("fields.current")).mode === "general";
  } catch {
    return false;
  }
}

/** Opens a place as a hidden project of Burrow's. `false` when the user said no. */
export async function openPlace(request: Request, file: string): Promise<boolean> {
  try {
    await request("projects.open", { uri: file });
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === REFUSED) return false;
    throw error;
  }
}

/** Croft's codes for a folder that isn't there, and an address it can't read. */
const UNUSABLE = [-32002, -32602];

/** The folder a general field shows without being asked, as a Finder window does. */
export class Home {
  #tried = false;

  constructor(
    private request: Request,
    private sidecar: Request,
  ) {}

  /** Asks once more, after a no. */
  again(): Promise<boolean> {
    this.#tried = false;
    return this.first(true, 0);
  }

  /**
   * Opens it when a general field has nothing open, once: a no is not asked about again unasked.
   * `false` leaves the field as it was, also when the user says no.
   */
  async first(general: boolean, open: number): Promise<boolean> {
    if (this.#tried) return false;
    this.#tried = true;
    if (!general || open > 0) return false;
    try {
      const set = await this.setting();
      if (set) {
        try {
          await this.show({ path: set });
          return true;
        } catch (error) {
          // A folder that is gone gives way to home; a "no" is not asked again about another.
          if (!UNUSABLE.includes((error as { code?: number }).code ?? 0)) throw error;
        }
      }
      await this.show({});
      return true;
    } catch (error) {
      console.warn("The start folder was not opened.", error);
      return false;
    }
  }

  /** The folder set in Croft's Settings, or nothing. */
  private async setting(): Promise<string> {
    try {
      const { value } = await this.request<{ value: unknown }>("settings.get", {
        key: "startFolder",
      });
      return typeof value === "string" ? value : "";
    } catch {
      return "";
    }
  }

  private async show(folder: { path?: string }): Promise<void> {
    const { uri } = await this.sidecar<{ uri: string }>("burrow.home", folder);
    await this.request("projects.open", { uri });
  }
}

/** The project of a root's address, `croft://<device>/<project>/`. */
export const projectOf = (root: string): string => new URL(root).pathname.split("/")[1] ?? "";

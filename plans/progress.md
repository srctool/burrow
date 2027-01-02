# Progress

- 2026-12-25 M0 approved. macOS spike runs done (`M0-results.md`). Repository and board approved by Wiki.

## Rulings

- Ruling: spikes are one task and one pull request — there was no remote when they were written — cost if wrong: one PR covers eight spikes.
- 2026-12-25 PR #10 green on macOS, Windows and Linux; results in `M0-results.md`.
- 2026-12-26 Wiki approved: squash-merge PR #10 into `milestone/m0`; later task PRs squash-merge into their milestone branch when CI is green. `develop`, `main` and releases still need Wiki's yes.

## First release on autopilot (Wiki, 2026-12-26)

- Approved until the first GitHub release: task PRs, milestones into `develop`, `develop` into `main`, tag, publish. Croft needs are approved and Croft builds them first.
- Ruling: the first release is `v0.1.0`, a pre-release with M1-M4 (the v1 bar). M5 and 1.0 follow Wiki's hand checks.
- Ruling: Burrow does not wait for field modes (croft#289). It works on the folders Croft has open; a general field's folders are projects too. Filed croft#309, #310, #311, #312.
- Ruling: M0 spike code leaves the tree at M1; it stays in `milestone/m0`'s history. Wiki's `tagged.txt` stays in `.worktree/m0-spikes`.
- Ruling: the grid is Burrow's own on Bloom's virtualizer, not a copy of `gallery.ts`, which is tied to Bloom's protocol and stores. Cost if wrong: swap in Bloom's grid for tag media later.
- Ruling: previews read bytes through the sidecar (`burrow.read`), so they also work inside archives; images, video and audio use Croft's stream and image cache.
- Ruling: M5 is not part of this release, so nothing has been seen in a real Croft window; `tests/dev-host.mjs` stands in during development.
- Ruling (M2): the first release has no dragging of files onto folders and no system file clipboard (croft#311); cut, copy and paste work inside Burrow.
- Ruling (M3): search covers the folders Croft has open, skips `node_modules`, `.git` and `target`, stops at a million names and shows 500 results.
- Ruling (M3): on Windows and Linux tags are Burrow's own, so a copy carries none and a file moved outside Burrow loses its tag. Finder tags on macOS both ways.
- Ruling (M4): entries inside an archive are not previewed or opened until extracted. This replaces the earlier ruling that previews work inside archives. Cost if wrong: extract one entry to a temporary file and preview that, later.
- Ruling (M4): a RAR's UnRAR licence notice ships as `NOTICES.txt` in every package. Passwords are kept in memory only.
- 0.1.1 fixes (#81, #82), from Wiki's hand check in Croft 0.10.0.
  - Theme: the view asked for `text`, `surface-raised`, `border` and `accent`; Croft sends `on-surface`, `surface-container-high`, `outline-variant` and `primary`. `color-scheme` follows the surface.
  - General field: `[field] modes`, `api = "^0.10"`, **Open folder…** and close in the sidebar.
  - Checked in the development host with dark colours and a pretended general field. **Not checked in headless Croft**: `croft mcp` waits for a Croft fix, on Wiki's decision. The folder picker has not been tried.
- 0.1.2: a general field opens the home folder by itself (#92; Wiki, 2026-12-29: "it just automatically open like finder"), and the start folder is a setting.
  - An empty general field opens it once per view. Croft asks before the first read; **Always allow** ends the question. A "no", or closing the folder, leaves the **Open folder…** screen.
  - Setting `startFolder` (kind `path`) on Croft's Settings page, per field; empty means home. A folder that is gone gives way to home. A change shows the next time Burrow opens.
  - New sidecar method `burrow.home` (path?) -> `uri`; vault 03 Protocol does not list it, and the requirement and screen are not in the vault yet.
  - No Croft change needed: `projects.open { uri }` asks once. Listing places and volumes still waits on croft#309.
  - The development host's `GENERAL=1` starts with no folders, with the given folder as home; `START=` sets the setting.
  - **Not tried in Croft**: neither the permission question, the Settings page, nor a real home folder.
- 0.1.3-1 (#97): tabs copy Croft's project tabs (FR-31). Tried in the dev host, not in Croft. The vault notes for FR-31 to FR-35 were written in the design step.
- 0.1.3-2 (#98): sidebar with favourites, cloud folders and disks, pins, no Open folder in general fields, search by place, both panels resizable (FR-32 to FR-36). Tried in the dev host, not in Croft, Windows or Linux.
- #101: the gallery's thumbnail strip no longer leaves a gap under it (the virtualizer's inline 150px minimum). Checked by measuring in the dev host.
- #100: toolbar buttons are 32px with Material Symbols (Croft's set, @material-symbols/svg-400, Apache-2.0, in NOTICES.txt) and every one has a hover name. Seen in the dev host, dark theme.
- #106: the grid counts its tiles by the content area's width, so no tile hides behind a panel. Checked in the dev host, resizing the preview panel.
- #109 (FR-37): Material Symbols light (@material-symbols/svg-300) replaces the emoji; kind names, short dates, "--" for folder size, row hover, folder details in an empty preview panel, gallery selects its first item, search says where it looks, Copy path copies real paths (burrow.paths). Tried in the dev host, not in Croft.
- #110 (FR-38): Show as media folder marks a folder with the Media tag; it opens as a grid of the pictures and videos under it, and the Media tag shows every marked folder's. Video tiles come from the webview, no FFmpeg. Also fixes a 0.1.3 fault: in a fresh general field the grid showed one tile to a row. Tried in the dev host, not in Croft, Windows or Linux.
- Media tree (FR-38): right-click a folder, Move to Trash, asked first with its path and file count; undo restores it. Tried on made-up pictures in the dev host, not in Croft.
- Disk images (FR-32): double-click opens a `.sparsebundle` as its disk, and disks have Eject, macOS only. Tried on generated images and in the dev host, not in Croft; the password prompt is not tried.
- Menu, toolbar and path bar (FR-12): menu on several items, sections, undo names, per-system keys, Burrow menu entries, fewer toolbar buttons. Tried on made-up files in the dev host, not in Croft, Windows or Linux.
- List columns (FR-10) resize and fit; preview panel hidden by default (NFR-3). Tried on made-up files in the dev host, not in Croft, Windows or Linux.
- Search anywhere (FR-30): double Shift, names from the saved index, places, tags, commands, typed paths. Tried on made-up files in a project field in the dev host, not in Croft, a general field, Windows or Linux.
- Compress (BR-2): ZIP beside the items as a job, through bale-core. Tried on made-up files and opened with unzip; not in Croft, Windows or Linux.
- Tags "Opens as" (FR-38): per tag, kept in Burrow's store. The old Media name is carried over once, tried on a made-up store only, not on real tags.

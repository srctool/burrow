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

## M5 and M6 (approved by Wiki, 2026-12-28)

- Approved M5 and M6 with the picks in them, the Bloom additions, batch rename as a large dialog inside Burrow, and copying the Find Replace Rename code into Burrow under MPL-2.0.
- Work that does not need Croft starts now. M6 is released only after 1.0. Sending to nearby devices is a later M7.
- Task PRs squash-merge into their milestone branch on green CI. `develop`, `main`, releases and 1.0 need Wiki's own yes.
- M5-2 (2026-12-28, #40): Burrow is offered for the archive endings it reads and opens each in a tab. Seen in the development host, not yet in a real Croft window.
- Ruling (M5-2): no opener for folders. Croft picks openers by file name and does not yet call `contributes.systemActions` (checked at v0.9.0), so a folder can't be handed to Burrow. Cost if wrong: add the opener once Croft can.
- 2026-12-28 Wiki: go on through the M5 and M6 tasks that don't need Croft, without stopping between them. The limits above stand.
- M5-3 (#41): Burrow's menu has New Tab, New Folder, View, Sort By, Show Hidden Files, Show Preview and Tags. Seen in the development host, not yet in Croft.
- Ruling (M5-3): View and Sort By are switchers, the only submenus Croft gives a sprout. Picking the current sort again turns it around. Cost if wrong: list them as plain commands.
- Ruling (M5-3): no keybindings on the menu commands, so no key runs twice; the menu shows none. Croft 0.9.0 also shows no check beside the two Show items.
- M5-4 (#42): the name index is saved after a walk and answers the next run at once; while the view watches the opened folders, new, removed and renamed names are taken in without walking again. Not yet tried in real Croft.
- Ruling (M5-4): the view watches with Croft's recursive `fs.watch` and passes changes to the sidecar, which Croft's notices don't reach. No file-watching library (`notify` is CC0, outside the licence list). If a folder can't be watched, the index ages after 30 s as before.
- To add to the vault's 03 Protocol: `burrow.watching {}`, `burrow.changed { uris }`, `burrow.rescan {}`.
- M5-5 (#43): the password dialog has "Remember password"; a kept one is tried first and dropped when wrong. A typed password is now checked before it is taken. Tried in the development host with a locked ZIP (it has no keychain); not tried in real Croft.
- Ruling (M5-5): a sprout declares its secrets' names, so all passwords sit in one, `archive-passwords`, under a hash of each archive's address, at most 1,200 characters (about 30), oldest dropped. Entering a password with the box unticked drops the kept one. Cost if wrong: ask Croft for named entries per archive.
- To add to the vault's 03 Protocol: `burrow.unlock` now refuses a wrong password.
- M5-6b (#45): grid view has a thumbnail size slider (64 to 256), kept with the session. Also fixed: the grid counted its tiles by the whole window's width, so tiles ran past the files' side and arrow up and down jumped wrongly. Tried in the development host, not in real Croft.
- M5-6 (#44): measured on macOS with generated files, release build.
  - NFR-1 (10,000 items, first rows within 300 ms): listing was 520-670 ms; now 130 ms (270 ms first time). In the development host the page shows its rows about 200 ms after a reload. Smooth scrolling is not measured: check by hand.
  - NFR-2 (500,000 names within 100 ms): 11-46 ms. The first walk of them takes about 20 s.
  - NFR-3 (sidecar under 200 MB, views under 150 MB): sidecar 157 MB, 192 MB while a walk runs beside the saved index; views' script heap 23 MB.
  - Split RAR: a set of parts was refused at extraction as a decompression bomb, because only the first part was counted; fixed. Tested with a set the test writes.
  - **Not met, split 7z (`.7z.001`):** Bale's engine at the pinned commit reads one 7z file only, so FR-16 is missing split 7z. It needs a change in Bale; Burrow does not copy around it (BR-2).
- M6-1 (#54): video and sound the webview can't play (FR-19), playback code copied from Bloom.
  - Sidecar: `burrow.play {uri, caps, audioTrack?, subtitle?}`, `burrow.play.seek`, `burrow.play.tracks`, `burrow.play.stop`, `burrow.subtitles {uri, track}`; events `srctool.burrow.play.state`. For the vault's `03 - Protocol`.
  - New permission: `process = ["ffmpeg", "ffprobe"]`.
  - FFmpeg comes from `PATH` only. Bloom's download, setting and storage copy are not carried over.
  - Only one conversion runs at a time, so the side panel and gallery wait while Quick Look plays.
  - Checked in the development host with FFmpeg 9.1: AVI and WMA convert and play, a jump far ahead restarts FFmpeg and lands there, text subtitles show. The remux path is covered by tests only (Chrome plays MKV itself). Not tried in Croft.
  - **Croft need:** programs are looked up on Croft's own `PATH`, and nothing extends it, so on macOS a Croft opened from the Dock is likely not to find a Homebrew FFmpeg (read from the code, not run).
- M6-2 (#55): split panes (FR-20). Split button, **Split** in the app menu, `mod+\`, `Tab`, `F5`, `F6`; kept per tab, preview panel hidden at first while split.
  - A click or `Tab` makes a side active; the toolbar, path bar, sidebar, search and preview act on it. Changing side closes open search results.
  - `Tab` moves focus as usual while a button or link has it.
  - A narrow side shows name and size only.
  - Checked in the development host: copy and move across with the conflict dialog, own view per side, close. Not tried in Croft (`F5`/`F6` on a Mac need `fn`).
- M6-3 (#56): batch rename (FR-21). **Rename N items…** in the menu, or `F2` with several selected: find and replace or numbering in the order shown, with a preview.
  - All or nothing; what is inside a folder is renamed before the folder; one undo takes the batch back.
  - The batch is recorded in `rename.json` in Burrow's storage, and a half-done one is put back at the next start.
  - New names and two-stage moves come from Wiki's Find Replace Rename, under MPL-2.0. Fixed on the way: names differing only in case, the crash between stages, numbering order, and a kept name counting as free.
  - Checked in the development host: preview with a taken name, numbering, rename, undo. Not tried in Croft.
- M6-4 (#57): drag onto folders (FR-22): folder rows and tiles, places, the path bar, tabs and the other side. Drag moves; `Option` (`Ctrl` on Windows and Linux) copies. Paste's conflicts, progress and undo.
  - Refused: a folder into itself, a move to where it already is, anything into an archive. What is inside an archive is only copied out.
  - Checked in the development host: real drags onto a folder and to the other side, several at once, the refusals; highlight, copy key and drop on a place by sent events; undo. Not tried in Croft.
  - **Croft need (Windows):** Croft's window leaves Tauri's `dragDropEnabled` on, and Tauri's docs say HTML5 drag and drop on Windows needs it off, so dragging (and tab reordering) is likely not to work there. Read from the config and docs, not run.
- M6-7 (#60): media view (FR-23). **Include subfolders** and a type filter in the toolbar, for grid and gallery; kept per tab.
  - Sidecar: `burrow.tree {uri, hidden} → {items, capped}` (files only, no linked folders, no `node_modules`/`.git`/`target`, 10,000 at most) and `burrow.video {uri} → {image?, durationMs?}`. For the vault's `03 - Protocol`.
  - Sections collapse; a closed one is not kept after the view closes. A type filter hides folders too.
  - Video tiles: one FFmpeg frame, play badge, length; two at a time. Not kept on disk, so a restart makes them again. Without FFmpeg, the plain icon.
  - The toolbar now wraps in a narrow window, so the path stays readable.
  - Checked in the development host with generated files: sections, closing one, arrows, gallery, each filter, video tiles. The host reports no file changes, so refresh when a subfolder changes is untested. Not tried in Croft.
- M6-8 (#61): media preview (FR-24). Scroll or pinch zooms, drag pans, double click fits, `+` `−` `0` on a focused picture; **Full screen** in Quick Look; picture size, length and codec under **Modified**.
  - A picture up to 64 MB is loaded as it is after the cached one, so zoom is sharp and the size is the one shown.
  - Sidecar: `burrow.media {uri} → {width?, height?, durationMs?, codecs?}` from `ffprobe`, empty without FFmpeg. For the vault's `03 - Protocol`.
  - Full screen asks Croft (`ui.setFullScreen`); if refused, Quick Look fills the view.
  - Checked in the development host with generated files: size, length, codec, zoom, pan, fit, keys, Quick Look filling the view. The host has no full screen, and pinch was not tried. Not tried in Croft.
- M6-9 (#69): picture formats (FR-25). HEIC, TIFF, PSD, JPEG XL, EXR, HDR and camera RAW (embedded JPEG only) show in grid, preview, Quick Look and gallery; pictures and videos picked in Croft open their folder with Quick Look.
  - Decoders taken from Bloom (`burrow-core/src/picture.rs`), without pages; files over 256 MB are not decoded, two at a time, nothing kept on disk.
  - Sidecar: `burrow.picture {uri, large} → {image, type, width, height}`. For the vault's `03 - Protocol`.
  - New `[[contributes.openers]]` `media`.
  - A TIFF in YCbCr (some tools write it) has no picture: the `tiff` crate can't read it.
  - Checked in the development host with generated HEIC, TIFF, RAW-like and EXR files and a damaged PSD. No real camera file, and opening from Croft was not tried (the host can't send it).
- 0.1.1 fixes (#81, #82), from Wiki's hand check in Croft 0.10.0.
  - Theme: the view asked for `text`, `surface-raised`, `border` and `accent`; Croft sends `on-surface`, `surface-container-high`, `outline-variant` and `primary`. `color-scheme` follows the surface.
  - General field: `[field] modes`, `api = "^0.10"`, **Open folder…** and close in the sidebar.
  - Checked in the development host with dark colours and a pretended general field. **Not checked in headless Croft**: `croft mcp` waits for a Croft fix, on Wiki's decision. The folder picker has not been tried.
- M6-10, folder tree (FR-26). New sidecar method `burrow.folders` (uri, hidden) -> folders with direct file counts, at most 5,000; vault 03 Protocol does not list it yet.
  - Dock rules taken from Bloom. Docked under the places or peeking over the view; `mod+\``; width dragged and remembered in the session.
  - List columns now shrink before the name does, so a narrow list keeps names readable.
  - Checked in the development host, dark: counts, opening and picking, dock, peek and close, shortcut, width. Not tried: a narrow window (unit tests only), Croft.
- M6-11, speed and loop (FR-27). Under the player: speed 0.25× to 2× and **Loop**, reset on the next file.
  - Checked in the development host: a direct MP4 and a converted AVI, both looping at 2×; the next file starts fresh. Not tried in Croft.
  - Found, not from this task: a converted video **without sound** fails ("The video's buffer reported an error"), because the stream is declared with AAC. (Not in 0.1.x: conversion is M6 only.)
- #88, silent converted video: the stream's type now names AAC only when the file has sound. Checked in the development host with a generated silent AVI.
- M6-12, cover art and waveform (FR-28). New sidecar method `burrow.art` (uri, large) -> `image` (PNG) or `peaks` (120 bars); vault 03 Protocol does not list it yet.
  - Arguments and peaks from Bloom. Unlike Bloom, the sound is rectified before the rate is lowered: without that, everything above half the rate is filtered away and the waveform is nearly flat.
  - Without FFmpeg, or for a file it cannot read, the plain icon.
  - Checked in the development host with a generated MP3 with a cover and a WAV without. Not tried in Croft.
- M6-13, picture-in-picture (FR-29). Permission `ui.pictureInPicture` (shown at install) and a button under a video where the webview allows it.
  - Croft sends `lifecycle.hidden` when Burrow is switched away from, which stopped FFmpeg. While a video floats the view says so (`burrow.play.floating`) and conversions go on; vault 03 Protocol does not list it.
  - Not tried in Croft, nor in WebKit: the button may stay hidden on macOS.

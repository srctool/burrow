# Changelog

## [Unreleased]

## [0.1.3] - 2026-12-30

A pre-release. It needs Croft 0.10.0 or later. It was not tried in Croft, on Windows or on Linux; see "Check by hand".

### Added

- A sidebar like Finder's or File Explorer's in a general field: favourites, cloud folders and disks (#98). Croft asks the first time you open a disk or folder outside the ones already allowed.
- Pin a folder to the sidebar from its menu, drag favourites into another order, or remove them.
- The sidebar can be resized, as the preview panel already could.

### Changed

- Tabs look and behave like Croft's project tabs: a **▾** menu on the active tab, **+** after the last one, drag to reorder (#97).
- Toolbar buttons are larger, have icons, and show their name when you point at them (#100).
- Search in a general field looks only in the place you are in.

### Fixed

- The gallery no longer leaves a gap under its thumbnails (#101).
- Grid view no longer hides files behind the side panels (#106).

### Removed

- **Open folder…** and the **×** beside folders in a general field: pick a place in the sidebar instead.

### Check by hand

- In a general field, open Burrow: Croft asks about your home folder. The sidebar lists Favourites, Cloud and Disks, and the disks match what Finder or File Explorer shows.
- Click a disk you have not opened: Croft asks once, and the disk is listed. Plug in a USB stick: it appears within a few seconds.
- Say no when Croft asks: Burrow says so and the sidebar stays.
- Click your cloud folder (iCloud Drive or OneDrive): its files are listed.
- Right-click a folder, **Pin to sidebar**; drag it up; right-click it, **Remove from sidebar**. Quit and reopen Croft: favourites are as you left them.
- Tabs: open many, drag one, use the **▾** menu, close from it. On Windows too.
- Drag the edge of the sidebar and of the preview panel; reopen: the widths are kept.
- Gallery view: no empty band under the thumbnails.
- Grid view with a wide preview panel and a wide sidebar: every file is visible, none cut off at the right.
- Toolbar, in light and dark: each button is clear and shows its name on hover.
- On macOS, the sidebar's favourites are the standard folders, not your own Finder sidebar, which other programs cannot read.

## [0.1.2] - 2026-12-29

A pre-release. It needs Croft 0.10.0 or later. It was not tried in Croft; see "Check by hand".

### Changed

- In a general field Burrow opens a folder by itself, your home folder, as Finder and File Explorer do (#92). Croft asks before Burrow reads it the first time.

### Added

- **Folder Burrow starts in (general field)** on Croft's Settings page. Empty means your home folder.

### Check by hand

- In a general field, open Burrow: Croft asks about your home folder; **Always allow**, and your home folder is listed. Copy a file, search, and open a file.
- Quit Croft and open it again: Burrow opens in the same folder without asking.
- Choose another folder in Croft's Settings, quit and reopen: Burrow starts there.
- Close the folder with **×**: Burrow shows **Open folder…** and does not reopen it until Croft restarts.

## [0.1.1] - 2026-12-29

A fix release, a pre-release. It needs Croft 0.10.0 or later. It was not checked in headless Croft; see "Check by hand".

### Fixed

- Burrow follows Croft's theme: it asked for colour names Croft doesn't send, so a dark theme showed black text on a dark background and light buttons (#81).
- Burrow opens in a general field, where it picks folders with **Open folder…** and closes them again (#82).

### Check by hand

- In a project field, dark theme then light theme: file names, column headings, sidebar, path, status bar and buttons are all readable; switching theme while Burrow is open changes it.
- In a general field: Burrow can be added and opened; **Open folder…** shows the system picker; the folder is listed and files preview; **×** closes it; quit Croft, reopen, and the folder is still there.

## [0.1.0] - 2026-12-26

The first release, a pre-release: nothing in it has been tried in a real Croft window yet.

### Added

- ZIP, 7z, RAR and TAR archives open like folders; extract all of one or only what you pick, with a password where it needs one (Bale's engine).
- Name search across the opened folders, and tags with colours that follow renames and moves; on macOS they are Finder tags.
- Browse in list, grid, columns and gallery views, with tabs inside Burrow.
- A resizable preview panel and Quick Look, with rendered Markdown and PDF.
- Copy, move, rename and new folder, with Replace, Keep both, Skip and "apply to all".
- Copy and move as jobs with progress, pause, resume and cancel.
- Move to Trash, and undo and redo that are kept across restarts.

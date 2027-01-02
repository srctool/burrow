# Changelog

## [Unreleased]

## [0.1.7] - 2027-01-02

A pre-release. It needs Croft 0.11.0 or later. Burrow was tried in the development host only, not in Croft, on Windows or on Linux. Double Shift is not seen while the focus is outside Burrow. Compress is offered in a read-only folder and then fails with a message. Times in a ZIP are stored as UTC.

### Added

- Each tag has an "Opens as" setting: a normal folder, or pictures and videos. The built-in Media tag and "Show as media folder" are gone; a Media tag you already use stays and keeps opening as pictures.
- Compress in the right-click menu puts the selected files and folders into a ZIP beside them. It never overwrites, and undo moves it to the Trash.
- Search anywhere: press Shift twice (or ⇧⌘G on macOS, Ctrl+L elsewhere) to find files, places, tags and Burrow's commands, or paste a path to go there.
- List view columns can be dragged wider or narrower; double-click a line to fit the longest text. Widths are remembered.
- The preview panel starts hidden, once also for people who had it shown by the old default.
- The right-click menu acts on everything selected and says how many ("Move 5 items to Trash"); entries for one item, like Rename, are left out with several. It is split into sections.
- The menu names what Undo and Redo would do. Redo is Ctrl+Y on Windows, and menus and tooltips show each system's keys.
- Burrow menu: Show/Hide Hidden Files and Show/Hide Preview Panel. Hidden files are also in the right-click menu on empty space.
- The toolbar no longer has Undo, Redo, New folder, hidden files or Up; their menu entries and keys stay. The path bar separates folders with ">".
- In a media folder's tree, right-click a folder to move it to the Trash. Burrow first says where it is and how many files it holds, shown or not.
- Double-clicking a `.sparsebundle` on macOS opens it as a disk. If it is locked, macOS asks for the password in its own window; Burrow never sees it.
- Disks in the side panel have an Eject button on macOS. If a program is using the disk, Burrow names it.
- On macOS the side panel shows a disk coming or going at once, from the system's own notice.

### Fixed

- In the gallery, a click on the large picture or beside the thumbnails no longer jumps to the first one.

### Check by hand

- Double-click a `.sparsebundle` you made for this: it opens as a disk (a locked one asks in macOS's own window); **Eject** it from the side panel.
- Select several files, right-click: the menu says how many, and acts on all of them.
- Open the **Burrow** menu: Show/Hide Hidden Files and Show/Hide Preview Panel work.
- Drag a list column wider, double-click its line, then reopen: the width is kept.
- Press Shift twice: find a file, a tag and a command, paste a path, then Escape. In a general field, paste a path outside the open folder.
- Compress two files, open the ZIP in Finder, then undo.
- Make a tag that opens as **Pictures and videos**, put it on a folder, open it; set it back to **Normal folder**. If you used a **Media** tag, its folders still open as pictures.
- In the gallery, click the large picture: the same picture stays.

## [0.1.6] - 2026-12-30

A pre-release. It needs Croft 0.11.0 or later. It was tried in the development host only, not in Croft, on Windows or on Linux; see "Check by hand".

### Changed

- Burrow asks for access to the whole computer, once, when you install it. Any folder or disk then opens with no question of its own. You can take it back in Croft's Settings › Permissions, and Burrow then asks about each folder again. It needs Croft 0.11.0 or later.
- The **Media** tag lists the folders that carry it, as a folder does, without reading what is in them. Opening one shows its pictures and videos with a tree of its subfolders and their counts.
- Each screen offers only the views that work on it, and the sidebar no longer marks a place while a tag is on screen.

### Fixed

- Opening folders and disks is faster. Burrow no longer reads every file in every opened folder for tags when it starts; on macOS it asks Spotlight for the tagged ones.

### Check by hand

- Update from 0.1.5 in Croft 0.11.0: Croft asks you to allow the update to reach every file on this computer, once.
- Start in a general field, then click **Projects** and **Macintosh HD** under Disks: each opens, and Croft asks nothing. macOS may still ask its own question for some folders.
- In Croft's Settings › Permissions, take back **Open any folder or disk, with no question**, then open a disk not opened before: Croft asks about it, and Burrow keeps working.
- Tap the **Media** tag: it lists the tagged folders straight away, offers only list and grid, and only the tag is marked in the sidebar.
- Open a tagged folder: its pictures and videos appear with a tree of subfolders and counts, only grid and gallery are offered, and a folder in the tree jumps to its pictures.
- Search for a name: only the list is offered.
- Tag a file in Finder, then tap that tag in Burrow: the file is there.
- Quit and reopen Croft, then open home and a large disk: say if either is still slow.

## [0.1.5] - 2026-12-30

### Fixed

- In a general field, opening a second disk or folder outside the first no longer fails with "That address is outside this project", and pictures and video keep loading in both. ([#117](https://github.com/srctool/burrow/issues/117))

### Check by hand

- Start in a general field with home open, then click **Projects** under Disks: it opens, with no "outside this project".
- Click **Macintosh HD**: it opens too. Then go back to home and to Projects.
- Switch between home and another disk in grid view: pictures and video frames load in both.
- Add a file from another app to the folder on screen, after switching disks once: it appears by itself.
- Croft asks about each disk once, and not again when you switch back.
- Quit and reopen Croft, then open a second disk again.

## [0.1.4] - 2026-12-30

A pre-release. It needs Croft 0.10.0 or later. It was not tried in Croft, on Windows or on Linux; see "Check by hand".

### Added

- **Show as media folder** on a folder's menu: it opens as a grid of the pictures and videos in it and its subfolders, and the **Media** tag shows every marked folder's together (#110).
- Video files show a frame and their length in the grid, where the webview can play them.

### Changed

- Drawn icons (Material Symbols, light) instead of emoji (#109).
- The list's kinds read as words and recent dates as "Today" or "Yesterday"; rows highlight under the pointer.
- An empty selection shows the folder's name and item count; gallery view selects the first item.
- The search box says where it looks. **Copy address** is now **Copy path** and copies real paths.

### Fixed

- Grid view could show one file to a row when Burrow first opened in a general field.

### Check by hand

- Sidebar, list, grid and preview panel show drawn icons, no emoji, in light and dark. Your home folder has a house.
- List view: kinds read like "PNG image", recent dates "Today" or "Yesterday", folder sizes "--".
- With nothing picked, the preview panel names the folder and counts its items. Gallery view picks the first one.
- Right-click a file, **Copy path**, paste it somewhere: it is the file's real path.
- Right-click a folder of photos, **Show as media folder**: it opens as a grid with a heading per subfolder. Videos show a frame and length; some MKV files may show only an icon.
- Change the view inside it and go back up: the ordinary folder keeps its own view.
- Mark a second folder, click the **Media** tag: both folders' pictures and videos are listed.
- **Stop showing as media folder**: the folder is ordinary again. On macOS, the tag appears and goes in Finder too.
- A big media folder, for example on a disk or in a cloud folder: how long it takes to open, and whether scrolling stays smooth.
- Open Burrow afresh in a general field and switch to grid: several files to a row.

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

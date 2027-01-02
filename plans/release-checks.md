# Checks by hand on the release build

## v0.1.6

- [ ] Update from 0.1.5 in Croft 0.11.0: Croft asks you to allow the update to reach every file on this computer, once.
- [ ] Start in a general field, then click **Projects** and **Macintosh HD** under Disks: each opens, and Croft asks nothing. macOS may still ask its own question for some folders.
- [ ] In Croft's Settings › Permissions, take back **Open any folder or disk, with no question**, then open a disk not opened before: Croft asks about it, and Burrow keeps working.
- [ ] Tap the **Media** tag: it lists the tagged folders straight away, offers only list and grid, and only the tag is marked in the sidebar.
- [ ] Open a tagged folder: its pictures and videos appear with a tree of subfolders and counts, only grid and gallery are offered, and a folder in the tree jumps to its pictures.
- [ ] Search for a name: only the list is offered.
- [ ] Tag a file in Finder, then tap that tag in Burrow: the file is there.
- [ ] Quit and reopen Croft, then open home and a large disk: say if either is still slow.

## v0.1.5

- [ ] Start in a general field with home open, then click **Projects** under Disks: it opens, with no "outside this project".
- [ ] Click **Macintosh HD**: it opens too. Then go back to home and to Projects.
- [ ] Switch between home and another disk in grid view: pictures and video frames load in both.
- [ ] Add a file from another app to the folder on screen, after switching disks once: it appears by itself.
- [ ] Croft asks about each disk once, and not again when you switch back.
- [ ] Quit and reopen Croft, then open a second disk again.

## v0.1.4

- [ ] Sidebar, list, grid and preview panel show drawn icons, no emoji, in light and dark. Your home folder has a house.
- [ ] List view: kinds read like "PNG image", recent dates "Today" or "Yesterday", folder sizes "--".
- [ ] With nothing picked, the preview panel names the folder and counts its items. Gallery view picks the first one.
- [ ] Right-click a file, **Copy path**, paste it somewhere: it is the file's real path.
- [ ] Right-click a folder of photos, **Show as media folder**: it opens as a grid with a heading per subfolder. Videos show a frame and length; some MKV files may show only an icon.
- [ ] Change the view inside it and go back up: the ordinary folder keeps its own view.
- [ ] Mark a second folder, click the **Media** tag: both folders' pictures and videos are listed.
- [ ] **Stop showing as media folder**: the folder is ordinary again. On macOS, the tag appears and goes in Finder too.
- [ ] A big media folder, for example on a disk or in a cloud folder: how long it takes to open, and whether scrolling stays smooth.
- [ ] Open Burrow afresh in a general field and switch to grid: several files to a row.

## v0.1.3

The 0.1.2 check that closes a folder with **×** no longer applies: a general field has no **×** beside folders.

- [ ] In a general field, open Burrow: Croft asks about your home folder. The sidebar lists Favourites, Cloud and Disks, and the disks match what Finder or File Explorer shows.
- [ ] Click a disk you have not opened: Croft asks once, and the disk is listed. Plug in a USB stick: it appears within a few seconds.
- [ ] Say no when Croft asks: Burrow says so and the sidebar stays.
- [ ] Click your cloud folder (iCloud Drive or OneDrive): its files are listed.
- [ ] Right-click a folder, **Pin to sidebar**; drag it up; right-click it, **Remove from sidebar**. Quit and reopen Croft: favourites are as you left them.
- [ ] Tabs: open many, drag one, use the **▾** menu, close from it. On Windows too.
- [ ] Drag the edge of the sidebar and of the preview panel; reopen: the widths are kept.
- [ ] Gallery view: no empty band under the thumbnails.
- [ ] Grid view with a wide preview panel and a wide sidebar: every file is visible, none cut off at the right.
- [ ] Toolbar, in light and dark: each button is clear and shows its name on hover.
- [ ] On macOS, the sidebar's favourites are the standard folders, not your own Finder sidebar, which other programs cannot read.

## v0.1.1

Install `v0.1.1` in Croft 0.10.0 or later, open a folder with a few files as a project, then:

- [ ] **Install:** Croft warns that the sprout is unsigned, installs it, and Burrow opens.
- [ ] **Views and tabs (AC-1):** use all four views, open three tabs, quit Croft and reopen: tabs and views come back.
- [ ] **Preview (AC-2):** a Markdown file and a long PDF show in the panel and in Quick Look (Space).
- [ ] **Pictures and video:** thumbnails appear in grid view; a video and a sound file play.
- [ ] **Keys:** ⌘T, ⌘W, ⌘1-4 and ⌘I reach Burrow and are not taken by Croft.
- [ ] **Open:** double-clicking a file opens it in another app.
- [ ] **Finder tags, spike S5:** in Finder open `.worktree/m0-spikes/spikes/s2-s3-s5-macos/` in the Burrow repository folder. `tagged.txt` shows a Red tag and a `burrow-spike` tag.
- [ ] **Big copy (AC-3):** copy about 5 GB to another disk; pause, resume, then cancel. No half file or `.burrow-part-…` is left.
- [ ] **Undo (AC-4):** rename, move and Move to Trash each come back with ⌘Z. On Windows and Linux too.
- [ ] **Name taken:** paste a file where its name exists; Replace, Keep both and Skip each do what they say.
- [ ] **File keys:** ⌘C, ⌘X, ⌘V, ⌘Z, ⌘⌫ and F2 reach Burrow, and "Copy address" puts text on the clipboard.
- [ ] **Closing during a copy:** close Burrow's tab while a large copy runs, reopen it, and see whether the copy finished.
- [ ] **Search:** ⌘F, type part of a name from a deep folder; the file appears and "Show in folder" goes to it.
- [ ] **Tags (AC-5):** tag a file in Burrow and see the tag and colour in Finder; tag one in Finder and see it in Burrow.
- [ ] **Tag view:** click a tag: pictures and videos as a grid (a carousel in gallery view), other files under them.
- [ ] **Archives (AC-6):** double-click a ZIP, a 7z and a RAR made by another app; they open like folders. Extract one file and check nothing else comes out; "Extract all" makes a folder beside the archive, and ⌘Z takes it away.
- [ ] **Locked archive:** a password-protected ZIP or 7z asks for the password; a wrong one is refused and asked again.
- [ ] **Big archive:** extract a large one and cancel half way: no folder and no `.burrow-part-…` is left.

## 0.1.7

- Double-click a `.sparsebundle` you made for this: it opens as a disk (a locked one asks in macOS's own window); **Eject** it from the side panel.
- Select several files, right-click: the menu says how many, and acts on all of them.
- Open the **Burrow** menu: Show/Hide Hidden Files and Show/Hide Preview Panel work.
- Drag a list column wider, double-click its line, then reopen: the width is kept.
- Press Shift twice: find a file, a tag and a command, paste a path, then Escape. In a general field, paste a path outside the open folder.
- Compress two files, open the ZIP in Finder, then undo.
- Make a tag that opens as **Pictures and videos**, put it on a folder, open it; set it back to **Normal folder**. If you used a **Media** tag, its folders still open as pictures.
- In the gallery, click the large picture: the same picture stays.

# Checks by hand on the release build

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

- Scrolling a folder of 10,000 items is smooth (NFR-1).
- A split RAR set made by a real tool opens and extracts (FR-16).
- An MKV, an AVI and a WMA play in Croft, with seeking, audio tracks and subtitles (FR-19). On macOS, check with Croft opened from the Dock.
- In Croft, split a tab: `mod+\`, `Tab`, `F5` and `F6` reach Burrow and are not taken by Croft or the system (FR-20).

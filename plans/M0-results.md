# M0 results

## macOS (27.2.1, one machine, 2026-12-25)

| Spike | Result | Not checked |
|---|---|---|
| S1 | From Croft's field-modes plan: a general field opens a folder as a hidden project, so one grant covers its tree | not tried in a host |
| S2 | APFS clone of 1 GB under 1 ms; chunked copy pauses and keeps mode, dates and xattrs when copied by hand, but fills in sparse files | between volumes, ACLs, file flags |
| S3 | `NSFileManager.trashItem` returns the new location; file and folder moved back | from inside Croft |
| S4 | PDF.js, bytes passed in, no worker, Croft's CSP, in Chromium: 200 pages, 49 MB, first page 23 ms | WKWebView, WebKitGTK, sandboxed frame, fonts, JPEG 2000, JBIG2 |
| S5 | Tag attribute written and read back | the look in Finder (Wiki to check) |
| S6 | 500,006 names: queries 0.6 to 39 ms, about 150 MB peak; first walk 171 s | updating by watching |
| S7 | `bale-core` and `bale-rar` at `6d84854` build as a git dependency; one entry extracted from ZIP, 7z, RAR | split sets |
| S8 | Bloom's `gallery.ts`, unchanged, shows 5,000 fake items | carousel, smoothness |

## Windows and Linux

From CI runs 51810171219 and 51814984927 (`.github/workflows/spikes.yml`), 2026-12-25.

| Spike | Linux | Windows |
|---|---|---|
| S2 copy | pause works; `fs::copy` **drops xattrs**, a chunked copy keeps them when copied by hand; both **fill in sparse files** | pause works; `fs::copy` keeps the alternate data stream, the chunked copy **drops it** |
| S3 undo Trash | file and folder trashed and restored | the same |
| S6 name index | 202,001 generated names, two runs: walk 87–109 ms, queries under 25 ms | walk 208–250 ms, queries under 25 ms |
| S7 Bale's engine | ZIP, 7z, RAR extract one entry; locked RAR refused | the same |

Not checked: a copy between two volumes, sparse files and ACLs on NTFS, a large real folder tree (the CI tree is small and warm in cache), split sets.

What follows for M2: the copy engine must copy extended attributes itself on Linux and keep holes; on Windows try `CopyFileEx`, whose progress callback should allow a pause (untested).

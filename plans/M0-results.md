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

From CI (`.github/workflows/spikes.yml`): not run yet.

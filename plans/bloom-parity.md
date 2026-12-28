# Bloom's features in Burrow

Compared on 2026-12-28: Bloom 1.1.2 (manifest, changelog, design notes, view code search) with
Burrow v0.1.0 code. Read from code; neither was run. Nothing in Bloom was changed.

## In Burrow

| Feature | Note |
|---|---|
| grid of pictures | thumbnails from Croft, only visible tiles drawn |
| natural name order | |
| changes on disk appear | `fs.watch` |
| rename, move to Trash, copy address | Burrow also copies, moves and undoes |

## Partly

| Feature | Burrow has | Missing | Covered by |
|---|---|---|---|
| carousel with filmstrip | gallery view, arrows | stays in one folder | M6-7 |
| video and audio | what the webview plays, native controls | every other format | M6-1 (FFmpeg) |
| picture formats | PNG, JPEG, GIF, WebP, BMP, SVG, AVIF, ICO; HEIC and TIFF as far as Croft draws them (not checked) | RAW, PSD, JPEG XL, EXR, HDR | not clearly; M6-1 names video and audio only |
| info panel | name, size, date, tags | dimensions, length, codec | M6-8 |
| name filter | name search across opened folders | filtering what is on screen | M6-7 |

## Missing

| Feature | Covered by |
|---|---|
| a folder with its subfolders, in sections by folder; collapse | M6-7 |
| folder tree with counts | none |
| filter All, Images, Videos, Audio | M6-7 |
| thumbnail size slider | M5-6b |
| video pictures, play badge and length on tiles | M6-7 |
| zoom and pan | M6-8 |
| full screen, picture in picture | M6-8 (full screen only) |
| speed and loop controls | none |
| audio tracks and subtitles | M6-1 if it takes Bloom's whole FFmpeg part |
| cover art or waveform for audio | none |
| Reveal and Open With in the menu | none (double click opens in the default app through Croft) |
| opening media from Croft's file tree | M5-2 |
| "Open in Bloom" from Finder or Explorer | none |

Bloom's design also plans Greenhouse, Farmhand and Bale links; a search of its view code found no
Greenhouse or Farmhand one, so they are not counted as Bloom features.

## What this means

Burrow can't replace Bloom for media yet. M6-7 and M6-8 (approved) close the main gaps; what is marked "none" is not planned. Bloom is Wiki's own MPL-2.0 code, so it can be copied with a source note.

# Plan: Find Duplicates and Batch Rename

Status: **plan only, waiting for Wiki's review.** No code, no issues.

## 1. What Wiki asked for

- Two tools in the Burrow menu, each in its own window.
- Find Duplicates: pick a folder or a disk, scan, choose.
- Batch Rename: work on the selected files, or pick a folder.
- Each tool can be turned on and off.

## 2. What the vault still needs

| Note | Missing |
|---|---|
| 01 - Requirements | a requirement for Find Duplicates, and one for the on/off switches |
| 04 - UI Specification (FR-21) | it says batch rename is a large dialog; a window replaces it |
| 07 - Decisions | the choices in section 9 |

## 3. Waiting for Croft

The windows are not built until Croft lets a sprout open a tool window (expected in Croft 0.12.0). Croft 0.11.0 places views in the side, main and bottom areas only.

## 4. On/off switches

Proposal: two optional Croft parts, `find-duplicates` and `batch-rename`.

What Croft 0.11.0 does, from reading its code (not tried by hand):

| Question | Answer |
|---|---|
| Does an off part remove its menu entries? | Yes: contributions of a part that is off are not read |
| Does it close views? | Its views are no longer contributed, and windows read the list again |
| Does it close an open tool window? | Unknown: tool windows do not exist yet |
| Is it per field? | Yes |
| Side effect | changing parts stops the sprout's sidecar in that field, so a running copy or scan ends |

Needed from Croft:

1. Tool windows a sprout can open.
2. A way for a view to read which parts are on. Without it, Burrow's own right-click menu and double-Shift box cannot hide an off tool.
3. A promise that turning a part off closes its open tool window.
4. A warning before a part change stops a sidecar that has jobs running.

Single rename (`F2` on one item) stays in the required `browse` part.

Other features that could become parts: archives (browse, extract, Compress) and the pictures view. Pick: not now. Why: Wiki asked for switches on the two tools, and both others are everyday file manager work.

## 5. Find Duplicates

```
Find Duplicates
[ Choose folder or disk… ]   [ Scan ]
Scanning 12,480 of 30,112 files · about 2 min left      [ Cancel ]

3 copies · 4.2 MB each                       frees 8.4 MB
  (•) keep   ~/Pictures/2025/a.jpg
  ( ) trash  ~/Downloads/a.jpg
  ( ) trash  ~/Desktop/a copy.jpg

[ Move 2 to Trash ]
```

**Matching:** same size first, then same content (BLAKE3 hash, a new dependency). Only files that share a size are read.

**Whole folders:** two folders with the same names and contents all the way down are one group.

**Time, on assumed disk speeds:** listing is short; reading decides it. 100 GB of same-size files takes about 3.5 minutes at 500 MB/s (internal SSD) and about 11 minutes at 150 MB/s (external disk). The window shows progress, time left and Cancel.

**Safety rules, enforced in `burrow-core`:**

| Case | Rule |
|---|---|
| Hard links | one file, counted once |
| Symbolic links | not followed |
| Cloud files not downloaded | skipped and counted as skipped; never read |
| App and library bundles (`.app`, `.photoslibrary`) | not looked inside |
| System folders | skipped |
| Every group | at least one copy stays |
| Before trashing | size and time are checked again |
| Removal | Trash only; where a disk has no Trash, refuse |

## 6. Batch Rename

```
Batch Rename                        12 items   [ Choose folder… ]
Find [IMG_      ]  Replace [trip-     ]  [ ] Regex
Numbering: suffix, start 1, step 1, padding 3

IMG_001.jpg  →  trip-001.jpg   ok
IMG_002.jpg  →  trip-002.jpg   taken
[ Rename ]   (off while a row is duplicate, taken or invalid)
```

Follows FR-21. Reused from Wiki's Find Replace Rename, under MPL-2.0 (07 - Decisions):

| File there | Use |
|---|---|
| `rename.rs` | new names, numbering, preview states |
| `staged_move.rs` | swaps and case-only renames |
| `OptionsPanel.tsx`, `PreviewTable.tsx` | layout only, rewritten in Lit |
| `apply.rs`, `undo.rs`, `scan.rs` | not used: Burrow's jobs, undo journal and listing do this |

## 7. Tasks

1. `burrow-core` rename preview, with tests for each preview state.
2. `burrow-core` batch apply through the journal: one undo, recovery after a crash.
3. `burrow-core` duplicate scan, with a test for each safety rule in section 5.
4. Sidecar methods and jobs for both.
5. The two parts in `sprout.toml`; menu entries. *Waits for Croft item 2.*
6. The two windows. *Waits for Croft item 1.*

Tasks 1 to 4 can start without Croft.

## 8. Tests

Temporary folders and generated files only. Cloud-file and no-Trash cases need a hand check on real systems before release.

## 9. Choices for Wiki

| Question | Options | Pick | Why |
|---|---|---|---|
| Matching | exact only · also "looks the same" pictures | exact first | it cannot be wrong about what it offers to trash |
| Parts on by default | on · off | both on | Wiki asked for the tools |
| Which copy is marked to keep | oldest · shortest path · none | oldest | it is usually the original |
| Start tasks 1 to 4 before Croft | yes · wait | wait | nothing can be tried by hand without a window |

# Spikes (throwaway)

M0 experiments. None of this is product code or goes into a release. Results: `plans/M0-results.md`.

| Folder | Spikes | Run |
|---|---|---|
| `s7-bale` | S7 | `cargo run --release` |
| `s2-s3-s5-macos` | S2, S3, S5 (macOS) | the same; creates its own files, and moves two of them to the Trash and back |
| `s2-s3-portable` | S2, S3 (Windows, Linux) | the same |
| `s6-index` | S6 | `cargo run --release -- <folder>`; prints counts and times only |
| `s4-pdf` | S4 | `pnpm install`, copy `pdf.min.mjs` and `pdf.worker.min.mjs` from `node_modules/pdfjs-dist/build/` here, `python3 make_pdf.py`, `python3 serve.py`, open http://localhost:4719 |
| `s8-grid` | S8 | `pnpm install`, `pnpm exec vite`, open http://localhost:4720; needs Bloom checked out and built beside this repository |

## Hand check for S5

After running `s2-s3-s5-macos`, look at its `tagged.txt` in Finder. It should carry a **Red** tag and a tag named **burrow-spike**.

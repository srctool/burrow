# Burrow: instructions for coding agents

Burrow is Croft's **file manager sprout**. Lit views (Camouflage Web) plus a Rust sidecar speaking JSON-RPC over stdio. Repository: `srctool/burrow`, MPL-2.0.

## 1. Design docs are the source of truth

The design is written **before** code, in the author's notes (the Obsidian vault "Software Engineer", `projects/burrow/`). Read the vault; never edit it from a development task. If a note is missing or out of date, say so and stop. Accepted decisions in `07 - Decisions.md` are binding. Croft's shared rules for every sprout are in `projects/croft/04 - Sprout Development/`. Never edit Croft: report what Burrow needs from it.

## 2. Architecture rules

| Rule | Source |
|---|---|
| Views never touch the OS; they go through the plugin API. No network | Croft ADR-18, NFR-8 |
| Locations are URIs; file work happens in the sidecar beside the files | BR-1, NFR-6 |
| Archives go through `bale-core` and `bale-rar` at a fixed commit | BR-2 |
| `burrow-core` is a plain library: no protocol, no async runtime | Repository Template |

## 3. How work is executed

1. One plan per milestone in `plans/<milestone>.md`, reviewed before coding.
2. One task at a time, tests first; update `plans/progress.md`; hand to the Project Manager; stop and report.
3. Every task runs in its own worktree: `git worktree add -b <type>/<task-id>-<slug> .worktree/<task-id>-<slug> origin/milestone/m<n>`. Nothing is committed directly to `milestone/*`, `develop` or `main`.
4. Conventional Commits, `git commit -s`, one per task unless asked otherwise.
5. Pull requests go to the milestone branch. When CI is green a task PR is squash-merged into its milestone branch (autopilot, as in Bale; Wiki approved it for Burrow on 2026-12-26).
6. `milestone/m<n>` is where work happens, `develop` (default) is where it is tested, `main` changes only on a release. **Anything into `develop` or `main`, any release or tag, needs Wiki's own yes.** `develop` is never deleted.

**Autopilot until the first GitHub release (Wiki, 2026-12-26):** task PRs into milestone branches, milestones into `develop`, `develop` into `main`, the tag and publishing that release are approved. No force-push, rebase, deleting `develop`, or changes to repository settings or secrets. It ends when the first release is out.
7. Developers do **no git**: it is the Project Manager's (`.claude/agents/project-manager.md`).
8. Anything to check by hand is published as a GitHub pre-release first.

## 4. Tests

Named after the requirement they cover. No network in unit tests; temporary folders and generated files only, never personal ones.

## 5. Current state

M0 spikes: `plans/M0.md`, results in `plans/M0-results.md`. `spikes/` is throwaway and never ships.

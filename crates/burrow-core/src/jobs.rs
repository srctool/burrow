// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The long actions: copy, move and trash of several entries. Each reports the steps it really
//! took, also when it stops half way, so undo covers exactly those.

use std::path::{Path, PathBuf};

use crate::ops::{Answer, Conflict, Control, copy, free_name, move_entry, size_of, taken};
use crate::trash::trash;
use crate::undo::Step;
use crate::{Error, Kind, Result, list};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transfer {
    Copy,
    Move,
}

fn conflict(source: &Path, target: &Path) -> Conflict {
    let size_and_date = |p: &Path| {
        p.symlink_metadata().map_or((0, 0), |m| {
            (if m.is_dir() { 0 } else { m.len() }, list::millis(&m))
        })
    };
    let (existing_size, existing_modified) = size_and_date(target);
    let (incoming_size, incoming_modified) = size_and_date(source);
    Conflict {
        name: target
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        existing_size,
        existing_modified,
        incoming_size,
        incoming_modified,
    }
}

/// Copies or moves `sources` into the folder `into`, pushing what was done onto `steps`.
pub fn transfer(
    what: Transfer,
    sources: &[PathBuf],
    into: &Path,
    control: &Control,
    steps: &mut Vec<Step>,
) -> Result<()> {
    if !into.is_dir() {
        return Err(Error::new(
            Kind::NotFound,
            "burrow-files-copy-noTarget",
            "The folder to put them in isn't there.",
        ));
    }
    control.total(sources.iter().map(|s| size_of(s)).sum());
    let real_into = into
        .canonicalize()
        .map_err(|e| Error::io("burrow-files-copy-failed", into, &e))?;
    for source in sources {
        control.check()?;
        let Some(name) = source.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let meta = source
            .symlink_metadata()
            .map_err(|e| Error::io("burrow-files-copy-failed", source, &e))?;
        if meta.is_dir()
            && source
                .canonicalize()
                .is_ok_and(|s| real_into.starts_with(s))
        {
            return Err(Error::new(
                Kind::Invalid,
                "burrow-files-copy-intoItself",
                format!("{name} can't go inside itself."),
            ));
        }
        let size = size_of(source);
        let mut target = into.join(name);
        let here = source
            .parent()
            .and_then(|p| p.canonicalize().ok())
            .is_some_and(|p| p == real_into);
        if here {
            if what == Transfer::Move {
                control.add(size);
                continue;
            }
            target = free_name(into, name);
        } else if taken(&target) {
            match control.ask(conflict(source, &target))? {
                Answer::Skip => {
                    control.add(size);
                    continue;
                }
                Answer::KeepBoth => target = free_name(into, name),
                Answer::Replace => {
                    // Replacing a folder that holds the source would take the source with it.
                    if source.starts_with(&target) {
                        return Err(Error::new(
                            Kind::Invalid,
                            "burrow-files-copy-replaceSelf",
                            format!("{name} is inside what it would replace."),
                        ));
                    }
                    // What is replaced goes to the Trash, so undo brings it back.
                    steps.push(Step::Trashed(trash(&target)?));
                }
            }
        }
        control.current(name);
        match what {
            Transfer::Copy => {
                copy(source, &target, control)?;
                steps.push(Step::created(target));
            }
            Transfer::Move => {
                let before = control.progress().bytes;
                move_entry(source, &target, control)?;
                // A rename moves no bytes; count them as done.
                let moved = control.progress().bytes - before;
                control.add(size.saturating_sub(moved));
                steps.push(Step::Moved {
                    from: source.clone(),
                    to: target,
                });
            }
        }
    }
    Ok(())
}

pub fn discard_to_trash(
    sources: &[PathBuf],
    control: &Control,
    steps: &mut Vec<Step>,
) -> Result<()> {
    control.total(sources.len() as u64);
    for source in sources {
        control.check()?;
        control.current(&source.file_name().unwrap_or_default().to_string_lossy());
        steps.push(Step::Trashed(trash(source)?));
        control.add(1);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::fs;
    use std::sync::Arc;

    use super::*;
    use crate::undo::Journal;

    fn tree(dir: &Path) -> PathBuf {
        let from = dir.join("from");
        fs::create_dir_all(from.join("sub")).unwrap();
        fs::write(from.join("a.txt"), "a").unwrap();
        fs::write(from.join("sub/b.txt"), "bb").unwrap();
        fs::create_dir(dir.join("to")).unwrap();
        from
    }

    fn run(what: Transfer, from: &Path, to: &Path, control: &Control) -> (Result<()>, Vec<Step>) {
        let mut steps = Vec::new();
        let done = transfer(what, &[from.to_owned()], to, control, &mut steps);
        (done, steps)
    }

    #[test]
    fn ac4_copy_and_move_are_undone_and_redone() {
        let dir = tempfile::tempdir().unwrap();
        let from = tree(dir.path());
        let to = dir.path().join("to");
        let mut journal = Journal::default();

        let (done, steps) = run(Transfer::Move, &from, &to, &Control::default());
        done.unwrap();
        assert!(!from.exists() && to.join("from/sub/b.txt").exists());
        journal.record(steps);
        assert!(journal.undo(|_| true).unwrap());
        assert!(from.join("sub/b.txt").exists() && !to.join("from").exists());
        assert!(journal.redo(|_| true).unwrap());
        assert!(to.join("from/a.txt").exists() && !from.exists());
    }

    #[test]
    fn fr10_an_undo_that_is_no_longer_safe_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let from = tree(dir.path());
        let to = dir.path().join("to");
        let mut journal = Journal::default();
        let (done, steps) = run(Transfer::Copy, &from, &to, &Control::default());
        done.unwrap();
        journal.record(steps);
        fs::write(to.join("from/a.txt"), "edited since").unwrap();
        let error = journal.undo(|_| true).unwrap_err();
        assert_eq!(error.code, "burrow-files-undo-changed");
        assert!(to.join("from/a.txt").exists());
        assert_eq!(journal.can(), (true, false));
    }

    #[test]
    fn nfr4_a_cancelled_copy_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let from = tree(dir.path());
        let to = dir.path().join("to");
        let control = Control::default();
        control.cancel();
        let (done, steps) = run(Transfer::Copy, &from, &to, &control);
        assert_eq!(done.unwrap_err().kind, Kind::Cancelled);
        assert!(steps.is_empty() && fs::read_dir(&to).unwrap().next().is_none());
    }

    #[test]
    fn fr11_a_paused_copy_waits_and_resumes() {
        let dir = tempfile::tempdir().unwrap();
        let from = tree(dir.path());
        let to = dir.path().join("to");
        let control = Arc::new(Control::default());
        control.pause(true);
        let (shared, source, target) = (control.clone(), from.clone(), to.clone());
        let job = std::thread::spawn(move || run(Transfer::Copy, &source, &target, &shared).0);
        std::thread::sleep(std::time::Duration::from_millis(100));
        assert!(!job.is_finished() && !to.join("from").exists());
        control.pause(false);
        job.join().unwrap().unwrap();
        assert_eq!(fs::read_to_string(to.join("from/sub/b.txt")).unwrap(), "bb");
    }

    #[test]
    fn fr9_a_taken_name_asks_and_keep_both_keeps_both() {
        let dir = tempfile::tempdir().unwrap();
        let from = tree(dir.path());
        let to = dir.path().join("to");
        fs::create_dir(to.join("from")).unwrap();
        let control = Arc::new(Control::default());
        let (shared, source, target) = (control.clone(), from.clone(), to.clone());
        let job = std::thread::spawn(move || run(Transfer::Copy, &source, &target, &shared).0);
        while control.conflict().is_none() {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        control.answer(Answer::KeepBoth, false);
        job.join().unwrap().unwrap();
        assert!(to.join("from copy/a.txt").exists() && to.join("from").exists());
    }

    #[test]
    fn fr9_a_folder_never_goes_inside_itself() {
        let dir = tempfile::tempdir().unwrap();
        let from = tree(dir.path());
        let (done, _) = run(
            Transfer::Move,
            &from,
            &from.join("sub"),
            &Control::default(),
        );
        assert_eq!(done.unwrap_err().code, "burrow-files-copy-intoItself");
    }
}

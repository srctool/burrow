// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! What was done, so it can be taken back. Undo and redo are the same act on two stacks:
//! reverting a step yields the step that reverts it.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::ops::{Control, move_entry, taken};
use crate::trash::{Trashed, restore, trash};
use crate::{Error, Kind, Result};

const KEEP: usize = 100;

/// Enough of an entry to see that it is still the one that was made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stamp {
    pub size: u64,
    pub modified: u64,
    pub entries: u64,
}

pub fn stamp(path: &Path) -> Stamp {
    let mut stamp = Stamp {
        size: 0,
        modified: 0,
        entries: 0,
    };
    add(path, &mut stamp);
    stamp
}

fn add(path: &Path, stamp: &mut Stamp) {
    let Ok(meta) = path.symlink_metadata() else {
        return;
    };
    stamp.entries += 1;
    if meta.is_dir() {
        for entry in fs::read_dir(path).into_iter().flatten().flatten() {
            add(&entry.path(), stamp);
        }
    } else {
        stamp.size += meta.len();
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs());
        stamp.modified = stamp.modified.max(modified);
    }
}

fn case_only(from: &Path, to: &Path) -> bool {
    from.parent() == to.parent()
        && from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Step {
    Moved { from: PathBuf, to: PathBuf },
    Created { path: PathBuf, stamp: Stamp },
    Trashed(Trashed),
}

fn changed(path: &Path) -> Error {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    Error::new(
        Kind::Conflict,
        "burrow-files-undo-changed",
        format!("{name} changed since, so nothing was undone."),
    )
}

impl Step {
    pub fn created(path: PathBuf) -> Self {
        let stamp = stamp(&path);
        Self::Created { path, stamp }
    }

    /// Every path the step would touch.
    pub fn paths(&self) -> Vec<&Path> {
        match self {
            Self::Moved { from, to } => vec![from, to],
            Self::Created { path, .. } => vec![path],
            Self::Trashed(item) => vec![&item.original],
        }
    }

    /// Whether reverting is still safe.
    fn check(&self) -> Result<()> {
        match self {
            Self::Moved { from, to } if !taken(to) || (taken(from) && !case_only(from, to)) => {
                Err(changed(to))
            }
            Self::Created { path, stamp: then } if stamp(path) != *then => Err(changed(path)),
            Self::Trashed(item) if taken(&item.original) => Err(changed(&item.original)),
            _ => Ok(()),
        }
    }

    fn revert(self) -> Result<Self> {
        match self {
            Self::Moved { from, to } => {
                move_entry(&to, &from, &Control::default())?;
                Ok(Self::Moved { from: to, to: from })
            }
            // To the Trash, not deleted, so redo can bring it back.
            Self::Created { path, .. } => Ok(Self::Trashed(trash(&path)?)),
            Self::Trashed(item) => {
                restore(&item)?;
                Ok(Self::created(item.original))
            }
        }
    }
}

/// Names an action from its steps. A step waiting to be redone is the reverse of what redo
/// does: redo trashes what is there, and brings back what was trashed.
fn name(steps: &[Step], redo: bool) -> String {
    let (mut moved, mut added, mut trashed) = (Vec::new(), Vec::new(), Vec::new());
    let mut renamed = true;
    for step in steps {
        match step {
            Step::Moved { from, to } => {
                renamed &= from.parent() == to.parent();
                moved.push(if redo { to } else { from });
            }
            Step::Created { path, .. } if redo => trashed.push(path),
            Step::Created { path, .. } => added.push(path),
            Step::Trashed(item) if redo => added.push(&item.original),
            Step::Trashed(item) => trashed.push(&item.original),
        }
    }
    let (verb, paths) = if !moved.is_empty() {
        (if renamed { "rename of" } else { "move of" }, moved)
    } else if !added.is_empty() {
        ("adding", added)
    } else {
        ("Move to Trash of", trashed)
    };
    match paths.as_slice() {
        [one] => {
            let file = one.file_name().unwrap_or_default().to_string_lossy();
            format!("{verb} {file}")
        }
        _ => format!("{verb} {} items", paths.len()),
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Journal {
    undo: Vec<Vec<Step>>,
    redo: Vec<Vec<Step>>,
    /// Moves made by undo and redo that no one has followed yet.
    #[serde(skip)]
    moved: Vec<(PathBuf, PathBuf)>,
}

impl Journal {
    /// The actions undo and redo would act on, as the menu says them ("move of 3 items").
    pub fn names(&self) -> (Option<String>, Option<String>) {
        (
            self.undo.last().map(|steps| name(steps, false)),
            self.redo.last().map(|steps| name(steps, true)),
        )
    }

    /// A finished action, newest last. Anything undone before it can't be redone now.
    pub fn record(&mut self, steps: Vec<Step>) {
        if steps.is_empty() {
            return;
        }
        self.redo.clear();
        self.undo.push(steps);
        if self.undo.len() > KEEP {
            self.undo.remove(0);
        }
    }

    pub fn can(&self) -> (bool, bool) {
        (!self.undo.is_empty(), !self.redo.is_empty())
    }

    /// What undo and redo have moved since the last call, as (from, to).
    pub fn take_moves(&mut self) -> Vec<(PathBuf, PathBuf)> {
        std::mem::take(&mut self.moved)
    }

    /// Takes back the newest action. `allowed` says whether a path is still Burrow's to touch.
    pub fn undo(&mut self, allowed: impl Fn(&Path) -> bool) -> Result<bool> {
        Self::apply(&mut self.undo, &mut self.redo, &mut self.moved, allowed)
    }

    pub fn redo(&mut self, allowed: impl Fn(&Path) -> bool) -> Result<bool> {
        Self::apply(&mut self.redo, &mut self.undo, &mut self.moved, allowed)
    }

    fn apply(
        from: &mut Vec<Vec<Step>>,
        to: &mut Vec<Vec<Step>>,
        moved: &mut Vec<(PathBuf, PathBuf)>,
        allowed: impl Fn(&Path) -> bool,
    ) -> Result<bool> {
        let Some(steps) = from.last() else {
            return Ok(false);
        };
        if steps.iter().any(|s| s.paths().iter().any(|p| !allowed(p))) {
            return Err(Error::new(
                Kind::Denied,
                "burrow-files-undo-closed",
                "Open the folder where that happened, then undo.",
            ));
        }
        // A replace trashes the old entry and then fills its place: check each step only
        // when its turn comes, after the ones above it have been reverted.
        if let Some(first) = steps.last() {
            first.check()?;
        }
        let mut steps = from.pop().unwrap_or_default();
        let mut reverted = Vec::new();
        let mut failed = None;
        while let Some(step) = steps.pop() {
            match step.check().and_then(|()| step.clone().revert()) {
                Ok(back) => {
                    if let Step::Moved { from, to } = &back {
                        moved.push((from.clone(), to.clone()));
                    }
                    reverted.push(back);
                }
                Err(error) => {
                    steps.push(step);
                    failed = Some(error);
                    break;
                }
            }
        }
        if !steps.is_empty() {
            from.push(steps);
        }
        if !reverted.is_empty() {
            to.push(reverted);
        }
        failed.map_or(Ok(true), Err)
    }
}

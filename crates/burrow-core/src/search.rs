// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Names under the opened folders, kept in memory (spike S6). Rebuilt when it is old.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// Trees that are machine-made and huge aren't what a person looks for.
pub(crate) fn skipped(name: &str) -> bool {
    ["node_modules", ".git", "target"]
        .iter()
        .any(|s| name.eq_ignore_ascii_case(s))
}

/// Past this the walk stops and results say they are incomplete.
const MAX_NAMES: usize = 1_000_000;

#[derive(Debug, Default)]
pub struct Index {
    /// The lower-case name and the path.
    entries: Vec<(Box<str>, PathBuf)>,
    pub capped: bool,
}

impl Index {
    /// Walks `roots`, not following links. `seen` gets every path; `stop` ends the walk.
    pub fn build(roots: &[PathBuf], stop: &AtomicBool, mut seen: impl FnMut(&Path)) -> Self {
        let mut index = Self::default();
        let mut queue: Vec<PathBuf> = roots.to_vec();
        while let Some(dir) = queue.pop() {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                if index.entries.len() >= MAX_NAMES {
                    index.capped = true;
                    return index;
                }
                let name = entry.file_name().to_string_lossy().to_lowercase();
                let path = entry.path();
                seen(&path);
                let skip = skipped(&name);
                if !skip && entry.file_type().is_ok_and(|t| t.is_dir()) {
                    queue.push(path.clone());
                }
                index.entries.push((name.into_boxed_str(), path));
            }
        }
        index
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Names that hold every word of `query`, those that start with it first.
    pub fn search(&self, query: &str, limit: usize) -> Vec<&Path> {
        let query = query.to_lowercase();
        let words: Vec<&str> = query.split_whitespace().collect();
        if words.is_empty() {
            return Vec::new();
        }
        let mut starts = Vec::new();
        let mut holds = Vec::new();
        for (name, path) in &self.entries {
            if words.iter().all(|w| name.contains(w)) {
                if name.starts_with(words[0]) {
                    starts.push(path.as_path());
                    if starts.len() >= limit {
                        break;
                    }
                } else if holds.len() < limit {
                    holds.push(path.as_path());
                }
            }
        }
        starts.extend(holds);
        starts.truncate(limit);
        starts
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn fr12_names_are_found_in_folders_below_prefixes_first() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        fs::write(dir.path().join("sub/Report.txt"), "").unwrap();
        fs::write(dir.path().join("old report.txt"), "").unwrap();
        let index = Index::build(&[dir.path().to_owned()], &AtomicBool::new(false), |_| {});
        let found = index.search("repo", 10);
        assert_eq!(found.len(), 2);
        assert!(found[0].ends_with("sub/Report.txt"));
        assert_eq!(index.search("old txt", 10).len(), 1);
        assert!(index.search("  ", 10).is_empty());
    }
}

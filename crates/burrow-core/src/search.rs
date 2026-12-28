// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Names under the opened folders, kept in memory (spike S6). Saved after a walk, so the next
//! run can answer at once, and kept right by the changes the view reports.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// Past this the walk stops and results say they are incomplete.
const MAX_NAMES: usize = 1_000_000;
/// The first bytes of a saved index.
const SAVED: &str = "burrow-index 1";

/// Trees that are machine-made and huge aren't what a person looks for.
pub(crate) fn skipped(name: &str) -> bool {
    ["node_modules", ".git", "target"]
        .iter()
        .any(|s| name.eq_ignore_ascii_case(s))
}

fn lower(path: &Path) -> Box<str> {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase()
        .into_boxed_str()
}

#[derive(Debug, Clone, Default)]
pub struct Index {
    /// The lower-case name and the path.
    entries: Vec<(Box<str>, PathBuf)>,
    pub capped: bool,
}

impl Index {
    /// Walks `roots`, not following links. `seen` gets every path; `stop` ends the walk.
    pub fn build(roots: &[PathBuf], stop: &AtomicBool, mut seen: impl FnMut(&Path)) -> Self {
        let mut index = Self::default();
        index.walk(roots.to_vec(), stop, &mut seen);
        index
    }

    fn walk(&mut self, mut queue: Vec<PathBuf>, stop: &AtomicBool, seen: &mut dyn FnMut(&Path)) {
        while let Some(dir) = queue.pop() {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                if self.entries.len() >= MAX_NAMES {
                    self.capped = true;
                    return;
                }
                let path = entry.path();
                let name = lower(&path);
                seen(&path);
                if !skipped(&name) && entry.file_type().is_ok_and(|t| t.is_dir()) {
                    queue.push(path.clone());
                }
                self.entries.push((name, path));
            }
        }
    }

    /// Takes in paths that appeared, went away or were renamed under `roots`. Each is looked at
    /// on disk, so a report that is late or repeated does no harm.
    pub fn apply(&mut self, roots: &[PathBuf], changed: &[PathBuf], mut seen: impl FnMut(&Path)) {
        let mut wanted: Vec<&PathBuf> = changed
            .iter()
            .filter(|path| {
                roots.iter().any(|root| {
                    path.strip_prefix(root).is_ok_and(|rest| {
                        !rest.as_os_str().is_empty()
                            && !rest.parent().is_some_and(|folders| {
                                folders
                                    .components()
                                    .any(|c| skipped(&c.as_os_str().to_string_lossy()))
                            })
                    })
                })
            })
            .collect();
        if wanted.is_empty() {
            return;
        }
        // Folders come before what is in them.
        wanted.sort();
        wanted.dedup();
        let gone: HashSet<&Path> = wanted.iter().map(|p| p.as_path()).collect();
        self.entries
            .retain(|(_, path)| !path.ancestors().any(|a| gone.contains(a)));

        // Where the file system ignores case, the old spelling of a renamed file still answers.
        let mut spellings: HashMap<String, usize> = HashMap::new();
        for path in &wanted {
            *spellings
                .entry(path.to_string_lossy().to_lowercase())
                .or_default() += 1;
        }
        let mut walked: Vec<&Path> = Vec::new();
        for path in wanted {
            if walked.iter().any(|folder| path.starts_with(folder)) {
                continue;
            }
            let Ok(meta) = path.symlink_metadata() else {
                continue;
            };
            if spellings[&path.to_string_lossy().to_lowercase()] > 1 && !spelled(path) {
                continue;
            }
            if self.entries.len() >= MAX_NAMES {
                self.capped = true;
                return;
            }
            let name = lower(path);
            seen(path);
            let folder = meta.is_dir() && !skipped(&name);
            self.entries.push((name, path.clone()));
            if folder {
                walked.push(path);
                self.walk(vec![path.clone()], &AtomicBool::new(false), &mut seen);
            }
        }
    }

    /// Writes the names of `roots` to `file`, whole or not at all.
    ///
    /// # Errors
    ///
    /// When the file can't be written.
    pub fn save(&self, file: &Path, roots: &[PathBuf]) -> std::io::Result<()> {
        let mut out = format!("{SAVED}\0{}\0{}\0", u8::from(self.capped), roots.len());
        let paths = roots.iter().chain(self.entries.iter().map(|(_, p)| p));
        // A name that isn't Unicode is left for the next walk to find again.
        for path in paths.filter_map(|p| p.to_str()) {
            out.push_str(path);
            out.push('\0');
        }
        let part = file.with_extension("part");
        fs::write(&part, out)?;
        fs::rename(part, file)
    }

    /// The names saved for exactly these `roots`; `None` when there are none to trust.
    pub fn load(file: &Path, roots: &[PathBuf]) -> Option<Self> {
        let text = fs::read_to_string(file).ok()?;
        let mut parts = text.strip_suffix('\0')?.split('\0');
        if parts.next()? != SAVED {
            return None;
        }
        let capped = parts.next()? == "1";
        let count: usize = parts.next()?.parse().ok()?;
        if count != roots.len() || !roots.iter().all(|r| parts.next() == r.to_str()) {
            return None;
        }
        let entries = parts
            .take(MAX_NAMES)
            .map(|p| (lower(Path::new(p)), PathBuf::from(p)))
            .collect();
        Some(Self { entries, capped })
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

/// Whether the folder holds an entry under exactly this name.
fn spelled(path: &Path) -> bool {
    let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else {
        return false;
    };
    fs::read_dir(folder).is_ok_and(|entries| entries.flatten().any(|e| e.file_name() == name))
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

    fn built(dir: &Path) -> Index {
        Index::build(&[dir.to_owned()], &AtomicBool::new(false), |_| {})
    }

    #[test]
    fn fr12_a_saved_index_answers_again_for_the_same_folders_only() {
        let dir = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("kept.txt"), "").unwrap();
        let file = store.path().join("index.bin");
        let roots = [dir.path().to_owned()];
        built(dir.path()).save(&file, &roots).unwrap();
        let loaded = Index::load(&file, &roots).unwrap();
        assert_eq!(loaded.search("kept", 10), [dir.path().join("kept.txt")]);
        assert!(Index::load(&file, &[store.path().to_owned()]).is_none());
        fs::write(&file, "not an index").unwrap();
        assert!(Index::load(&file, &roots).is_none());
    }

    #[test]
    fn fr12_reported_changes_add_and_drop_names() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("old.txt"), "").unwrap();
        let roots = [dir.path().to_owned()];
        let mut index = built(dir.path());

        fs::rename(dir.path().join("old.txt"), dir.path().join("new.txt")).unwrap();
        fs::create_dir(dir.path().join("made")).unwrap();
        fs::write(dir.path().join("made/inside.txt"), "").unwrap();
        let changed = ["old.txt", "new.txt", "made"].map(|n| dir.path().join(n));
        index.apply(&roots, &changed, |_| {});
        assert!(index.search("old", 10).is_empty());
        assert_eq!(index.search("new", 10).len(), 1);
        assert_eq!(index.search("inside", 10).len(), 1);

        // The same report twice keeps one entry each.
        index.apply(&roots, &changed, |_| {});
        assert_eq!(index.len(), 3);

        fs::remove_dir_all(dir.path().join("made")).unwrap();
        index.apply(&roots, &[dir.path().join("made")], |_| {});
        assert_eq!(index.len(), 1);
    }

    #[test]
    fn fr12_changes_inside_machine_made_trees_are_left_out() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("node_modules")).unwrap();
        let roots = [dir.path().to_owned()];
        let mut index = built(dir.path());
        fs::write(dir.path().join("node_modules/dep.js"), "").unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("other.txt"), "").unwrap();
        let changed = [
            dir.path().join("node_modules/dep.js"),
            outside.path().join("other.txt"),
        ];
        index.apply(&roots, &changed, |_| {});
        assert_eq!(index.len(), 1);
    }
}

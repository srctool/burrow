// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The name index and the search for tagged files, each on its own thread. A question is
//! answered from what is there and says whether newer work is still running.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use burrow_core::location::Roots;
use burrow_core::search::Index;
use burrow_core::tags::Store;

use crate::service::save;

/// How long an index is good for before the next question walks again.
const FRESH: Duration = Duration::from_secs(30);
const RESULTS: usize = 500;

/// Gives the tagged files under a folder.
pub type Finder = fn(&Path) -> Vec<PathBuf>;
/// The folders a question was asked about, and when.
type Asked = Option<(Vec<PathBuf>, Instant)>;

#[derive(Default)]
struct State {
    index: Arc<Index>,
    /// The folders it was built from, and when.
    built: Option<(Vec<PathBuf>, Instant)>,
}

#[derive(Default)]
pub struct Find {
    state: Arc<Mutex<State>>,
    busy: Arc<AtomicBool>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Find {
    /// Walks the opened folders again when the index is old or they changed.
    pub fn refresh(&self, folders: Vec<PathBuf>) {
        let fresh = lock(&self.state)
            .built
            .as_ref()
            .is_some_and(|(of, at)| *of == folders && at.elapsed() < FRESH);
        if fresh || self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let (state, busy) = (self.state.clone(), self.busy.clone());
        std::thread::spawn(move || {
            // Names only: reading each file's tags too takes about a hundred times as long.
            let index = Index::build(&folders, &AtomicBool::new(false), |_| {});
            let mut state = lock(&state);
            state.index = Arc::new(index);
            state.built = Some((folders, Instant::now()));
            drop(state);
            busy.store(false, Ordering::SeqCst);
        });
    }

    pub fn busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }

    /// The paths whose name matches, and whether the walk stopped early.
    pub fn search(
        &self,
        roots: &Roots,
        query: &str,
        hidden: bool,
        within: Option<&Path>,
    ) -> (Vec<PathBuf>, bool) {
        let index = lock(&self.state).index.clone();
        let visible = |path: &Path| {
            hidden
                || roots.all().iter().all(|root| {
                    path.strip_prefix(&root.path).map_or(true, |rest| {
                        !rest
                            .components()
                            .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
                    })
                })
        };
        let found = index
            .search(query, RESULTS * 4)
            .into_iter()
            .filter(|path| within.is_none_or(|place| path.starts_with(place)))
            .filter(|path| visible(path) && path.symlink_metadata().is_ok())
            .take(RESULTS)
            .map(Path::to_owned)
            .collect();
        (found, index.capped)
    }
}

/// The files under a folder that the system knows to be tagged: Spotlight on macOS. Elsewhere
/// Burrow's own store is the only record, and there is nothing to ask.
fn system_tagged(folder: &Path) -> Vec<PathBuf> {
    if !cfg!(target_os = "macos") {
        return Vec::new();
    }
    std::process::Command::new("/usr/bin/mdfind")
        .arg("-0")
        .arg("-onlyin")
        .arg(folder)
        .arg("kMDItemUserTags == '*'")
        .output()
        .map(|out| {
            String::from_utf8_lossy(&out.stdout)
                .split('\0')
                .filter(|line| !line.is_empty())
                .map(PathBuf::from)
                .collect()
        })
        .unwrap_or_default()
}

/// Finds tagged files that no listing has shown yet, on its own thread, without a walk.
#[derive(Default)]
pub struct TagSearch {
    finder: Mutex<Option<Finder>>,
    asked: Arc<Mutex<Asked>>,
    busy: Arc<AtomicBool>,
}

impl TagSearch {
    pub fn set_finder(&self, finder: Finder) {
        *lock(&self.finder) = Some(finder);
    }

    /// Asks again when the answer is old or the opened folders changed.
    pub fn refresh(
        &self,
        folders: Vec<PathBuf>,
        tags: &Arc<Mutex<Store>>,
        tag_file: Option<PathBuf>,
    ) {
        let fresh = lock(&self.asked)
            .as_ref()
            .is_some_and(|(of, at)| *of == folders && at.elapsed() < FRESH);
        if fresh || self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let finder = lock(&self.finder).unwrap_or(system_tagged);
        let (asked, busy, tags) = (self.asked.clone(), self.busy.clone(), tags.clone());
        std::thread::spawn(move || {
            let mut paths: Vec<PathBuf> = folders.iter().flat_map(|f| finder(f)).collect();
            // What was tagged before and isn't now is read again too.
            paths.extend(
                lock(&tags)
                    .paths()
                    .into_iter()
                    .filter(|path| folders.iter().any(|f| path.starts_with(f))),
            );
            let mut changed = false;
            for path in paths {
                changed |= lock(&tags).seen(&path);
            }
            if changed {
                save(&lock(&tags), tag_file.as_deref());
            }
            *lock(&asked) = Some((folders, Instant::now()));
            busy.store(false, Ordering::SeqCst);
        });
    }

    pub fn busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }
}

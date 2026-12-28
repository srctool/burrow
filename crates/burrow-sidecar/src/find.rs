// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The name index, built on its own thread. A search answers from what is there (the saved
//! names at first) and says whether a newer walk is still running. While the view watches the
//! opened folders, the changes it reports keep the index right and no walk is needed again.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use burrow_core::location::Roots;
use burrow_core::search::Index;
use burrow_core::tags::Store;

use crate::service::save;

/// How long an index nobody watches over is good for before the next question walks again.
const FRESH: Duration = Duration::from_secs(30);
const RESULTS: usize = 500;

#[derive(Default)]
struct State {
    index: Arc<Index>,
    /// The folders it was built from, and when.
    built: Option<(Vec<PathBuf>, Instant)>,
    /// The folders whose changes are reported.
    watched: Vec<PathBuf>,
    /// Changes reported during a walk, for the index it is making.
    pending: Vec<PathBuf>,
    loaded: bool,
}

#[derive(Default)]
pub struct Find {
    state: Arc<Mutex<State>>,
    busy: Arc<AtomicBool>,
}

fn folders(roots: &Roots) -> Vec<PathBuf> {
    roots.all().iter().map(|r| r.path.clone()).collect()
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Find {
    /// Walks the opened folders again when the index is old or they changed.
    pub fn refresh(&self, roots: &Roots, tags: &Arc<Mutex<Store>>, storage: Option<&Path>) {
        let folders = folders(roots);
        let tag_file = storage.map(|s| s.join("tags.json"));
        let index_file = storage.map(|s| s.join("index.bin"));
        {
            let mut state = lock(&self.state);
            let fresh = state.built.as_ref().is_some_and(|(of, at)| {
                *of == folders && (state.watched == folders || at.elapsed() < FRESH)
            });
            if fresh || self.busy.swap(true, Ordering::SeqCst) {
                return;
            }
            if !state.loaded && index_file.is_some() {
                state.loaded = true;
                if let Some(saved) = index_file
                    .as_deref()
                    .and_then(|file| Index::load(file, &folders))
                {
                    state.index = Arc::new(saved);
                }
            }
        }
        let (state, busy, tags) = (self.state.clone(), self.busy.clone(), tags.clone());
        std::thread::spawn(move || {
            let mut changed = false;
            // The lock is taken per file, so listings stay quick during a walk.
            let mut seen = |path: &Path| changed |= lock(&tags).seen(path);
            let mut index = Index::build(&folders, &AtomicBool::new(false), &mut seen);
            if let Some(file) = &index_file {
                // Only a head start for the next run: a failed write costs that and no more.
                let _ = index.save(file, &folders);
            }
            let mut state = lock(&state);
            let pending = std::mem::take(&mut state.pending);
            index.apply(&folders, &pending, &mut seen);
            state.index = Arc::new(index);
            state.built = Some((folders, Instant::now()));
            if changed {
                save(&lock(&tags), tag_file.as_deref());
            }
            busy.store(false, Ordering::SeqCst);
        });
    }

    /// The view now reports the changes under every opened folder.
    pub fn watching(&self, roots: &Roots) {
        lock(&self.state).watched = folders(roots);
    }

    /// Changes were lost: the next question walks again.
    pub fn rescan(&self) {
        lock(&self.state).built = None;
    }

    pub fn changed(&self, roots: &Roots, paths: Vec<PathBuf>, tags: &Arc<Mutex<Store>>) {
        let mut state = lock(&self.state);
        if self.busy() {
            state.pending.extend_from_slice(&paths);
        }
        Arc::make_mut(&mut state.index).apply(&folders(roots), &paths, |path| {
            lock(tags).seen(path);
        });
    }

    pub fn busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }

    /// The paths whose name matches, and whether the walk stopped early.
    pub fn search(&self, roots: &Roots, query: &str, hidden: bool) -> (Vec<PathBuf>, bool) {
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
            .filter(|path| visible(path) && path.symlink_metadata().is_ok())
            .take(RESULTS)
            .map(Path::to_owned)
            .collect();
        (found, index.capped)
    }
}

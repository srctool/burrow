// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The name index, built on its own thread. A search answers from what is there and says
//! whether a newer walk is still running.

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
    pub fn refresh(
        &self,
        folders: Vec<PathBuf>,
        tags: &Arc<Mutex<Store>>,
        tag_file: Option<PathBuf>,
    ) {
        let fresh = lock(&self.state)
            .built
            .as_ref()
            .is_some_and(|(of, at)| *of == folders && at.elapsed() < FRESH);
        if fresh || self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let (state, busy, tags) = (self.state.clone(), self.busy.clone(), tags.clone());
        std::thread::spawn(move || {
            let mut changed = false;
            // The lock is taken per file, so listings stay quick during a walk.
            let index = Index::build(&folders, &AtomicBool::new(false), |path| {
                changed |= lock(&tags).seen(path);
            });
            if changed {
                save(&lock(&tags), tag_file.as_deref());
            }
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

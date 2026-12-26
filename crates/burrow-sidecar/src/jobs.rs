// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Running jobs, each on its own thread. A view asks `burrow.jobs` while any is running.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use burrow_core::ops::Control;
use burrow_core::undo::Step;
use burrow_core::{Kind, Result};
use serde_json::{Value, json};

#[derive(Debug, Default)]
struct Job {
    title: String,
    control: Arc<Control>,
    /// `None` while running.
    ended: Option<(&'static str, Option<String>)>,
}

#[derive(Default)]
pub struct Jobs {
    next: AtomicU64,
    all: Arc<Mutex<BTreeMap<u64, Job>>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Jobs {
    /// Starts `work`; `record` keeps what it did, whether or not it finished.
    pub fn start(
        &self,
        title: String,
        work: impl FnOnce(&Control, &mut Vec<Step>) -> Result<()> + Send + 'static,
        record: impl FnOnce(Vec<Step>) + Send + 'static,
    ) -> u64 {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let control = Arc::new(Control::default());
        lock(&self.all).insert(
            id,
            Job {
                title,
                control: control.clone(),
                ended: None,
            },
        );
        let all = self.all.clone();
        std::thread::spawn(move || {
            let mut steps = Vec::new();
            let done = work(&control, &mut steps);
            record(steps);
            let ended = match done {
                Ok(()) => ("done", None),
                Err(e) if e.kind == Kind::Cancelled => ("cancelled", None),
                Err(e) => ("failed", Some(e.message)),
            };
            if let Some(job) = lock(&all).get_mut(&id) {
                job.ended = Some(ended);
            }
        });
        id
    }

    pub fn control(&self, id: u64) -> Option<Arc<Control>> {
        lock(&self.all).get(&id).map(|j| j.control.clone())
    }

    /// Every job; one that has ended is told once and then forgotten.
    pub fn report(&self) -> Value {
        let mut all = lock(&self.all);
        let list: Vec<Value> = all
            .iter()
            .map(|(id, job)| {
                let progress = job.control.progress();
                let conflict = job.control.conflict();
                let (state, error) = match &job.ended {
                    Some((state, error)) => (*state, error.clone()),
                    None if conflict.is_some() => ("conflict", None),
                    None if job.control.paused() => ("paused", None),
                    None => ("running", None),
                };
                json!({
                    "id": id, "title": job.title, "state": state, "error": error,
                    "bytes": progress.bytes, "total": progress.total,
                    "current": progress.current, "conflict": conflict,
                    "pausable": job.control.pausable(),
                })
            })
            .collect();
        all.retain(|_, job| job.ended.is_none());
        json!({ "jobs": list })
    }
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The methods, synchronous and host-free so tests call them on temporary folders.

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use base64::Engine;
use burrow_core::jobs::{Transfer, discard_to_trash, transfer};
use burrow_core::location::Roots;
use burrow_core::ops::{Answer, entry_name, rename_new};
use burrow_core::undo::{Journal, Step};
use burrow_core::{Error, Kind, Result, list};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::jobs::Jobs;

pub const METHODS: &[&str] = &[
    "burrow.roots",
    "burrow.list",
    "burrow.info",
    "burrow.read",
    "burrow.session.get",
    "burrow.session.set",
    "burrow.copy",
    "burrow.move",
    "burrow.trash",
    "burrow.rename",
    "burrow.newFolder",
    "burrow.jobs",
    "burrow.job.pause",
    "burrow.job.cancel",
    "burrow.job.answer",
    "burrow.undo",
    "burrow.redo",
];

/// The most bytes one `burrow.read` answers; a view asks again for the rest.
pub const READ_MAX: u64 = 1 << 20;
const SESSION_MAX: usize = 256 * 1024;

#[derive(Default)]
pub struct Service {
    roots: Mutex<Option<Roots>>,
    storage: Mutex<Option<PathBuf>>,
    jobs: Jobs,
    journal: Arc<Mutex<Journal>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn params<T: DeserializeOwned>(args: Value) -> Result<T> {
    serde_json::from_value(args)
        .map_err(|e| Error::new(Kind::Invalid, "burrow-rpc-call-invalid", e.to_string()))
}

#[derive(Deserialize)]
struct ListParams {
    uri: String,
    #[serde(default)]
    hidden: bool,
}

#[derive(Deserialize)]
struct UriParams {
    uri: String,
}

#[derive(Deserialize)]
struct ReadParams {
    uri: String,
    #[serde(default)]
    offset: u64,
    length: Option<u64>,
}

#[derive(Deserialize)]
struct TransferParams {
    sources: Vec<String>,
    into: String,
}

#[derive(Deserialize)]
struct TrashParams {
    uris: Vec<String>,
}

#[derive(Deserialize)]
struct NameParams {
    uri: String,
    name: String,
}

#[derive(Deserialize)]
struct PauseParams {
    id: u64,
    paused: bool,
}

#[derive(Deserialize)]
struct IdParams {
    id: u64,
}

#[derive(Deserialize)]
struct AnswerParams {
    id: u64,
    answer: Answer,
    #[serde(default)]
    all: bool,
}

#[derive(Deserialize)]
struct SessionParams {
    session: Value,
}

impl Service {
    pub fn set_roots(&self, roots: Roots) {
        *lock(&self.roots) = Some(roots);
    }

    pub fn has_roots(&self) -> bool {
        lock(&self.roots).is_some()
    }

    /// Where Burrow keeps its own files; what could be undone last time still can.
    pub fn set_storage(&self, path: PathBuf) {
        if let Some(journal) = fs::read(path.join("undo.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        {
            *lock(&self.journal) = journal;
        }
        *lock(&self.storage) = Some(path);
    }

    pub fn has_storage(&self) -> bool {
        lock(&self.storage).is_some()
    }

    fn roots(&self) -> Roots {
        lock(&self.roots).clone().unwrap_or_default()
    }

    fn session_file(&self) -> Option<PathBuf> {
        lock(&self.storage).as_ref().map(|s| s.join("session.json"))
    }

    fn undo_file(&self) -> Option<PathBuf> {
        lock(&self.storage).as_ref().map(|s| s.join("undo.json"))
    }

    /// Records what an action did, in memory and on disk.
    fn recorder(&self) -> impl FnOnce(Vec<Step>) + Send + 'static {
        let (journal, file) = (self.journal.clone(), self.undo_file());
        move |steps| {
            let mut journal = lock(&journal);
            journal.record(steps);
            keep(file.as_deref(), &journal);
        }
    }

    fn transfer(&self, what: Transfer, p: TransferParams) -> Result<Value> {
        let roots = self.roots();
        let into = roots.resolve(&p.into)?;
        let sources = entries(&roots, &p.sources)?;
        let verb = match what {
            Transfer::Copy => "Copying",
            Transfer::Move => "Moving",
        };
        let id = self.jobs.start(
            title(verb, &sources),
            move |control, steps| transfer(what, &sources, &into, control, steps),
            self.recorder(),
        );
        Ok(json!({ "job": id }))
    }

    fn control(&self, id: u64) -> Result<Arc<burrow_core::ops::Control>> {
        self.jobs.control(id).ok_or_else(|| {
            Error::new(
                Kind::NotFound,
                "burrow-files-job-gone",
                "That job has already ended.",
            )
        })
    }

    fn step_back(&self, redo: bool) -> Result<Value> {
        let roots = self.roots();
        let allowed = |path: &Path| roots.uri_of(path).is_some();
        let mut journal = lock(&self.journal);
        let done = if redo {
            journal.redo(allowed)
        } else {
            journal.undo(allowed)
        };
        keep(self.undo_file().as_deref(), &journal);
        Ok(json!({ "done": done? }))
    }

    pub fn handle(&self, method: &str, args: Value) -> Result<Value> {
        match method {
            "burrow.roots" => {
                let roots: Vec<Value> = self
                    .roots()
                    .all()
                    .iter()
                    .map(|r| json!({ "uri": r.uri, "name": r.name }))
                    .collect();
                Ok(json!({ "roots": roots }))
            }
            "burrow.list" => {
                let p: ListParams = params(args)?;
                let roots = self.roots();
                let path = roots.resolve(&p.uri)?;
                Ok(json!({ "items": list::folder(&roots, &path, p.hidden)? }))
            }
            "burrow.info" => {
                let p: UriParams = params(args)?;
                let roots = self.roots();
                let path = roots.resolve(&p.uri)?;
                let meta = fs::metadata(&path)
                    .map_err(|e| Error::io("burrow-browse-info-failed", &path, &e))?;
                let created = meta
                    .created()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64);
                Ok(json!({
                    "item": list::item(&roots, &path),
                    "created": created,
                    "readonly": meta.permissions().readonly(),
                }))
            }
            "burrow.read" => self.read(params(args)?),
            "burrow.session.get" => {
                let session = self
                    .session_file()
                    .and_then(|f| fs::read(f).ok())
                    .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
                Ok(json!({ "session": session }))
            }
            "burrow.session.set" => {
                let p: SessionParams = params(args)?;
                let text = p.session.to_string();
                if text.len() > SESSION_MAX {
                    return Err(Error::new(
                        Kind::Invalid,
                        "burrow-session-save-tooBig",
                        "The session is too big to keep.",
                    ));
                }
                if let Some(file) = self.session_file() {
                    let dir = file.parent().map(PathBuf::from).unwrap_or_default();
                    fs::create_dir_all(&dir)
                        .and_then(|()| fs::write(&file, text))
                        .map_err(|e| Error::io("burrow-session-save-failed", &file, &e))?;
                }
                Ok(json!({}))
            }
            "burrow.copy" => self.transfer(Transfer::Copy, params(args)?),
            "burrow.move" => self.transfer(Transfer::Move, params(args)?),
            "burrow.trash" => {
                let p: TrashParams = params(args)?;
                let sources = entries(&self.roots(), &p.uris)?;
                let id = self.jobs.start(
                    title("Trashing", &sources),
                    move |control, steps| discard_to_trash(&sources, control, steps),
                    self.recorder(),
                );
                Ok(json!({ "job": id }))
            }
            "burrow.rename" => {
                let p: NameParams = params(args)?;
                let roots = self.roots();
                let from = roots.resolve_entry(&p.uri)?;
                let to = from.with_file_name(entry_name(&p.name)?);
                if to != from {
                    rename_new(&from, &to)?;
                    self.recorder()(vec![Step::Moved {
                        from,
                        to: to.clone(),
                    }]);
                }
                Ok(json!({ "uri": roots.uri_of(&to) }))
            }
            "burrow.newFolder" => {
                let p: NameParams = params(args)?;
                let roots = self.roots();
                let made = roots.resolve(&p.uri)?.join(entry_name(&p.name)?);
                fs::create_dir(&made)
                    .map_err(|e| Error::io("burrow-files-newFolder-failed", &made, &e))?;
                self.recorder()(vec![Step::created(made.clone())]);
                Ok(json!({ "uri": roots.uri_of(&made) }))
            }
            "burrow.jobs" => {
                let mut report = self.jobs.report();
                let (undo, redo) = lock(&self.journal).can();
                report["canUndo"] = undo.into();
                report["canRedo"] = redo.into();
                Ok(report)
            }
            "burrow.job.pause" => {
                let p: PauseParams = params(args)?;
                self.control(p.id)?.pause(p.paused);
                Ok(json!({}))
            }
            "burrow.job.cancel" => {
                let p: IdParams = params(args)?;
                self.control(p.id)?.cancel();
                Ok(json!({}))
            }
            "burrow.job.answer" => {
                let p: AnswerParams = params(args)?;
                self.control(p.id)?.answer(p.answer, p.all);
                Ok(json!({}))
            }
            "burrow.undo" => self.step_back(false),
            "burrow.redo" => self.step_back(true),
            other => Err(Error::new(
                Kind::Invalid,
                "burrow-rpc-call-unknown",
                format!("Burrow doesn't serve {other}."),
            )),
        }
    }

    fn read(&self, p: ReadParams) -> Result<Value> {
        let path = self.roots().resolve(&p.uri)?;
        let fail = |e: std::io::Error| Error::io("burrow-preview-read-failed", &path, &e);
        // A pipe or a device would block or never end.
        let meta = fs::metadata(&path).map_err(fail)?;
        if !meta.is_file() {
            return Err(Error::new(
                Kind::Invalid,
                "burrow-preview-read-notFile",
                "Only a file has contents to show.",
            ));
        }
        let mut file = fs::File::open(&path).map_err(fail)?;
        file.seek(SeekFrom::Start(p.offset)).map_err(fail)?;
        let mut bytes = Vec::new();
        file.take(p.length.unwrap_or(READ_MAX).min(READ_MAX))
            .read_to_end(&mut bytes)
            .map_err(fail)?;
        Ok(json!({
            "data": base64::engine::general_purpose::STANDARD.encode(bytes),
            "size": meta.len(),
        }))
    }
}

/// The entries behind the addresses, as themselves: a link is moved or trashed, not its target.
fn entries(roots: &Roots, uris: &[String]) -> Result<Vec<PathBuf>> {
    uris.iter().map(|uri| roots.resolve_entry(uri)).collect()
}

fn title(verb: &str, sources: &[PathBuf]) -> String {
    match sources {
        [one] => format!(
            "{verb} {}",
            one.file_name().unwrap_or_default().to_string_lossy()
        ),
        many => format!("{verb} {} items", many.len()),
    }
}

/// Saved through a temporary file, so a crash never leaves half a journal.
fn keep(file: Option<&Path>, journal: &Journal) {
    let Some(file) = file else { return };
    let part = file.with_extension("part");
    let saved = serde_json::to_vec(journal)
        .map_err(std::io::Error::other)
        .and_then(|bytes| {
            fs::create_dir_all(file.parent().unwrap_or(Path::new(".")))?;
            fs::write(&part, bytes)?;
            fs::rename(&part, file)
        });
    if let Err(e) = saved {
        eprintln!("burrow: couldn't save {}: {e}", file.display());
    }
}

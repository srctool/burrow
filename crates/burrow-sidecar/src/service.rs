// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The methods, synchronous and host-free so tests call them on temporary folders.

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use base64::Engine;
use burrow_core::location::Roots;
use burrow_core::{Error, Kind, Result, list};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

pub const METHODS: &[&str] = &[
    "burrow.roots",
    "burrow.list",
    "burrow.info",
    "burrow.read",
    "burrow.session.get",
    "burrow.session.set",
];

/// The most bytes one `burrow.read` answers; a view asks again for the rest.
pub const READ_MAX: u64 = 1 << 20;
const SESSION_MAX: usize = 256 * 1024;

#[derive(Default)]
pub struct Service {
    roots: Mutex<Option<Roots>>,
    storage: Mutex<Option<PathBuf>>,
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

    pub fn set_storage(&self, path: PathBuf) {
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

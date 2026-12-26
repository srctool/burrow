// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! What the sidecar remembers about archives: their listings, and the passwords typed this run.
//! A password is kept in memory only.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

use burrow_core::archive::{self, Entry};
use burrow_core::list::{EntryKind, Item};
use burrow_core::{Error, Result};

#[derive(Debug)]
struct Listed {
    size: u64,
    modified: Option<SystemTime>,
    entries: Arc<Vec<Entry>>,
}

#[derive(Debug, Default, Clone)]
pub struct Archives {
    listed: Arc<Mutex<HashMap<PathBuf, Listed>>>,
    passwords: Arc<Mutex<HashMap<PathBuf, String>>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Archives {
    pub fn password(&self, archive: &Path) -> Option<String> {
        lock(&self.passwords).get(archive).cloned()
    }

    pub fn unlock(&self, archive: &Path, password: String) {
        lock(&self.passwords).insert(archive.to_owned(), password);
        lock(&self.listed).remove(archive);
    }

    pub fn forget(&self, archive: &Path) {
        lock(&self.passwords).remove(archive);
    }

    /// The archive's entries, read again only when the file changed.
    pub fn entries(&self, archive: &Path) -> Result<Arc<Vec<Entry>>> {
        let meta = std::fs::metadata(archive)
            .map_err(|e| Error::io("burrow-archive-open-failed", archive, &e))?;
        let (size, modified) = (meta.len(), meta.modified().ok());
        if let Some(kept) = lock(&self.listed).get(archive)
            && (kept.size, kept.modified) == (size, modified)
        {
            return Ok(kept.entries.clone());
        }
        let password = self.password(archive);
        let entries = Arc::new(archive::entries(archive, password.as_deref()).inspect_err(
            |e| {
                if e.code == "burrow-archive-open-password" {
                    self.forget(archive);
                }
            },
        )?);
        lock(&self.listed).insert(
            archive.to_owned(),
            Listed {
                size,
                modified,
                entries: entries.clone(),
            },
        );
        Ok(entries)
    }

    /// The items of a folder inside an archive; `uri` is that folder's address.
    pub fn list(&self, archive: &Path, inner: &str, uri: &str, hidden: bool) -> Result<Vec<Item>> {
        let entries = self.entries(archive)?;
        let uri = uri.trim_end_matches('/');
        Ok(archive::children(&entries, inner)
            .into_iter()
            .filter(|child| hidden || !child.name.starts_with('.'))
            .map(|child| Item {
                uri: format!("{uri}/{}", child.name),
                hidden: child.name.starts_with('.'),
                kind: if child.folder {
                    EntryKind::Folder
                } else {
                    EntryKind::File
                },
                name: child.name,
                size: child.size,
                modified: child.modified,
                link: false,
                inside: true,
                tags: Vec::new(),
            })
            .collect())
    }
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The system Trash, and back out of it (spike S3).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{Error, Kind, Result};

/// What brings a trashed entry back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Trashed {
    pub original: PathBuf,
    /// Where it is now (macOS), or the Trash's own id (Windows, Linux).
    pub at: PathBuf,
}

fn failed(path: &Path, why: impl std::fmt::Display) -> Error {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    Error::new(
        Kind::Io,
        "burrow-files-trash-failed",
        format!("{name}: {why}"),
    )
}

#[cfg(target_os = "macos")]
pub fn trash(path: &Path) -> Result<Trashed> {
    use objc2::rc::Retained;
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    let text = path
        .to_str()
        .ok_or_else(|| failed(path, "its name isn't text"))?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(text));
    let mut out: Option<Retained<NSURL>> = None;
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut out))
        .map_err(|e| failed(path, e.localizedDescription()))?;
    let at = out
        .and_then(|u| u.path())
        .ok_or_else(|| failed(path, "the Trash didn't say where it went"))?;
    Ok(Trashed {
        original: path.to_owned(),
        at: PathBuf::from(at.to_string()),
    })
}

#[cfg(target_os = "macos")]
pub fn restore(item: &Trashed) -> Result<()> {
    crate::ops::rename_new(&item.at, &item.original)
}

#[cfg(not(target_os = "macos"))]
pub fn trash(path: &Path) -> Result<Trashed> {
    use trash::os_limited;

    let before: Vec<_> = os_limited::list()
        .map_err(|e| failed(path, e))?
        .into_iter()
        .map(|i| i.id)
        .collect();
    trash::delete(path).map_err(|e| failed(path, e))?;
    // The new entry for this path is the one that wasn't there before.
    let made = os_limited::list()
        .map_err(|e| failed(path, e))?
        .into_iter()
        .find(|i| i.original_path() == path && !before.contains(&i.id))
        .ok_or_else(|| {
            failed(
                path,
                "it went to the Trash but can't be found there to undo",
            )
        })?;
    Ok(Trashed {
        original: path.to_owned(),
        at: PathBuf::from(made.id),
    })
}

#[cfg(not(target_os = "macos"))]
pub fn restore(item: &Trashed) -> Result<()> {
    use trash::os_limited;

    if item.original.symlink_metadata().is_ok() {
        return Err(failed(&item.original, "something else has that name now"));
    }
    let found = os_limited::list()
        .map_err(|e| failed(&item.original, e))?
        .into_iter()
        .find(|i| Path::new(&i.id) == item.at)
        .ok_or_else(|| failed(&item.original, "it is no longer in the Trash"))?;
    os_limited::restore_all([found]).map_err(|e| failed(&item.original, e))
}

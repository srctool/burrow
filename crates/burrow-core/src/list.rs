// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! One folder's entries. Order is the view's job.

use std::fs::{self, Metadata};
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::location::{Roots, addressable};
use crate::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EntryKind {
    Folder,
    File,
    /// A file that opens like a folder.
    Archive,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Item {
    pub uri: String,
    pub name: String,
    pub kind: EntryKind,
    pub size: u64,
    /// Milliseconds since 1970.
    pub modified: u64,
    pub hidden: bool,
    pub link: bool,
    /// Inside an archive: there to see and extract, not to change.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub inside: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

pub fn millis(meta: &Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

#[cfg(target_os = "macos")]
fn flagged_hidden(meta: &Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    const UF_HIDDEN: u32 = 0x8000;
    meta.st_flags() & UF_HIDDEN != 0
}

#[cfg(windows)]
fn flagged_hidden(meta: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0
}

#[cfg(not(any(target_os = "macos", windows)))]
fn flagged_hidden(_: &Metadata) -> bool {
    false
}

/// The entry at `path`, or `None` when it vanished or its name can't be written in an address.
pub fn item(roots: &Roots, path: &Path) -> Option<Item> {
    let name = path.file_name()?.to_str().filter(|n| addressable(n))?;
    let own = fs::symlink_metadata(path).ok()?;
    let link = own.is_symlink();
    let meta = if link {
        fs::metadata(path).unwrap_or_else(|_| own.clone())
    } else {
        own.clone()
    };
    let kind = if meta.is_dir() {
        EntryKind::Folder
    } else if crate::archive::is_archive_name(name) {
        EntryKind::Archive
    } else {
        EntryKind::File
    };
    Some(Item {
        uri: roots.uri_of(path)?,
        name: name.to_owned(),
        kind,
        size: if meta.is_dir() { 0 } else { meta.len() },
        modified: millis(&meta),
        hidden: name.starts_with('.') || flagged_hidden(&own),
        link,
        inside: false,
        tags: Vec::new(),
    })
}

/// The entries of the folder at `path`.
pub fn folder(roots: &Roots, path: &Path, hidden: bool) -> Result<Vec<Item>> {
    let entries =
        fs::read_dir(path).map_err(|e| Error::io("burrow-browse-list-failed", path, &e))?;
    Ok(entries
        .filter_map(|entry| item(roots, &entry.ok()?.path()))
        .filter(|item| hidden || !item.hidden)
        .collect())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::location::Root;

    #[test]
    fn fr4_a_listing_says_what_each_entry_is_and_hides_dot_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.txt"), "abc").unwrap();
        fs::write(dir.path().join(".secret"), "").unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        let roots = Roots::new(vec![Root::new("croft://local/p1", "p", dir.path())]);
        let mut shown = folder(&roots, dir.path(), false).unwrap();
        shown.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(shown.len(), 2);
        assert_eq!((shown[0].kind, shown[0].size), (EntryKind::File, 3));
        assert_eq!(shown[1].kind, EntryKind::Folder);
        assert_eq!(shown[1].uri, "croft://local/p1/sub");
        assert_eq!(folder(&roots, dir.path(), true).unwrap().len(), 3);
    }
}

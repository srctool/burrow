// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! One folder's entries. Order is the view's job.

use std::collections::VecDeque;
use std::fs::{self, Metadata};
use std::path::{Path, PathBuf};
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

/// How many files are in the folder at `path` and below it, hidden ones too: what goes with it.
/// A link counts as one and isn't followed; a folder that can't be read counts as none.
#[must_use]
pub fn count_files(path: &Path) -> u64 {
    let mut folders = vec![path.to_path_buf()];
    let mut files = 0;
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            match entry.file_type() {
                Ok(kind) if kind.is_dir() => folders.push(entry.path()),
                _ => files += 1,
            }
        }
    }
    files
}

const MEDIA: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "ico", "heic", "heif", "tif",
    "tiff", "mp4", "m4v", "webm", "mov", "mkv", "ogv",
];

/// Whether a file of this name is a picture or a video.
#[must_use]
pub fn is_media(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| MEDIA.iter().any(|m| e.eq_ignore_ascii_case(m)))
}

/// The pictures and videos in the folder at `path` and in every folder below it, the shallow ones
/// first, and whether there were more than `most`. Linked folders aren't walked, and neither are
/// the machine-made trees that search leaves out.
pub fn media(roots: &Roots, path: &Path, hidden: bool, most: usize) -> Result<(Vec<Item>, bool)> {
    let top = fs::read_dir(path).map_err(|e| Error::io("burrow-browse-list-failed", path, &e))?;
    let mut files = Vec::new();
    let mut folders: VecDeque<PathBuf> = VecDeque::new();
    let mut reading = Some(top);
    loop {
        let entries = match reading.take() {
            Some(entries) => entries,
            // A folder below that can't be read is left out.
            None => match folders.pop_front() {
                Some(folder) => match fs::read_dir(&folder) {
                    Ok(entries) => entries,
                    Err(_) => continue,
                },
                None => break,
            },
        };
        for entry in entries.flatten() {
            let Some(found) = item(roots, &entry.path()) else {
                continue;
            };
            if found.hidden && !hidden {
                continue;
            }
            if found.kind == EntryKind::Folder {
                if !found.link && !crate::search::skipped(&found.name) {
                    folders.push_back(entry.path());
                }
            } else if is_media(&found.name) {
                if files.len() >= most {
                    return Ok((files, true));
                }
                files.push(found);
            }
        }
    }
    Ok((files, false))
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

    fn roots(dir: &Path) -> Roots {
        Roots::new(vec![Root::new("croft://local/p1", "p", dir)])
    }

    #[test]
    fn fr38_a_media_tree_holds_the_pictures_and_videos_of_every_subfolder() {
        let dir = tempfile::tempdir().unwrap();
        for folder in ["a/deep", ".hidden", "node_modules"] {
            fs::create_dir_all(dir.path().join(folder)).unwrap();
        }
        for file in [
            "top.PNG",
            "a/one.mp4",
            "a/deep/two.jpg",
            "a/notes.md",
            "a/song.mp3",
            ".hidden/no.png",
            "node_modules/no.png",
        ] {
            fs::write(dir.path().join(file), "x").unwrap();
        }
        let (items, capped) = media(&roots(dir.path()), dir.path(), false, 100).unwrap();
        let mut names: Vec<&str> = items.iter().map(|i| i.name.as_str()).collect();
        names.sort_unstable();
        assert_eq!(names, ["one.mp4", "top.PNG", "two.jpg"]);
        assert!(!capped);
        let all = media(&roots(dir.path()), dir.path(), true, 100).unwrap().0;
        assert_eq!(all.len(), 4);
    }

    #[test]
    fn fr38_a_big_media_tree_keeps_the_shallow_files_and_says_it_stopped() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        fs::write(dir.path().join("sub/deep.png"), "x").unwrap();
        fs::write(dir.path().join("top.png"), "x").unwrap();
        let (items, capped) = media(&roots(dir.path()), dir.path(), false, 1).unwrap();
        assert_eq!(items[0].name, "top.png");
        assert!(capped);
    }

    #[cfg(unix)]
    #[test]
    fn fr38_a_linked_folder_is_not_walked() {
        let dir = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(dir.path(), dir.path().join("loop")).unwrap();
        fs::write(dir.path().join("a.png"), "x").unwrap();
        let found = media(&roots(dir.path()), dir.path(), false, 100).unwrap().0;
        assert_eq!(found.len(), 1);
    }
}

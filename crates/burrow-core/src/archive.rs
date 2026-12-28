// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Archives open like folders and are extracted, read-only, with Bale's engine.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, UNIX_EPOCH};

use bale_core::extract::{Answer as BaleAnswer, Reply, Selection, extract as bale_extract};
pub use bale_core::formats::Entry;
use bale_core::formats::{self, EntryKind as BaleKind};
use bale_core::safety::Limits;

use crate::jobs::{Transfer, transfer};
use crate::location::addressable;
use crate::ops::{Control, cancelled, discard, taken};
use crate::undo::Step;
use crate::{Error, Kind, Result};

const ENDINGS: [&str; 10] = [
    ".zip", ".7z", ".rar", ".tar", ".tar.gz", ".tgz", ".tar.bz2", ".tbz2", ".tar.xz", ".txz",
];

pub fn is_archive_name(name: &str) -> bool {
    let name = name.to_lowercase();
    ENDINGS.iter().any(|end| name.ends_with(end))
}

/// An archive's name without its ending, for the folder it is extracted to.
pub fn stem(name: &str) -> &str {
    let lower = name.to_ascii_lowercase();
    ENDINGS
        .iter()
        .rev()
        .find(|end| lower.ends_with(*end))
        .map(|end| &name[..name.len() - end.len()])
        .filter(|stem| !stem.is_empty())
        .unwrap_or(name)
}

/// The archive a path goes into and the rest, `/`-separated and empty at the archive's top.
pub fn split(path: &Path) -> Option<(PathBuf, String)> {
    let mut inside: Vec<String> = Vec::new();
    let mut at = path;
    loop {
        if let Ok(meta) = fs::metadata(at) {
            let named = at
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(is_archive_name);
            if !meta.is_file() || !named {
                return None;
            }
            inside.reverse();
            return Some((at.to_owned(), inside.join("/")));
        }
        inside.push(at.file_name()?.to_str()?.to_owned());
        at = at.parent()?;
    }
}

fn error(e: bale_core::Error) -> Error {
    use bale_core::Error as Bale;
    let (kind, code) = match &e {
        Bale::PasswordWrong | Bale::PasswordWrongFor(_) => {
            (Kind::Denied, "burrow-archive-open-password")
        }
        Bale::Unsupported(_) | Bale::Damaged(_) => {
            (Kind::Invalid, "burrow-archive-open-unsupported")
        }
        Bale::VolumeMissing(_) => (Kind::NotFound, "burrow-archive-open-partMissing"),
        Bale::Refused(_) => (Kind::Denied, "burrow-archive-extract-refused"),
        Bale::Cancelled => return cancelled(),
        Bale::Io(_) => (Kind::Io, "burrow-archive-open-failed"),
    };
    Error::new(kind, code, e.to_string())
}

pub fn entries(archive: &Path, password: Option<&str>) -> Result<Vec<Entry>> {
    formats::open(archive, password)
        .and_then(|mut reader| reader.entries())
        .map_err(error)
}

/// An entry's path with one kind of separator and nothing to skip over.
fn plain(path: &str) -> String {
    path.split(['/', '\\'])
        .filter(|p| !matches!(*p, "" | "."))
        .collect::<Vec<_>>()
        .join("/")
}

/// One thing directly inside a folder of an archive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Child {
    pub name: String,
    pub folder: bool,
    pub size: u64,
    /// Milliseconds since 1970.
    pub modified: u64,
}

/// What is directly inside `folder`. Folders an archive only implies are listed too; names that
/// can't be written in an address are left out.
pub fn children(entries: &[Entry], folder: &str) -> Vec<Child> {
    let prefix = if folder.is_empty() {
        String::new()
    } else {
        format!("{folder}/")
    };
    let mut found = std::collections::BTreeMap::<String, Child>::new();
    for entry in entries {
        let path = plain(&entry.path);
        let Some(rest) = path.strip_prefix(&prefix) else {
            continue;
        };
        let (name, deeper) = match rest.split_once('/') {
            Some((name, _)) => (name, true),
            None => (rest, false),
        };
        if !addressable(name) {
            continue;
        }
        let folder = deeper || entry.kind == BaleKind::Dir;
        let child = found.entry(name.to_owned()).or_insert_with(|| Child {
            name: name.to_owned(),
            folder,
            size: 0,
            modified: 0,
        });
        child.folder |= folder;
        if !deeper {
            child.size = if folder { 0 } else { entry.size.unwrap_or(0) };
            child.modified = entry
                .modified
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
        }
    }
    found.into_values().collect()
}

fn under(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// Tries `password` on the archive: its listing and, where an entry is locked, the first such
/// entry. An archive with nothing locked takes any.
///
/// # Errors
///
/// `burrow-archive-open-password` when it is wrong.
pub fn check_password(archive: &Path, password: &str) -> Result<()> {
    let listed = entries(archive, Some(password))?;
    let Some(locked) = listed
        .iter()
        .find(|e| e.encrypted && e.size.is_none_or(|size| size > 0))
    else {
        return Ok(());
    };
    let mut reader = formats::open(archive, Some(password)).map_err(error)?;
    let mut read = false;
    let done = reader.visit_wanted(&|path| path == locked.path, &mut |entry, data| {
        std::io::copy(data, &mut std::io::sink())?;
        if entry.path != locked.path {
            return Ok(());
        }
        read = true;
        // Read through, so there is no need to go on.
        Err(bale_core::Error::Cancelled)
    });
    match done {
        _ if read => Ok(()),
        Ok(()) => Ok(()),
        // A wrong password can also show as data that makes no sense.
        Err(_) => Err(password_needed(archive)),
    }
}

/// Whether any of the `wanted` entries (all when empty) is behind a password.
pub fn needs_password(entries: &[Entry], wanted: &[String]) -> bool {
    entries
        .iter()
        .any(|e| e.encrypted && selected(wanted, &e.path))
}

fn selected(wanted: &[String], path: &str) -> bool {
    wanted.is_empty() || wanted.iter().any(|w| under(&plain(path), w))
}

pub fn password_needed(archive: &Path) -> Error {
    let name = archive.file_name().unwrap_or_default().to_string_lossy();
    Error::new(
        Kind::Denied,
        "burrow-archive-open-password",
        format!("{name} needs its password."),
    )
}

/// Puts the `wanted` entries of an archive (all of it when empty) into the folder `into`, asking
/// about taken names as a copy does. It unpacks beside the target first, so a failure or a cancel
/// leaves nothing.
pub fn extract(
    archive: &Path,
    password: Option<&str>,
    wanted: &[String],
    into: &Path,
    control: &Control,
    steps: &mut Vec<Step>,
) -> Result<()> {
    let name = archive
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("archive");
    let listed = entries(archive, password)?;
    if password.is_none() && needs_password(&listed, wanted) {
        return Err(password_needed(archive));
    }
    control.set_pausable(false);
    control.total(
        listed
            .iter()
            .filter(|e| selected(wanted, &e.path))
            .filter_map(|e| e.size)
            .sum(),
    );
    control.current(name);

    let staging = staging_in(into)?;
    let done = unpack(archive, password, wanted, &staging, control).and_then(|refused| {
        let items: Vec<PathBuf> = if wanted.is_empty() {
            vec![staging.join(stem(name))]
        } else {
            wanted
                .iter()
                .map(|w| staging.join(stem(name)).join(w))
                .collect()
        };
        let items: Vec<PathBuf> = items.into_iter().filter(|p| taken(p)).collect();
        let mut moved = Vec::new();
        // The bytes were counted while unpacking; the move into place counts for nothing.
        control.counting(false);
        let placed = transfer(Transfer::Move, &items, into, control, &mut moved);
        control.counting(true);
        // To undo an extraction is to take away what it made.
        steps.extend(moved.into_iter().map(|step| match step {
            Step::Moved { to, .. } => Step::created(to),
            other => other,
        }));
        placed?;
        if refused > 0 {
            return Err(Error::new(
                Kind::Denied,
                "burrow-archive-extract-refused",
                format!("Extracted, but {refused} unsafe entries were left out."),
            ));
        }
        Ok(())
    });
    discard(&staging);
    done
}

/// A new, hidden folder in `into` to unpack in.
fn staging_in(into: &Path) -> Result<PathBuf> {
    let mut number = 0_u32;
    loop {
        let path = into.join(format!(".burrow-part-{}-{number}", std::process::id()));
        match fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => number += 1,
            Err(e) => return Err(Error::io("burrow-archive-extract-failed", into, &e)),
        }
    }
}

/// Unpacks into `staging/<stem>`, watching for a cancel. Returns how many entries were refused.
fn unpack(
    archive: &Path,
    password: Option<&str>,
    wanted: &[String],
    staging: &Path,
    control: &Control,
) -> Result<usize> {
    let name = archive
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("archive");
    let packed = fs::metadata(archive)
        .map_err(|e| Error::io("burrow-archive-open-failed", archive, &e))?
        .len();
    let mut reader = formats::open(archive, password).map_err(error)?;
    let selection = if wanted.is_empty() {
        Selection::All
    } else {
        Selection::Paths(wanted.to_vec())
    };
    let bale = bale_core::control::Control::default();
    let done = AtomicBool::new(false);
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let mut counted = 0;
            while !done.load(Ordering::Acquire) {
                if control.is_cancelled() {
                    bale.cancel.store(true, Ordering::Relaxed);
                }
                let bytes = bale.progress.bytes.load(Ordering::Relaxed);
                control.add(bytes - counted);
                counted = bytes;
                std::thread::sleep(Duration::from_millis(50));
            }
        });
        let report = bale_extract(
            reader.as_mut(),
            packed,
            &staging.join(stem(name)),
            &selection,
            &Limits::default(),
            &mut |_| Reply {
                answer: BaleAnswer::KeepBoth,
                apply_to_all: true,
            },
            &bale,
        );
        done.store(true, Ordering::Release);
        report.map(|r| r.skipped.len()).map_err(error)
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use bale_core::formats::{Format, WriteOptions, create};

    use super::*;

    fn pack(path: &Path, format: Format, password: Option<&str>) {
        let options = WriteOptions {
            password: password.map(str::to_owned),
            ..WriteOptions::default()
        };
        let mut writer = create(path, format, &options).unwrap();
        for (name, text) in [("docs/a.txt", "alpha"), ("docs/b.txt", "beta")] {
            let entry = Entry::file(name, text.len() as u64);
            writer.add(&entry, &mut text.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }

    fn out(dir: &Path, archive: &Path, password: Option<&str>, wanted: &[&str]) -> Result<()> {
        let wanted: Vec<String> = wanted.iter().map(|w| (*w).to_owned()).collect();
        let mut steps = Vec::new();
        extract(
            archive,
            password,
            &wanted,
            dir,
            &Control::default(),
            &mut steps,
        )
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn fr17_croft_offers_burrow_for_every_archive_ending_it_reads() {
        let manifest = include_str!("../../../sprout.toml");
        let opener = manifest
            .split("[[contributes.openers]]")
            .nth(1)
            .expect("an opener in sprout.toml");
        for end in ENDINGS {
            assert!(
                opener.contains(&format!("\"*{end}\"")),
                "no pattern for {end}"
            );
        }
    }

    #[test]
    fn ac6_zip_and_7z_give_one_file_without_the_rest() {
        for (name, format) in [("p.zip", Format::Zip), ("p.7z", Format::SevenZ)] {
            let dir = tempfile::tempdir().unwrap();
            let archive = dir.path().join(name);
            pack(&archive, format, None);
            let listed = entries(&archive, None).unwrap();
            assert_eq!(children(&listed, "")[0].name, "docs", "{name}");
            assert_eq!(children(&listed, "docs").len(), 2, "{name}");
            let into = dir.path().join("out");
            fs::create_dir(&into).unwrap();
            out(&into, &archive, None, &["docs/b.txt"]).unwrap();
            assert_eq!(names(&into), ["b.txt"], "{name}");
            assert_eq!(fs::read_to_string(into.join("b.txt")).unwrap(), "beta");
        }
    }

    #[test]
    fn ac6_a_rar_is_listed_and_extracted() {
        let dir = tempfile::tempdir().unwrap();
        let archive = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/version.rar");
        assert_eq!(
            children(&entries(&archive, None).unwrap(), "")[0].name,
            "VERSION"
        );
        out(dir.path(), &archive, None, &[]).unwrap();
        assert!(dir.path().join("version/VERSION").is_file());
        assert_eq!(names(dir.path()), ["version"]);
    }

    #[test]
    fn fr18_a_locked_archive_wants_its_password_and_leaves_nothing_without_it() {
        for (name, format) in [("p.zip", Format::Zip), ("p.7z", Format::SevenZ)] {
            let dir = tempfile::tempdir().unwrap();
            let archive = dir.path().join(name);
            pack(&archive, format, Some("s3cret"));
            let into = dir.path().join("out");
            fs::create_dir(&into).unwrap();
            for wrong in [None, Some("no")] {
                let refused = out(&into, &archive, wrong, &[]).unwrap_err();
                assert_eq!(
                    refused.code, "burrow-archive-open-password",
                    "{name} {wrong:?}"
                );
                assert!(names(&into).is_empty(), "{name}");
            }
            out(&into, &archive, Some("s3cret"), &[]).unwrap();
            assert_eq!(
                fs::read_to_string(into.join("p/docs/a.txt")).unwrap(),
                "alpha"
            );
        }
    }

    #[test]
    fn fr18_a_password_is_checked_before_it_is_taken() {
        for (name, format) in [("p.zip", Format::Zip), ("p.7z", Format::SevenZ)] {
            let dir = tempfile::tempdir().unwrap();
            let archive = dir.path().join(name);
            pack(&archive, format, Some("s3cret"));
            check_password(&archive, "s3cret").unwrap();
            let refused = check_password(&archive, "no").unwrap_err();
            assert_eq!(refused.code, "burrow-archive-open-password", "{name}");
        }
        let dir = tempfile::tempdir().unwrap();
        let open = dir.path().join("open.zip");
        pack(&open, Format::Zip, None);
        check_password(&open, "anything").unwrap();
    }
}

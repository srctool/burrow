// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Copy and move that pause, cancel and never leave half a file; rename and new folder.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};

use crate::location::addressable;
use crate::{Error, Kind, Result};

/// The bytes copied between two looks at pause and cancel.
const CHUNK: usize = 1 << 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Answer {
    Replace,
    KeepBoth,
    Skip,
}

/// A name already taken, waiting for the user.
#[derive(Debug, Clone, Serialize)]
pub struct Conflict {
    pub name: String,
    pub existing_size: u64,
    pub existing_modified: u64,
    pub incoming_size: u64,
    pub incoming_modified: u64,
}

#[derive(Debug, Default)]
struct Flags {
    paused: bool,
    cancelled: bool,
    conflict: Option<Conflict>,
    answer: Option<(Answer, bool)>,
    for_all: Option<Answer>,
    /// Work that can't stop half way: an extraction.
    unpausable: bool,
    /// Progress is left alone: the bytes were counted already.
    uncounted: bool,
}

/// What a running job and whoever watches it share.
#[derive(Debug, Default)]
pub struct Control {
    flags: Mutex<Flags>,
    wake: Condvar,
    progress: Mutex<Progress>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Progress {
    pub bytes: u64,
    pub total: u64,
    pub current: String,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn cancelled() -> Error {
    Error::new(Kind::Cancelled, "burrow-files-job-cancelled", "Cancelled.")
}

impl Control {
    fn set(&self, change: impl FnOnce(&mut Flags)) {
        change(&mut lock(&self.flags));
        self.wake.notify_all();
    }

    pub fn pause(&self, paused: bool) {
        self.set(|f| f.paused = paused);
    }

    pub fn cancel(&self) {
        self.set(|f| f.cancelled = true);
    }

    pub fn set_pausable(&self, pausable: bool) {
        self.set(|f| f.unpausable = !pausable);
    }

    pub fn pausable(&self) -> bool {
        !lock(&self.flags).unpausable
    }

    pub fn is_cancelled(&self) -> bool {
        lock(&self.flags).cancelled
    }

    /// While off, `total` and `add` change nothing.
    pub fn counting(&self, on: bool) {
        self.set(|f| f.uncounted = !on);
    }

    fn counts(&self) -> bool {
        !lock(&self.flags).uncounted
    }

    pub fn answer(&self, answer: Answer, all: bool) {
        self.set(|f| {
            if f.conflict.is_some() {
                f.answer = Some((answer, all));
            }
        });
    }

    pub fn paused(&self) -> bool {
        lock(&self.flags).paused
    }

    pub fn conflict(&self) -> Option<Conflict> {
        lock(&self.flags).conflict.clone()
    }

    pub fn progress(&self) -> Progress {
        lock(&self.progress).clone()
    }

    pub fn total(&self, total: u64) {
        if self.counts() {
            lock(&self.progress).total = total;
        }
    }

    pub fn current(&self, name: &str) {
        name.clone_into(&mut lock(&self.progress).current);
    }

    pub fn add(&self, bytes: u64) {
        if self.counts() {
            lock(&self.progress).bytes += bytes;
        }
    }

    /// Waits while paused; fails once cancelled.
    pub fn check(&self) -> Result<()> {
        let mut flags = lock(&self.flags);
        while flags.paused && !flags.cancelled {
            flags = self
                .wake
                .wait(flags)
                .unwrap_or_else(PoisonError::into_inner);
        }
        if flags.cancelled {
            Err(cancelled())
        } else {
            Ok(())
        }
    }

    /// The answer for a taken name: the kept one, or wait for the user.
    pub fn ask(&self, conflict: Conflict) -> Result<Answer> {
        let mut flags = lock(&self.flags);
        if let Some(answer) = flags.for_all {
            return Ok(answer);
        }
        flags.conflict = Some(conflict);
        loop {
            if flags.cancelled {
                flags.conflict = None;
                return Err(cancelled());
            }
            if let Some((answer, all)) = flags.answer.take() {
                flags.conflict = None;
                if all {
                    flags.for_all = Some(answer);
                }
                return Ok(answer);
            }
            flags = self
                .wake
                .wait(flags)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }
}

pub fn taken(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

/// `name copy.ext`, `name copy 2.ext`, … in `dir`: the first that is free.
pub fn free_name(dir: &Path, name: &str) -> PathBuf {
    let (stem, ext) = match name.rfind('.') {
        Some(at) if at > 0 => name.split_at(at),
        _ => (name, ""),
    };
    let mut candidate = dir.join(format!("{stem} copy{ext}"));
    let mut number = 2;
    while taken(&candidate) {
        candidate = dir.join(format!("{stem} copy {number}{ext}"));
        number += 1;
    }
    candidate
}

/// Renames without replacing anything. A change of case only is allowed.
pub fn rename_new(from: &Path, to: &Path) -> Result<()> {
    let same_file =
        from.parent() == to.parent() && name_of(from).to_lowercase() == name_of(to).to_lowercase();
    if taken(to) && !same_file {
        return Err(Error::new(
            Kind::Conflict,
            "burrow-files-rename-taken",
            format!("{} is already there.", name_of(to)),
        ));
    }
    fs::rename(from, to).map_err(|e| Error::io("burrow-files-rename-failed", from, &e))
}

/// Moves `from` to `to`, which must be free. Across disks it copies, checks, then removes the
/// source (NFR-4).
pub fn move_entry(from: &Path, to: &Path, control: &Control) -> Result<()> {
    match rename_new(from, to) {
        Err(error) if error.kind == Kind::Io && !same_device(from, to) => {
            copy(from, to, control)?;
            discard(from);
            if taken(from) {
                return Err(Error::new(
                    Kind::Io,
                    "burrow-files-move-leftover",
                    format!(
                        "{} was copied, but the original couldn't be removed.",
                        name_of(from)
                    ),
                ));
            }
            Ok(())
        }
        other => other,
    }
}

#[cfg(unix)]
fn same_device(from: &Path, to: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let device = |p: &Path| p.symlink_metadata().map(|m| m.dev()).ok();
    device(from) == to.parent().and_then(device)
}

#[cfg(windows)]
fn same_device(from: &Path, to: &Path) -> bool {
    from.components().next() == to.components().next()
}

/// A name a person typed, as one entry of a folder.
pub fn entry_name(name: &str) -> Result<&str> {
    let reserved = cfg!(windows) && name.contains(['<', '>', ':', '"', '|', '?', '*']);
    if addressable(name) && !reserved {
        Ok(name)
    } else {
        Err(Error::new(
            Kind::Invalid,
            "burrow-files-rename-badName",
            "That name can't be used.",
        ))
    }
}

/// The bytes a copy of `path` will move.
pub fn size_of(path: &Path) -> u64 {
    let Ok(meta) = path.symlink_metadata() else {
        return 0;
    };
    if meta.is_dir() {
        fs::read_dir(path)
            .map(|d| d.flatten().map(|e| size_of(&e.path())).sum())
            .unwrap_or(0)
    } else if meta.is_file() {
        meta.len()
    } else {
        0
    }
}

/// Removes what a copy made. Only ever called on paths this module created.
pub fn discard(path: &Path) {
    let Ok(meta) = path.symlink_metadata() else {
        return;
    };
    let removed = if meta.is_dir() {
        // A read-only folder keeps its entries until it is writable.
        writable(path);
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    if let Err(e) = removed {
        eprintln!("burrow: couldn't remove {}: {e}", path.display());
    }
}

#[cfg(unix)]
fn writable(dir: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = dir.symlink_metadata() {
        if !meta.is_dir() {
            return;
        }
        let mode = meta.permissions().mode() | 0o700;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(mode));
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            writable(&entry.path());
        }
    }
}

#[cfg(not(unix))]
fn writable(_: &Path) {}

/// Copies `from` to `to`, which must be free. The copy is built under a temporary name beside
/// `to` and renamed when complete, so a failure or a cancel leaves nothing.
pub fn copy(from: &Path, to: &Path, control: &Control) -> Result<()> {
    let parent = to.parent().unwrap_or(Path::new("."));
    let part = parent.join(format!(
        ".burrow-part-{}-{}",
        std::process::id(),
        name_of(to)
    ));
    discard(&part);
    let done = copy_tree(from, &part, control).and_then(|()| rename_new(&part, to));
    if done.is_err() {
        discard(&part);
    }
    done
}

fn copy_tree(from: &Path, to: &Path, control: &Control) -> Result<()> {
    control.check()?;
    let fail = |e: std::io::Error| Error::io("burrow-files-copy-failed", from, &e);
    let meta = from.symlink_metadata().map_err(fail)?;
    if meta.is_symlink() {
        let target = fs::read_link(from).map_err(fail)?;
        return link(&target, to).map_err(fail);
    }
    if meta.is_dir() {
        fs::create_dir(to).map_err(fail)?;
        for entry in fs::read_dir(from).map_err(fail)? {
            let entry = entry.map_err(fail)?;
            copy_tree(&entry.path(), &to.join(entry.file_name()), control)?;
        }
        return dress(from, to, &meta).map_err(fail);
    }
    if !meta.is_file() {
        return Err(Error::new(
            Kind::Invalid,
            "burrow-files-copy-special",
            format!("{} is not a file or a folder.", name_of(from)),
        ));
    }
    control.current(&name_of(from));
    copy_file(from, to, &meta, control)
}

#[cfg(unix)]
fn link(target: &Path, to: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, to)
}

#[cfg(windows)]
fn link(target: &Path, to: &Path) -> std::io::Result<()> {
    if target.is_dir() {
        std::os::windows::fs::symlink_dir(target, to)
    } else {
        std::os::windows::fs::symlink_file(target, to)
    }
}

/// Small files go to the system's copy on Windows, which keeps their extra streams.
#[cfg(windows)]
const SYSTEM_COPY_MAX: u64 = 64 << 20;

fn copy_file(from: &Path, to: &Path, meta: &fs::Metadata, control: &Control) -> Result<()> {
    let fail = |e: std::io::Error| {
        if e.kind() == std::io::ErrorKind::StorageFull {
            Error::new(
                Kind::Io,
                "burrow-files-copy-noSpace",
                "There isn't room on the disk.",
            )
        } else {
            Error::io("burrow-files-copy-failed", from, &e)
        }
    };
    // A clone shares the blocks and keeps everything, where the file system can (spike S2).
    if reflink_copy::reflink(from, to).is_ok() {
        control.add(meta.len());
        return Ok(());
    }
    #[cfg(windows)]
    if meta.len() <= SYSTEM_COPY_MAX {
        fs::copy(from, to).map_err(fail)?;
        control.add(meta.len());
        return Ok(());
    }
    let mut source = File::open(from).map_err(fail)?;
    let mut target = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(to)
        .map_err(fail)?;
    let mut buffer = vec![0_u8; CHUNK];
    let mut length = 0_u64;
    loop {
        control.check()?;
        let read = source.read(&mut buffer).map_err(fail)?;
        if read == 0 {
            break;
        }
        // A block of zeros is left as a hole, so a sparse file stays sparse.
        if buffer[..read].iter().all(|b| *b == 0) {
            target.seek(SeekFrom::Current(read as i64)).map_err(fail)?;
        } else {
            target.write_all(&buffer[..read]).map_err(fail)?;
        }
        length += read as u64;
        control.add(read as u64);
    }
    target.set_len(length).map_err(fail)?;
    drop(target);
    dress(from, to, meta).map_err(fail)?;
    // NFR-4: a copy counts only when it is all there.
    let made = fs::metadata(to).map_err(fail)?.len();
    if made != length || length != meta.len() {
        return Err(Error::new(
            Kind::Io,
            "burrow-files-copy-verifyFailed",
            format!("{} changed while it was copied.", name_of(from)),
        ));
    }
    Ok(())
}

/// Attributes, permissions and dates, as far as the target's file system takes them.
#[cfg_attr(not(unix), allow(unused_variables))]
fn dress(from: &Path, to: &Path, meta: &fs::Metadata) -> std::io::Result<()> {
    #[cfg(unix)]
    for name in xattr::list(from).into_iter().flatten() {
        if let Ok(Some(value)) = xattr::get(from, &name) {
            let _ = xattr::set(to, &name, &value);
        }
    }
    let mut times = fs::FileTimes::new();
    if let Ok(modified) = meta.modified() {
        times = times.set_modified(modified);
    }
    if let Ok(accessed) = meta.accessed() {
        times = times.set_accessed(accessed);
    }
    // Before the permissions: a read-only copy couldn't be opened afterwards.
    let opened = if meta.is_dir() {
        File::open(to)
    } else {
        OpenOptions::new().write(true).open(to)
    };
    if let Ok(file) = opened {
        let _ = file.set_times(times);
    }
    fs::set_permissions(to, meta.permissions())
}

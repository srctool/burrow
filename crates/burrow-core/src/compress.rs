// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Files and folders put into a ZIP beside them, with Bale's engine.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use bale_core::formats::{self, Entry, Format, WriteOptions, Writer};

use crate::ops::{Control, discard, rename_new, size_of, taken};
use crate::undo::Step;
use crate::{Error, Kind, Result};

fn failed(path: &Path, why: impl std::fmt::Display) -> Error {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    Error::new(
        Kind::Io,
        "burrow-files-compress-failed",
        format!("{name} could not be compressed: {why}"),
    )
}

/// `name.zip` for one item, `Archive.zip` for several; numbered when that is taken.
pub fn zip_path(sources: &[PathBuf]) -> PathBuf {
    let first = sources
        .first()
        .map(PathBuf::as_path)
        .unwrap_or(Path::new(""));
    let dir = first.parent().unwrap_or(Path::new(""));
    let stem = match sources {
        [one] => one.file_name().unwrap_or_default().to_string_lossy(),
        _ => "Archive".into(),
    };
    let mut candidate = dir.join(format!("{stem}.zip"));
    let mut number = 2;
    while taken(&candidate) {
        candidate = dir.join(format!("{stem} {number}.zip"));
        number += 1;
    }
    candidate
}

/// Counts what is read, and stops once the job is cancelled.
struct Watched<'a> {
    file: File,
    control: &'a Control,
}

impl Read for Watched<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        // `Interrupted` would be tried again, so a cancel is an ordinary failure here.
        self.control
            .check()
            .map_err(|_| io::Error::other("cancelled"))?;
        let read = self.file.read(buffer)?;
        self.control.add(read as u64);
        Ok(read)
    }
}

fn add(writer: &mut dyn Writer, path: &Path, name: &str, control: &Control) -> Result<()> {
    control.check()?;
    control.current(name);
    let meta = path
        .symlink_metadata()
        .map_err(|e| Error::io("burrow-files-compress-failed", path, &e))?;
    let mut entry = if meta.is_dir() {
        Entry::dir(name)
    } else if meta.is_symlink() {
        let target =
            fs::read_link(path).map_err(|e| Error::io("burrow-files-compress-failed", path, &e))?;
        Entry::symlink(name, &target.to_string_lossy())
    } else if meta.is_file() {
        Entry::file(name, meta.len())
    } else {
        return Err(failed(path, "it is not a file or folder"));
    };
    entry.modified = meta.modified().ok();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        entry.mode = Some(meta.permissions().mode());
    }
    if meta.is_file() {
        let file =
            File::open(path).map_err(|e| Error::io("burrow-files-compress-failed", path, &e))?;
        let mut data = Watched { file, control };
        let written = writer.add(&entry, &mut data);
        // A cancel during the copy is the cancel, not a broken file.
        control.check()?;
        written.map_err(|e| failed(path, e))?;
    } else {
        writer
            .add(&entry, &mut io::empty())
            .map_err(|e| failed(path, e))?;
    }
    if meta.is_dir() {
        let mut inside: Vec<_> = fs::read_dir(path)
            .and_then(Iterator::collect::<io::Result<Vec<_>>>)
            .map_err(|e| Error::io("burrow-files-compress-failed", path, &e))?;
        inside.sort_by_key(fs::DirEntry::file_name);
        for child in inside {
            let child_name = format!("{name}/{}", child.file_name().to_string_lossy());
            add(writer, &child.path(), &child_name, control)?;
        }
    }
    Ok(())
}

fn write(sources: &[PathBuf], to: &Path, control: &Control) -> Result<()> {
    let mut writer =
        formats::create(to, Format::Zip, &WriteOptions::default()).map_err(|e| failed(to, e))?;
    for source in sources {
        let name = source.file_name().unwrap_or_default().to_string_lossy();
        add(writer.as_mut(), source, &name, control)?;
    }
    writer.finish().map_err(|e| failed(to, e))
}

/// Puts `sources`, which share a folder, into one ZIP there. It appears only when whole.
pub fn compress(sources: &[PathBuf], control: &Control, steps: &mut Vec<Step>) -> Result<()> {
    let Some(dir) = sources.first().and_then(|s| s.parent()) else {
        return Ok(());
    };
    control.total(sources.iter().map(|s| size_of(s)).sum());
    let mut part = dir.join(".burrow-compress.part");
    let mut number = 2;
    while taken(&part) {
        part = dir.join(format!(".burrow-compress-{number}.part"));
        number += 1;
    }
    let done = write(sources, &part, control).and_then(|()| {
        let zip = zip_path(sources);
        rename_new(&part, &zip)?;
        steps.push(Step::created(zip));
        Ok(())
    });
    if done.is_err() {
        discard(&part);
    }
    done
}

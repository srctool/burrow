// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Asks the computer to mount an image or eject a disk.

use std::path::Path;

use burrow_core::Result;
use serde_json::{Value, json};

#[cfg(target_os = "macos")]
use crate::service::file_uri;
#[cfg(target_os = "macos")]
use burrow_core::{Error, Kind, disks};
#[cfg(target_os = "macos")]
use std::process::{Command, Output};

/// Only macOS so far, and never the disk it starts from.
pub(crate) fn ejectable(path: &Path) -> bool {
    cfg!(target_os = "macos") && path != Path::new("/")
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn image(_path: &Path, _open: bool) -> Result<Value> {
    Ok(json!({ "image": false, "file": null }))
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn eject(_path: &Path) -> Result<()> {
    Err(burrow_core::Error::new(
        burrow_core::Kind::Invalid,
        "burrow-disk-eject-unsupported",
        "Burrow can't eject disks on this system yet.",
    ))
}

#[cfg(target_os = "macos")]
fn run(program: &str, args: &[&str], path: Option<&Path>) -> Result<Output> {
    let mut command = Command::new(program);
    command.args(args);
    if let Some(path) = path {
        command.arg(path);
    }
    command
        .output()
        .map_err(|e| Error::new(Kind::Io, "burrow-disk-run-failed", e.to_string()))
}

/// Whether `path` is a disk image, and where it is mounted. With `open`, one that isn't
/// mounted is handed to macOS, which asks for its password itself; the view asks again.
#[cfg(target_os = "macos")]
pub(crate) fn image(path: &Path, open: bool) -> Result<Value> {
    if !disks::is_image(path) {
        return Ok(json!({ "image": false, "file": null }));
    }
    let path =
        std::fs::canonicalize(path).map_err(|e| Error::io("burrow-disk-open-failed", path, &e))?;
    let info = run("/usr/bin/hdiutil", &["info", "-plist"], None)?;
    let mounted = disks::mounted(&info.stdout, &path);
    if mounted.is_none() && open && !run("/usr/bin/open", &[], Some(&path))?.status.success() {
        return Err(Error::new(
            Kind::Io,
            "burrow-disk-open-failed",
            "macOS couldn't open that disk image.",
        ));
    }
    Ok(json!({ "image": true, "file": mounted.map(|point| file_uri(&point)) }))
}

#[cfg(target_os = "macos")]
pub(crate) fn eject(path: &Path) -> Result<()> {
    let info = run("/usr/sbin/diskutil", &["info", "-plist"], Some(path))?;
    if disks::built_in(&info.stdout) {
        return Err(Error::new(
            Kind::Invalid,
            "burrow-disk-eject-builtIn",
            "That disk is built into this computer, so it isn't ejected.",
        ));
    }
    // What diskutil can't describe, such as a network share, is unmounted instead.
    let verb = if info.status.success() {
        "eject"
    } else {
        "unmount"
    };
    let out = run("/usr/sbin/diskutil", &[verb], Some(path))?;
    if out.status.success() {
        return Ok(());
    }
    let said = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    Err(match disks::blocker(&said) {
        Some(program) => Error::new(
            Kind::Conflict,
            "burrow-disk-eject-busy",
            format!("The disk couldn't be ejected because {program} is using it."),
        ),
        None => Error::new(Kind::Io, "burrow-disk-eject-failed", said.trim().to_owned()),
    })
}

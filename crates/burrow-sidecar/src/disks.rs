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

/// The `diskutil activity` in progress, to be ended with the sidecar.
#[cfg(target_os = "macos")]
static WATCHING: std::sync::Mutex<Option<std::process::Child>> = std::sync::Mutex::new(None);

/// Whether this line of `diskutil activity` ends a run of changes worth telling.
#[cfg(any(target_os = "macos", test))]
fn settled(dirty: &mut bool, line: &str) -> bool {
    if line.starts_with("***Disk") && !line.contains("Approval") {
        *dirty = true;
    }
    line.starts_with("***DAIdle") && std::mem::take(dirty)
}

/// Calls `changed` when macOS says a disk came, went or was renamed. `false` where the system
/// isn't listened to, and the caller has to look for itself.
#[cfg(target_os = "macos")]
pub fn watch_disks(changed: impl Fn() + Send + 'static) -> bool {
    use std::io::{BufRead, BufReader};

    let spawned = Command::new("/usr/sbin/diskutil")
        .arg("activity")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn();
    let Ok(mut child) = spawned else {
        return false;
    };
    let Some(out) = child.stdout.take() else {
        return false;
    };
    std::thread::spawn(move || {
        let mut dirty = false;
        for line in BufReader::new(out)
            .lines()
            .map_while(std::result::Result::ok)
        {
            if settled(&mut dirty, &line) {
                changed();
            }
        }
    });
    stop_watching();
    *WATCHING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(child);
    true
}

#[cfg(not(target_os = "macos"))]
pub fn watch_disks(_changed: impl Fn() + Send + 'static) -> bool {
    false
}

pub fn stop_watching() {
    #[cfg(target_os = "macos")]
    if let Some(mut child) = WATCHING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take()
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn fr32_a_run_of_disk_changes_is_told_once_it_settles() {
        let mut dirty = false;
        let mut told = |line| super::settled(&mut dirty, line);
        assert!(!told("***DAIdle (no DADiskRef)"));
        assert!(!told("***DiskUnmountApproval ('disk8s1')"));
        assert!(!told("***DAIdle (no DADiskRef)"));
        assert!(!told("***DiskAppeared ('disk8s1')"));
        assert!(!told("***DiskDescriptionChanged ('disk8s1')"));
        assert!(told("***DAIdle (no DADiskRef)"));
        assert!(!told("***DAIdle (no DADiskRef)"));
    }
}

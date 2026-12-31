// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Disk images and ejecting. macOS does the work: its own mounter asks for an image's
//! password, so Burrow never sees it.

use std::path::Path;

#[cfg(target_os = "macos")]
use std::io::Cursor;
#[cfg(target_os = "macos")]
use std::path::PathBuf;

/// Whether `path` is a sparse bundle: a folder that is really a disk image.
#[must_use]
pub fn is_image(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("sparsebundle"))
        && path.is_dir()
}

/// The program named by a refused eject: "dissented by PID 12 (/path/name)".
#[must_use]
pub fn blocker(said: &str) -> Option<String> {
    let line = said
        .lines()
        .find(|line| line.contains("dissented by PID"))?;
    let (_, program) = line.split_once(" (")?;
    let program = program.trim_end().strip_suffix(')')?;
    Path::new(program)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
}

#[cfg(target_os = "macos")]
fn dictionary(info: &[u8]) -> Option<plist::Dictionary> {
    plist::Value::from_reader(Cursor::new(info))
        .ok()?
        .into_dictionary()
}

/// macOS keeps the path an image was attached by, which may go through a link.
#[cfg(target_os = "macos")]
fn resolved(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Where `image`, a resolved path, is mounted, going by `hdiutil info -plist`.
#[cfg(target_os = "macos")]
#[must_use]
pub fn mounted(info: &[u8], image: &Path) -> Option<PathBuf> {
    let info = dictionary(info)?;
    info.get("images")?
        .as_array()?
        .iter()
        .filter_map(plist::Value::as_dictionary)
        .filter(|one| {
            one.get("image-path")
                .and_then(plist::Value::as_string)
                .is_some_and(|path| resolved(Path::new(path)) == image)
        })
        .filter_map(|one| one.get("system-entities")?.as_array())
        .flatten()
        .filter_map(plist::Value::as_dictionary)
        .find_map(|entity| entity.get("mount-point")?.as_string().map(PathBuf::from))
}

/// Whether `diskutil info -plist` describes a disk inside the computer, which isn't ejected.
#[cfg(target_os = "macos")]
#[must_use]
pub fn built_in(info: &[u8]) -> bool {
    dictionary(info).is_some_and(|info| {
        info.get("Internal").and_then(plist::Value::as_boolean) == Some(true)
            && info.get("BusProtocol").and_then(plist::Value::as_string) != Some("Disk Image")
    })
}

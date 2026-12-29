// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! What a file manager's sidebar shows: favourite folders, cloud drive folders and disks.
//! Only names and paths are read here; opening one is the host's to allow.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    pub name: String,
    pub path: PathBuf,
}

impl Place {
    pub fn new(name: impl Into<String>, path: impl Into<PathBuf>) -> Self {
        Self {
            name: name.into(),
            path: path.into(),
        }
    }

    /// Named after its folder; a disk's root keeps its whole path.
    #[must_use]
    pub fn of(path: PathBuf) -> Self {
        let name = path.file_name().map_or_else(
            || path.to_string_lossy().into_owned(),
            |name| name.to_string_lossy().into_owned(),
        );
        Self { name, path }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Mac,
    Windows,
    Linux,
}

impl Os {
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(target_os = "macos") {
            Self::Mac
        } else if cfg!(windows) {
            Self::Windows
        } else {
            Self::Linux
        }
    }
}

fn existing(places: impl IntoIterator<Item = Place>) -> Vec<Place> {
    let mut kept: Vec<Place> = Vec::new();
    for place in places {
        if place.path.is_dir() && !kept.iter().any(|k| k.path == place.path) {
            kept.push(place);
        }
    }
    kept
}

/// The folders each system's file manager starts its sidebar with, those that exist.
#[must_use]
pub fn standard(os: Os, home: &Path) -> Vec<Place> {
    let under = |name: &str| Place::new(name, home.join(name));
    let own = Place::of(home.to_path_buf());
    let list = match os {
        // Finder's order; home comes last.
        Os::Mac => vec![
            Place::new("Applications", "/Applications"),
            under("Desktop"),
            under("Documents"),
            under("Downloads"),
            under("Movies"),
            under("Music"),
            under("Pictures"),
            own,
        ],
        Os::Windows | Os::Linux => vec![
            own,
            under("Desktop"),
            under("Documents"),
            under("Downloads"),
            under("Pictures"),
            under("Music"),
            under("Videos"),
        ],
    };
    existing(list)
}

/// The folders under `dir`, by name; hidden ones are left out.
fn children(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut found: Vec<(String, PathBuf)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| {
            (
                entry.file_name().to_string_lossy().into_owned(),
                entry.path(),
            )
        })
        .filter(|(name, _)| !name.starts_with('.'))
        .collect();
    found.sort();
    found
}

/// The folders cloud drive apps keep on this computer. `one_drive` is where Windows says
/// `OneDrive` is.
#[must_use]
pub fn cloud(os: Os, home: &Path, one_drive: Option<&Path>) -> Vec<Place> {
    let under = |name: &str, folder: &str| Place::new(name, home.join(folder));
    let mut list = Vec::new();
    match os {
        Os::Mac => {
            list.push(under(
                "iCloud Drive",
                "Library/Mobile Documents/com~apple~CloudDocs",
            ));
            // Each is named like `GoogleDrive-account`.
            for (name, path) in children(&home.join("Library/CloudStorage")) {
                let service = name.split('-').next().unwrap_or(&name);
                let service = match service {
                    "GoogleDrive" => "Google Drive",
                    other => other,
                };
                list.push(Place::new(service, path));
            }
            list.push(under("Dropbox", "Dropbox"));
        }
        Os::Windows | Os::Linux => {
            list.extend(one_drive.map(|path| Place::new("OneDrive", path)));
            list.push(under("OneDrive", "OneDrive"));
            if os == Os::Windows {
                list.push(under("iCloud Drive", "iCloudDrive"));
            }
            list.push(under("Google Drive", "Google Drive"));
            list.push(under("Dropbox", "Dropbox"));
        }
    }
    existing(list)
}

/// The disks macOS mounts under `dir` (`/Volumes`); the boot disk is a link to the root.
#[must_use]
pub fn volumes(dir: &Path) -> Vec<Place> {
    existing(children(dir).into_iter().map(|(name, path)| {
        let path = fs::canonicalize(&path).unwrap_or(path);
        Place::new(name, path)
    }))
}

/// The mount points macOS's `mount` marks as not for browsing, which the Finder leaves out.
#[must_use]
pub fn unbrowsable(mounted: &str) -> Vec<PathBuf> {
    mounted
        .lines()
        .filter_map(|line| {
            let (_, rest) = line.split_once(" on ")?;
            let (point, options) = rest.rsplit_once(" (")?;
            options
                .trim_end_matches(')')
                .split(", ")
                .any(|option| option == "nobrowse")
                .then(|| PathBuf::from(point))
        })
        .collect()
}

/// The disks in Linux's `/proc/mounts`: the root and what is mounted for the user.
#[must_use]
pub fn mounts(table: &str) -> Vec<Place> {
    let mut list = vec![Place::new("Computer", "/")];
    for point in table.lines().filter_map(|line| line.split(' ').nth(1)) {
        // Spaces and the like are written as octal.
        let point = point
            .replace("\\040", " ")
            .replace("\\011", "\t")
            .replace("\\134", "\\");
        if ["/media/", "/run/media/", "/mnt/"]
            .iter()
            .any(|under| point.starts_with(under))
        {
            list.push(Place::of(PathBuf::from(point)));
        }
    }
    list
}

/// The path of a `file://` address on this computer.
fn local(uri: &str) -> Option<PathBuf> {
    let text = uri.strip_prefix("file://")?;
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.bytes();
    while let Some(byte) = rest.next() {
        if byte == b'%' {
            let pair = [rest.next()?, rest.next()?];
            let hex = std::str::from_utf8(&pair).ok()?;
            bytes.push(u8::from_str_radix(hex, 16).ok()?);
        } else {
            bytes.push(byte);
        }
    }
    let path = String::from_utf8(bytes).ok()?;
    path.starts_with('/').then(|| PathBuf::from(path))
}

/// GNOME's `gtk-3.0/bookmarks`: an address a line, with a name after it or not.
#[must_use]
pub fn gtk_bookmarks(text: &str) -> Vec<Place> {
    text.lines()
        .filter_map(|line| {
            let (uri, name) = line.split_once(' ').unwrap_or((line, ""));
            let mut place = Place::of(local(uri.trim())?);
            if !name.trim().is_empty() {
                name.trim().clone_into(&mut place.name);
            }
            Some(place)
        })
        .collect()
}

/// KDE's `user-places.xbel`, as far as a bookmark's address and title.
#[must_use]
pub fn kde_bookmarks(text: &str) -> Vec<Place> {
    text.split("<bookmark ")
        .skip(1)
        .filter_map(|mark| {
            let href = mark.split_once("href=\"")?.1.split_once('"')?.0;
            let mut place = Place::of(local(&unescape(href))?);
            if let Some((_, rest)) = mark.split_once("<title>")
                && let Some((title, _)) = rest.split_once("</title>")
            {
                place.name = unescape(title);
            }
            Some(place)
        })
        .collect()
}

fn unescape(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

/// The answer to Burrow's Quick access question: `name<TAB>path` a line. What has no path on a
/// disk (This PC, libraries) is left out.
#[must_use]
pub fn quick_access(output: &str) -> Vec<Place> {
    output
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .filter(|(name, path)| !name.is_empty() && path.get(1..3) == Some(":\\"))
        .map(|(name, path)| Place::new(name, path.trim_end()))
        .collect()
}

/// The user's own order of favourites. `None` until something is changed, so the system's
/// folders show as they come.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Favourites {
    paths: Option<Vec<PathBuf>>,
}

impl Favourites {
    #[must_use]
    pub fn load(file: &Path) -> Self {
        fs::read(file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, file: &Path) -> std::io::Result<()> {
        fs::write(file, serde_json::to_vec(self)?)
    }

    /// The favourites to show: the user's, or else `standard`. A folder that is gone is skipped
    /// but kept, so a disk that returns brings it back.
    #[must_use]
    pub fn list(&self, standard: &[Place]) -> Vec<Place> {
        match &self.paths {
            None => standard.to_vec(),
            Some(paths) => existing(paths.iter().map(|path| {
                standard
                    .iter()
                    .find(|p| p.path == *path)
                    .cloned()
                    .unwrap_or_else(|| Place::of(path.clone()))
            })),
        }
    }

    fn own(&mut self, standard: &[Place]) -> &mut Vec<PathBuf> {
        self.paths
            .get_or_insert_with(|| standard.iter().map(|p| p.path.clone()).collect())
    }

    pub fn pin(&mut self, standard: &[Place], path: &Path) {
        let paths = self.own(standard);
        if !paths.iter().any(|p| p == path) {
            paths.push(path.to_path_buf());
        }
    }

    pub fn unpin(&mut self, standard: &[Place], path: &Path) {
        self.own(standard).retain(|p| p != path);
    }

    /// Puts `path` at place `to`.
    pub fn shift(&mut self, standard: &[Place], path: &Path, to: usize) {
        let paths = self.own(standard);
        let Some(from) = paths.iter().position(|p| p == path) else {
            return;
        };
        let moved = paths.remove(from);
        paths.insert(to.min(paths.len()), moved);
    }
}

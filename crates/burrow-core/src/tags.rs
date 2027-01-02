// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Tags on every system. Burrow's store keeps each tag's colour and which files carry it; on
//! macOS the file's own Finder tags are the truth, both ways (spike S5).

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{Error, Kind, Result};

/// Finder's colour numbers: 0 none, 1 grey, 2 green, 3 purple, 4 blue, 5 yellow, 6 red,
/// 7 orange. Used on every system.
pub const COLORS: u8 = 8;

/// How a folder that carries a tag is shown.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Opens {
    #[default]
    Folder,
    /// Pictures and videos: grid, gallery and the folder tree.
    Media,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Tag {
    pub name: String,
    pub color: u8,
    pub count: usize,
    pub opens: Opens,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Store {
    colors: BTreeMap<String, u8>,
    /// Only tags that open as something other than a folder. Kept by Burrow alone: Finder has
    /// no such thing. `None` in a file written before tags had it.
    #[serde(default)]
    opens: Option<BTreeMap<String, Opens>>,
    files: BTreeMap<PathBuf, BTreeSet<String>>,
}

/// A tag name as typed: one line, not empty, not endless.
pub fn tag_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 || name.contains(['\n', '\r', '\0']) {
        return Err(Error::new(
            Kind::Invalid,
            "burrow-tags-set-badName",
            "That tag name can't be used.",
        ));
    }
    Ok(name)
}

#[cfg(target_os = "macos")]
pub mod finder {
    use super::*;

    const ATTRIBUTE: &str = "com.apple.metadata:_kMDItemUserTags";

    /// The file's Finder tags as (name, colour).
    pub fn read(path: &Path) -> Vec<(String, u8)> {
        let Ok(Some(bytes)) = xattr::get(path, ATTRIBUTE) else {
            return Vec::new();
        };
        let Ok(value) = plist::Value::from_reader(std::io::Cursor::new(bytes)) else {
            return Vec::new();
        };
        value
            .into_array()
            .into_iter()
            .flatten()
            .filter_map(|v| {
                let text = v.into_string()?;
                let mut lines = text.split('\n');
                let name = lines.next()?.to_owned();
                let color = lines.next().and_then(|c| c.parse().ok()).unwrap_or(0);
                Some((name, color))
            })
            .collect()
    }

    pub fn write(path: &Path, tags: &[(String, u8)]) -> Result<()> {
        let fail = |e: String| {
            Error::new(
                Kind::Io,
                "burrow-tags-finder-writeFailed",
                format!("Finder's tags couldn't be changed: {e}"),
            )
        };
        if tags.is_empty() {
            return match xattr::remove(path, ATTRIBUTE) {
                Err(e) if !read(path).is_empty() => Err(fail(e.to_string())),
                _ => Ok(()),
            };
        }
        let values = tags
            .iter()
            .map(|(name, color)| plist::Value::String(format!("{name}\n{color}")))
            .collect();
        let mut bytes = Vec::new();
        plist::Value::Array(values)
            .to_writer_binary(&mut bytes)
            .map_err(|e| fail(e.to_string()))?;
        xattr::set(path, ATTRIBUTE, &bytes).map_err(|e| fail(e.to_string()))
    }
}

impl Store {
    pub fn load(file: &Path) -> Self {
        let mut store: Self = fs::read(file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        store.keep_media();
        store
    }

    /// `Media` used to make a media folder by its name. Where it is in use it stays, as an
    /// ordinary tag set to open the same way.
    fn keep_media(&mut self) {
        const OLD: &str = "Media";
        if self.opens.is_some() {
            return;
        }
        let used = self.colors.contains_key(OLD) || self.files.values().any(|t| t.contains(OLD));
        self.opens = Some(
            used.then(|| (OLD.to_owned(), Opens::Media))
                .into_iter()
                .collect(),
        );
    }

    pub fn opens(&self, name: &str) -> Opens {
        self.opens
            .as_ref()
            .and_then(|o| o.get(name))
            .copied()
            .unwrap_or_default()
    }

    pub fn set_opens(&mut self, name: &str, opens: Opens) {
        let all = self.opens.get_or_insert_default();
        if opens == Opens::default() {
            all.remove(name.trim());
        } else {
            all.insert(name.trim().to_owned(), opens);
        }
    }

    pub fn save(&self, file: &Path) -> Result<()> {
        let fail = |e: std::io::Error| Error::io("burrow-tags-save-failed", file, &e);
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir).map_err(fail)?;
        }
        let text = serde_json::to_vec(self).unwrap_or_default();
        let part = file.with_extension("part");
        fs::write(&part, text).map_err(fail)?;
        fs::rename(&part, file).map_err(fail)
    }

    pub fn color(&self, name: &str) -> u8 {
        self.colors.get(name).copied().unwrap_or(0)
    }

    /// The tags a file carries.
    pub fn of(&self, path: &Path) -> Vec<String> {
        #[cfg(target_os = "macos")]
        {
            finder::read(path)
                .into_iter()
                .map(|(name, _)| name)
                .collect()
        }
        #[cfg(not(target_os = "macos"))]
        {
            self.files
                .get(path)
                .map(|t| t.iter().cloned().collect())
                .unwrap_or_default()
        }
    }

    /// Notes what a walk or a listing saw, so Finder's own tags show in Burrow.
    pub fn seen(&mut self, path: &Path) -> bool {
        self.seen_tags(path).0
    }

    /// Every file the store knows to carry a tag.
    pub fn paths(&self) -> Vec<PathBuf> {
        self.files.keys().cloned().collect()
    }

    /// [`Self::seen`], and the file's tags from the same read.
    #[cfg(target_os = "macos")]
    pub fn seen_tags(&mut self, path: &Path) -> (bool, Vec<String>) {
        let tags = finder::read(path);
        let mut new = false;
        for (name, color) in &tags {
            new |= self.colors.get(name) != Some(color);
            self.colors.insert(name.clone(), *color);
        }
        let listed: Vec<String> = tags.iter().map(|(name, _)| name.clone()).collect();
        let names: BTreeSet<String> = tags.into_iter().map(|(name, _)| name).collect();
        if names.is_empty() {
            return (self.files.remove(path).is_some() || new, listed);
        }
        new |= self.files.get(path) != Some(&names);
        self.files.insert(path.to_owned(), names);
        (new, listed)
    }

    /// [`Self::seen`], and the file's tags from the same read.
    #[cfg(not(target_os = "macos"))]
    pub fn seen_tags(&mut self, path: &Path) -> (bool, Vec<String>) {
        (false, self.of(path))
    }

    fn write(&mut self, path: &Path, names: BTreeSet<String>) -> Result<()> {
        #[cfg(target_os = "macos")]
        {
            let tags: Vec<(String, u8)> =
                names.iter().map(|n| (n.clone(), self.color(n))).collect();
            finder::write(path, &tags)?;
        }
        if names.is_empty() {
            self.files.remove(path);
        } else {
            self.files.insert(path.to_owned(), names);
        }
        Ok(())
    }

    pub fn create(&mut self, name: &str, color: u8) -> Result<()> {
        let name = tag_name(name)?.to_owned();
        self.colors.insert(name, color.min(COLORS - 1));
        Ok(())
    }

    pub fn change(&mut self, paths: &[PathBuf], add: &[String], remove: &[String]) -> Result<()> {
        for name in add {
            let name = tag_name(name)?;
            self.colors.entry(name.to_owned()).or_insert(0);
        }
        for path in paths {
            self.seen(path);
            let mut names: BTreeSet<String> = self.of(path).into_iter().collect();
            for name in add {
                names.insert(name.trim().to_owned());
            }
            for name in remove {
                names.remove(name);
            }
            self.write(path, names)?;
        }
        Ok(())
    }

    /// Renames or recolours a tag everywhere Burrow knows it, or deletes it (`to` is `None`).
    pub fn retag(&mut self, name: &str, to: Option<(&str, u8)>) -> Result<()> {
        let to = match to {
            Some((new, color)) => Some((tag_name(new)?.to_owned(), color.min(COLORS - 1))),
            None => None,
        };
        let paths: Vec<PathBuf> = self
            .files
            .iter()
            .filter(|(_, tags)| tags.contains(name))
            .map(|(path, _)| path.clone())
            .collect();
        let opens = self.opens(name);
        self.colors.remove(name);
        self.set_opens(name, Opens::Folder);
        if let Some((new, color)) = &to {
            self.colors.insert(new.clone(), *color);
            // Two tags made one open as pictures if either did.
            if opens == Opens::Media {
                self.set_opens(new, opens);
            }
        }
        for path in paths {
            // A file that is gone keeps nothing.
            if path.symlink_metadata().is_err() {
                self.files.remove(&path);
                continue;
            }
            let mut names: BTreeSet<String> = self.of(&path).into_iter().collect();
            if names.remove(name) {
                if let Some((new, _)) = &to {
                    names.insert(new.clone());
                }
                self.write(&path, names)?;
            }
        }
        Ok(())
    }

    /// Follows a file or folder that Burrow moved or renamed (FR-15).
    pub fn moved(&mut self, from: &Path, to: &Path) -> bool {
        let inside: Vec<PathBuf> = self
            .files
            .keys()
            .filter(|p| p.starts_with(from))
            .cloned()
            .collect();
        for old in &inside {
            let (Some(tags), Ok(rest)) = (self.files.remove(old), old.strip_prefix(from)) else {
                continue;
            };
            let new = if rest.as_os_str().is_empty() {
                to.to_owned()
            } else {
                to.join(rest)
            };
            self.files.insert(new, tags);
        }
        !inside.is_empty()
    }

    /// The files that carry a tag and still exist.
    pub fn tagged(&self, name: &str) -> Vec<PathBuf> {
        self.files
            .iter()
            .filter(|(path, tags)| {
                tags.contains(name)
                    && path.symlink_metadata().is_ok()
                    && self.of(path).iter().any(|t| t == name)
            })
            .map(|(path, _)| path.clone())
            .collect()
    }

    pub fn all(&self) -> Vec<Tag> {
        let mut count: BTreeMap<&str, usize> =
            self.colors.keys().map(|n| (n.as_str(), 0)).collect();
        for tags in self.files.values() {
            for name in tags {
                *count.entry(name).or_default() += 1;
            }
        }
        count
            .into_iter()
            .map(|(name, count)| Tag {
                name: name.to_owned(),
                color: self.color(name),
                count,
                opens: self.opens(name),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn fr13_fr15_a_tag_is_set_follows_a_move_and_is_renamed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        fs::write(&file, "a").unwrap();
        let mut store = Store::default();
        store
            .change(std::slice::from_ref(&file), &["Work".into()], &[])
            .unwrap();
        assert_eq!(store.of(&file), ["Work"]);

        let moved = dir.path().join("b.txt");
        fs::rename(&file, &moved).unwrap();
        assert!(store.moved(&file, &moved));
        assert_eq!(store.tagged("Work"), std::slice::from_ref(&moved));

        store.retag("Work", Some(("Home", 6))).unwrap();
        assert_eq!(store.of(&moved), ["Home"]);
        store.save(&dir.path().join("tags.json")).unwrap();
        let again = Store::load(&dir.path().join("tags.json"));
        assert_eq!(
            again.all(),
            [Tag {
                name: "Home".into(),
                color: 6,
                count: 1,
                opens: Opens::Folder
            }]
        );

        store.retag("Home", None).unwrap();
        assert!(store.of(&moved).is_empty() && store.all().is_empty());
    }

    #[test]
    fn fr38_media_from_an_older_store_stays_and_opens_as_pictures() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("tags.json");
        fs::write(&file, r#"{"colors":{"Media":4,"Work":0},"files":{}}"#).unwrap();
        let mut store = Store::load(&file);
        assert_eq!(store.opens("Media"), Opens::Media);
        assert_eq!(store.opens("Work"), Opens::Folder);

        store.retag("Media", Some(("Photos", 4))).unwrap();
        assert_eq!(store.opens("Photos"), Opens::Media);
        store.set_opens("Photos", Opens::Folder);
        store.create("Media", 0).unwrap();
        store.save(&file).unwrap();
        // Once saved, the name means nothing again.
        assert_eq!(Store::load(&file).opens("Media"), Opens::Folder);
    }

    #[test]
    fn fr38_a_new_store_has_no_media_tag() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::load(&dir.path().join("none.json"));
        assert!(store.all().is_empty());
        assert_eq!(store.opens("Media"), Opens::Folder);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn ac5_finder_tags_are_read_and_written() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        fs::write(&file, "a").unwrap();
        finder::write(&file, &[("Red".into(), 6)]).unwrap();
        let mut store = Store::default();
        assert!(store.seen(&file));
        assert_eq!(store.tagged("Red"), std::slice::from_ref(&file));
        assert_eq!(store.color("Red"), 6);
        finder::write(&file, &[]).unwrap();
        assert!(store.tagged("Red").is_empty());
    }
}

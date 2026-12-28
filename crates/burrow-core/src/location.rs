// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! `croft://<device>/<project>/<path>` addresses and the folders they stand for. Every path the
//! sidecar touches comes through here, so nothing outside a folder Croft opened is read or
//! written (NFR-5).

use std::path::{Path, PathBuf};

use crate::{Error, Kind, Result};

/// A folder Croft has opened: its address and where it is on this device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    /// Always ends with `/`.
    pub uri: String,
    pub name: String,
    pub path: PathBuf,
}

impl Root {
    pub fn new(uri: impl Into<String>, name: impl Into<String>, path: impl Into<PathBuf>) -> Self {
        let mut uri = uri.into();
        if !uri.ends_with('/') {
            uri.push('/');
        }
        Self {
            uri,
            name: name.into(),
            path: path.into(),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Roots(Vec<Root>);

fn denied() -> Error {
    Error::new(
        Kind::Denied,
        "burrow-location-open-denied",
        "That is outside the folders Burrow may use.",
    )
}

/// Whether a file name can be written as one segment of an address.
pub fn addressable(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0'])
}

impl Roots {
    pub fn new(roots: Vec<Root>) -> Self {
        Self(roots)
    }

    pub fn all(&self) -> &[Root] {
        &self.0
    }

    /// The root an address is under and the segments below it.
    fn split<'a, 'u>(&'a self, uri: &'u str) -> Result<(&'a Root, Vec<&'u str>)> {
        let (root, rest) = self
            .0
            .iter()
            .find_map(|root| {
                if let Some(rest) = uri.strip_prefix(&root.uri) {
                    Some((root, rest))
                } else if root.uri.trim_end_matches('/') == uri {
                    Some((root, ""))
                } else {
                    None
                }
            })
            .ok_or_else(denied)?;
        let parts: Vec<&str> = rest
            .split('/')
            .filter(|p| !matches!(*p, "" | "."))
            .collect();
        if parts.iter().any(|p| !addressable(p)) {
            return Err(denied());
        }
        Ok((root, parts))
    }

    /// The path of an address, with links followed for the check: what is read or listed stays
    /// inside its root.
    pub fn resolve(&self, uri: &str) -> Result<PathBuf> {
        let (root, parts) = self.split(uri)?;
        let path = parts.iter().fold(root.path.clone(), |path, p| path.join(p));
        confine(&root.path, &path)?;
        Ok(path)
    }

    /// The path of an entry that is renamed, moved or trashed: a link is the entry itself, so
    /// only its folder is followed. A root is not an entry.
    pub fn resolve_entry(&self, uri: &str) -> Result<PathBuf> {
        let (root, parts) = self.split(uri)?;
        if parts.is_empty() {
            return Err(Error::new(
                Kind::Denied,
                "burrow-location-change-root",
                "An opened folder itself can't be moved, renamed or trashed.",
            ));
        }
        let path = parts.iter().fold(root.path.clone(), |path, p| path.join(p));
        confine(&root.path, path.parent().unwrap_or(&root.path))?;
        Ok(path)
    }

    /// The path an address names, with nothing looked up on disk. Only for addresses Burrow
    /// has just made from its own listing: it does not check where links lead.
    pub fn path_of(&self, uri: &str) -> Result<PathBuf> {
        let (root, parts) = self.split(uri)?;
        Ok(parts.iter().fold(root.path.clone(), |path, p| path.join(p)))
    }

    /// The address of a path under one of the roots (the deepest when roots nest).
    pub fn uri_of(&self, path: &Path) -> Option<String> {
        let root = self
            .0
            .iter()
            .filter(|root| path.starts_with(&root.path))
            .max_by_key(|root| root.path.components().count())?;
        let mut uri = root.uri.clone();
        for (at, part) in path.strip_prefix(&root.path).ok()?.components().enumerate() {
            let name = part.as_os_str().to_str()?;
            if !addressable(name) {
                return None;
            }
            if at > 0 {
                uri.push('/');
            }
            uri.push_str(name);
        }
        Some(uri)
    }
}

/// Fails when the deepest part of `path` that exists is, after links, outside `root`.
fn confine(root: &Path, path: &Path) -> Result<()> {
    let real_root = root.canonicalize().map_err(|_| denied())?;
    let mut probe = path;
    loop {
        match probe.canonicalize() {
            Ok(real) if real.starts_with(&real_root) => return Ok(()),
            Ok(_) => return Err(denied()),
            // A link that leads nowhere could lead out once its target is made.
            Err(_) if probe.symlink_metadata().is_ok() => return Err(denied()),
            Err(_) => probe = probe.parent().ok_or_else(denied)?,
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn roots(path: &Path) -> Roots {
        Roots::new(vec![Root::new("croft://local/p1", "p", path)])
    }

    #[test]
    fn nfr5_an_address_maps_into_its_root_and_back() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("a b")).unwrap();
        let roots = roots(dir.path());
        let path = roots.resolve("croft://local/p1/a b/é.txt").unwrap();
        assert_eq!(path, dir.path().join("a b").join("é.txt"));
        assert_eq!(roots.uri_of(&path).unwrap(), "croft://local/p1/a b/é.txt");
        assert_eq!(roots.resolve("croft://local/p1/").unwrap(), dir.path());
    }

    #[test]
    fn nfr5_an_address_never_leaves_its_root() {
        let dir = tempfile::tempdir().unwrap();
        let roots = roots(dir.path());
        for uri in [
            "croft://local/p1/../x",
            "croft://local/p2/x",
            "croft://local/p1/a\\..\\x",
            "file:///etc/passwd",
        ] {
            assert_eq!(roots.resolve(uri).unwrap_err().kind, Kind::Denied, "{uri}");
        }
        assert!(roots.resolve_entry("croft://local/p1/").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn nfr5_a_link_out_of_the_root_is_an_entry_but_not_a_way_out() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("out")).unwrap();
        let roots = roots(dir.path());
        assert!(roots.resolve("croft://local/p1/out").is_err());
        assert!(roots.resolve("croft://local/p1/out/new.txt").is_err());
        assert!(roots.resolve_entry("croft://local/p1/out").is_ok());
        assert!(roots.resolve_entry("croft://local/p1/out/x").is_err());
    }

    #[test]
    fn nfr1_the_path_of_a_listed_entry_needs_no_look_at_the_disk() {
        let roots = Roots::new(vec![Root::new("croft://local/p1", "p", "/nowhere")]);
        assert_eq!(
            roots.path_of("croft://local/p1/a/b").unwrap(),
            Path::new("/nowhere").join("a").join("b")
        );
        assert!(roots.path_of("croft://local/p1/../x").is_err());
    }
}

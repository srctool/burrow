// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use std::fs;
use std::path::PathBuf;

use burrow_core::archive;
use burrow_core::compress::{compress, zip_path};
use burrow_core::ops::Control;

fn made() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_path_buf();
    fs::create_dir_all(root.join("trip/raw")).unwrap();
    fs::create_dir(root.join("trip/empty")).unwrap();
    fs::write(root.join("trip/raw/a.txt"), "alpha").unwrap();
    fs::write(root.join("b.txt"), "beta").unwrap();
    (dir, root)
}

#[test]
fn br_2_the_zip_is_named_as_finder_names_it_and_never_overwrites() {
    let (_dir, root) = made();
    let one = [root.join("b.txt")];
    let two = [root.join("b.txt"), root.join("trip")];
    assert_eq!(zip_path(&one), root.join("b.txt.zip"));
    assert_eq!(zip_path(&two), root.join("Archive.zip"));
    fs::write(root.join("Archive.zip"), "mine").unwrap();
    assert_eq!(zip_path(&two), root.join("Archive 2.zip"));
}

#[test]
fn br_2_files_and_folders_are_put_in_one_zip_and_left_as_they_were() {
    let (_dir, root) = made();
    let mut steps = Vec::new();
    compress(
        &[root.join("trip"), root.join("b.txt")],
        &Control::default(),
        &mut steps,
    )
    .unwrap();
    let zip = root.join("Archive.zip");
    assert_eq!(steps.len(), 1);
    assert_eq!(steps[0].paths(), vec![zip.as_path()]);

    let out = root.join("out");
    fs::create_dir(&out).unwrap();
    archive::extract(&zip, None, &[], &out, &Control::default(), &mut Vec::new()).unwrap();
    let under = out.join("Archive");
    assert_eq!(
        fs::read_to_string(under.join("trip/raw/a.txt")).unwrap(),
        "alpha"
    );
    assert_eq!(fs::read_to_string(under.join("b.txt")).unwrap(), "beta");
    assert!(under.join("trip/empty").is_dir());
    assert_eq!(fs::read_to_string(root.join("b.txt")).unwrap(), "beta");
}

#[test]
fn br_2_a_cancelled_or_failed_compress_leaves_no_half_zip() {
    let (_dir, root) = made();
    let cancelled = Control::default();
    cancelled.cancel();
    let names = || {
        let mut all: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        all.sort();
        all
    };
    let before = names();
    let mut steps = Vec::new();
    assert!(compress(&[root.join("trip")], &cancelled, &mut steps).is_err());
    assert!(compress(&[root.join("gone")], &Control::default(), &mut steps).is_err());
    assert_eq!(names(), before);
    assert!(steps.is_empty());
}

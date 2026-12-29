// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use std::fs;
use std::path::{Path, PathBuf};

use burrow_core::places::{self, Favourites, Os, Place};

fn names(places: &[Place]) -> Vec<&str> {
    places.iter().map(|p| p.name.as_str()).collect()
}

fn folders(under: &Path, of: &[&str]) {
    for name in of {
        fs::create_dir_all(under.join(name)).unwrap();
    }
}

#[test]
fn fr32_the_standard_folders_that_exist_come_in_the_file_managers_order() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("ana");
    folders(&home, &["Downloads", "Desktop", "Documents", "Pictures"]);
    let shown = places::standard(Os::Mac, &home);
    let under_home: Vec<&str> = names(&shown)
        .into_iter()
        .filter(|n| *n != "Applications")
        .collect();
    assert_eq!(
        under_home,
        ["Desktop", "Documents", "Downloads", "Pictures", "ana"]
    );
    assert_eq!(
        names(&places::standard(Os::Windows, &home)),
        ["ana", "Desktop", "Documents", "Downloads", "Pictures"]
    );
}

#[test]
fn fr32_the_cloud_apps_folders_are_named_after_their_service() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    folders(
        home,
        &[
            "Library/Mobile Documents/com~apple~CloudDocs",
            "Library/CloudStorage/GoogleDrive-ana@example.com",
            "Library/CloudStorage/OneDrive-Personal",
            "Library/CloudStorage/.hidden",
        ],
    );
    let shown = places::cloud(Os::Mac, home, None);
    assert_eq!(names(&shown), ["iCloud Drive", "Google Drive", "OneDrive"]);
}

#[test]
fn fr32_on_windows_and_linux_cloud_folders_in_home_are_listed_once() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    folders(home, &["OneDrive", "Dropbox", "iCloudDrive"]);
    let one = home.join("OneDrive");
    let shown = places::cloud(Os::Windows, home, Some(&one));
    assert_eq!(names(&shown), ["OneDrive", "iCloud Drive", "Dropbox"]);
    assert_eq!(
        names(&places::cloud(Os::Linux, home, None)),
        ["OneDrive", "Dropbox"]
    );
}

#[cfg(unix)]
#[test]
fn fr32_every_volume_is_a_disk_and_the_boot_disk_leads_to_the_root() {
    let dir = tempfile::tempdir().unwrap();
    folders(dir.path(), &["USB", ".timemachine"]);
    std::os::unix::fs::symlink("/", dir.path().join("Macintosh HD")).unwrap();
    let shown = places::volumes(dir.path());
    assert_eq!(names(&shown), ["Macintosh HD", "USB"]);
    assert_eq!(shown[0].path, Path::new("/"));
}

#[test]
fn fr32_volumes_the_finder_hides_are_left_out() {
    let mounted = "/dev/disk3s1 on / (apfs, local)\n\
        /dev/disk3s3 on /Volumes/Recovery (apfs, local, nobrowse)\n\
        /dev/disk5s1 on /Volumes/My Stick (msdos, local)\n";
    assert_eq!(
        places::unbrowsable(mounted),
        [Path::new("/Volumes/Recovery")]
    );
}

#[test]
fn fr32_linux_disks_are_the_root_and_what_is_mounted_for_the_user() {
    let mounts = "/dev/sda1 / ext4 rw 0 0\nproc /proc proc rw 0 0\n\
        /dev/sdb1 /media/ana/My\\040Stick vfat rw 0 0\n/dev/sdc1 /run/media/ana/card exfat rw 0 0\n\
        /dev/sda2 /boot ext4 rw 0 0\n";
    let shown = places::mounts(mounts);
    assert_eq!(names(&shown), ["Computer", "My Stick", "card"]);
    assert_eq!(shown[1].path, Path::new("/media/ana/My Stick"));
}

#[test]
fn fr32_linux_bookmarks_are_read_from_gnome_and_kde() {
    let gtk = "file:///home/ana/My%20Work Work\nsftp://host/x remote\nfile:///srv/music\n";
    let kde = r#"<bookmark href="file:///home/ana/Books"><title>Reading &amp; more</title></bookmark>
<bookmark href="trash:/"><title>Trash</title></bookmark>"#;
    let shown = places::gtk_bookmarks(gtk);
    assert_eq!(names(&shown), ["Work", "music"]);
    assert_eq!(shown[0].path, Path::new("/home/ana/My Work"));
    assert_eq!(names(&places::kde_bookmarks(kde)), ["Reading & more"]);
}

#[test]
fn fr32_windows_quick_access_is_read_line_by_line() {
    let out = "Desktop\tC:\\Users\\ana\\Desktop\r\nThis PC\t::{20D04FE0}\r\n\tC:\\x\r\nbad\r\n";
    let shown = places::quick_access(out);
    assert_eq!(names(&shown), ["Desktop"]);
}

#[test]
fn fr33_folders_are_pinned_moved_and_removed_and_the_order_is_kept() {
    let dir = tempfile::tempdir().unwrap();
    folders(dir.path(), &["a", "b", "c"]);
    let at = |name: &str| dir.path().join(name);
    let standard = [at("a"), at("b")].map(Place::of);
    let file = dir.path().join("favourites.json");

    let mut kept = Favourites::load(&file);
    assert_eq!(names(&kept.list(&standard)), ["a", "b"]);
    kept.pin(&standard, &at("c"));
    kept.pin(&standard, &at("c"));
    kept.shift(&standard, &at("c"), 0);
    kept.unpin(&standard, &at("a"));
    kept.save(&file).unwrap();

    let again = Favourites::load(&file);
    assert_eq!(names(&again.list(&standard)), ["c", "b"]);
}

#[test]
fn fr33_a_favourite_that_is_gone_is_not_shown() {
    let dir = tempfile::tempdir().unwrap();
    let gone: PathBuf = dir.path().join("gone");
    let mut kept = Favourites::default();
    kept.pin(&[], &gone);
    assert!(kept.list(&[]).is_empty());
}

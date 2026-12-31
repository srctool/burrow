// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Opening a disk image and ejecting it, on images made here.

#![cfg(target_os = "macos")]
#![allow(clippy::unwrap_used)]

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use burrow_core::location::{Root, Roots};
use burrow_core::places::Place;
use burrow_sidecar::service::{Machine, Service, file_uri};
use serde_json::{Value, json};

/// A sparse bundle made in `dir` and attached; detached again when dropped.
struct Image {
    mount: PathBuf,
}

impl Image {
    fn attached(dir: &Path, name: &str) -> Self {
        let volume = format!("{name}-{}", std::process::id());
        let bundle = dir.join(format!("{name}.sparsebundle"));
        let made = Command::new("/usr/bin/hdiutil")
            .args(["create", "-quiet", "-size", "20m", "-fs", "APFS"])
            .args(["-type", "SPARSEBUNDLE", "-volname", &volume])
            .arg(&bundle)
            .status()
            .unwrap();
        assert!(made.success());
        let attached = Command::new("/usr/bin/hdiutil")
            .args(["attach", "-quiet", "-nobrowse"])
            .arg(&bundle)
            .status()
            .unwrap();
        assert!(attached.success());
        Self {
            mount: Path::new("/Volumes").join(volume),
        }
    }
}

impl Drop for Image {
    fn drop(&mut self) {
        if self.mount.is_dir() {
            let _ = Command::new("/usr/bin/hdiutil")
                .args(["detach", "-quiet", "-force"])
                .arg(&self.mount)
                .status();
        }
    }
}

fn service(dir: &Path, disk: &Path) -> Service {
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new("croft://local/p1", "p", dir)]));
    service.set_machine(Machine {
        home: Some(dir.to_path_buf()),
        one_drive: None,
        disks: vec![Place::new("Image", disk)],
    });
    service
}

fn disk(places: &Value) -> &Value {
    &places["disks"][0]
}

#[test]
fn fr32_an_attached_image_opens_as_its_disk_and_ejects() {
    let dir = tempfile::tempdir().unwrap();
    let image = Image::attached(dir.path(), "BurrowEject");
    let service = service(dir.path(), &image.mount);

    let opened = service
        .handle(
            "burrow.image",
            json!({ "uri": "croft://local/p1/BurrowEject.sparsebundle", "open": true }),
        )
        .unwrap();
    assert_eq!(
        opened,
        json!({ "image": true, "file": file_uri(&image.mount) })
    );

    let places = service.handle("burrow.places", json!({})).unwrap();
    assert_eq!(disk(&places)["eject"], true);

    // A program inside the disk keeps it, and is named.
    let mut holding = Command::new("/bin/sleep")
        .arg("30")
        .current_dir(&image.mount)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let refused = service.handle("burrow.eject", json!({ "file": file_uri(&image.mount) }));
    holding.kill().unwrap();
    holding.wait().unwrap();
    let refused = refused.unwrap_err();
    assert_eq!(refused.code, "burrow-disk-eject-busy");
    assert!(refused.message.contains("sleep"), "{}", refused.message);

    service
        .handle("burrow.eject", json!({ "file": file_uri(&image.mount) }))
        .unwrap();
    assert!(!image.mount.exists());
}

#[test]
fn fr32_a_plain_folder_is_not_an_image_and_only_listed_disks_eject() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("films")).unwrap();
    let service = service(dir.path(), &dir.path().join("films"));
    let opened = service
        .handle(
            "burrow.image",
            json!({ "uri": "croft://local/p1/films", "open": true }),
        )
        .unwrap();
    assert_eq!(opened, json!({ "image": false, "file": null }));

    let refused = service.handle("burrow.eject", json!({ "file": file_uri(dir.path()) }));
    assert_eq!(refused.unwrap_err().code, "burrow-disk-eject-unknown");
}

#[test]
fn fr32_macos_says_when_a_disk_comes_or_goes() {
    use std::sync::mpsc::channel;
    use std::time::Duration;

    let dir = tempfile::tempdir().unwrap();
    let (tx, rx) = channel();
    assert!(burrow_sidecar::watch_disks(move || {
        let _ = tx.send(());
    }));
    // The disks already there are told first.
    while rx.recv_timeout(Duration::from_secs(3)).is_ok() {}

    let image = Image::attached(dir.path(), "BurrowWatch");
    rx.recv_timeout(Duration::from_secs(10)).expect("mounted");
    while rx.recv_timeout(Duration::from_secs(3)).is_ok() {}

    let service = service(dir.path(), &image.mount);
    service
        .handle("burrow.eject", json!({ "file": file_uri(&image.mount) }))
        .unwrap();
    rx.recv_timeout(Duration::from_secs(10)).expect("ejected");
    burrow_sidecar::stop_watching();
}

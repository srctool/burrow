// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use burrow_core::disks;

#[test]
fn fr32_a_sparsebundle_folder_is_a_disk_image() {
    let dir = tempfile::tempdir().unwrap();
    let bundle = dir.path().join("Backup.SparseBundle");
    std::fs::create_dir(&bundle).unwrap();
    std::fs::write(dir.path().join("note.sparsebundle"), "a file").unwrap();
    assert!(disks::is_image(&bundle));
    assert!(!disks::is_image(&dir.path().join("note.sparsebundle")));
    assert!(!disks::is_image(dir.path()));
}

#[test]
fn fr32_a_refused_eject_names_the_program_using_the_disk() {
    let said = "Unmount of disk11 failed: at least one volume could not be unmounted\n\
                Unmount was dissented by PID 5534 (/usr/local/bin/My Editor)\n\
                Dissenter parent PPID 5516 (/bin/zsh)\n";
    assert_eq!(disks::blocker(said).as_deref(), Some("My Editor"));
    assert_eq!(disks::blocker("something else"), None);
}

#[cfg(target_os = "macos")]
#[test]
fn fr32_the_mount_point_of_an_attached_image_is_found() {
    use std::path::Path;

    let info = br#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>images</key><array>
  <dict>
    <key>image-path</key><string>/x/other.sparsebundle</string>
    <key>system-entities</key><array>
      <dict><key>mount-point</key><string>/Volumes/Other</string></dict>
    </array>
  </dict>
  <dict>
    <key>image-path</key><string>/x/mine.sparsebundle</string>
    <key>system-entities</key><array>
      <dict><key>dev-entry</key><string>/dev/disk10</string></dict>
      <dict><key>mount-point</key><string>/Volumes/Mine</string></dict>
    </array>
  </dict>
</array></dict></plist>"#;
    assert_eq!(
        disks::mounted(info, Path::new("/x/mine.sparsebundle")).as_deref(),
        Some(Path::new("/Volumes/Mine"))
    );
    assert_eq!(
        disks::mounted(info, Path::new("/x/none.sparsebundle")),
        None
    );
}

#[cfg(target_os = "macos")]
#[test]
fn fr32_only_a_built_in_disk_may_not_be_ejected() {
    let info = |internal: &str, bus: &str| {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>Internal</key><{internal}/><key>BusProtocol</key><string>{bus}</string></dict></plist>"#
        )
    };
    assert!(disks::built_in(info("true", "Apple Fabric").as_bytes()));
    assert!(!disks::built_in(info("true", "Disk Image").as_bytes()));
    assert!(!disks::built_in(info("false", "USB").as_bytes()));
}

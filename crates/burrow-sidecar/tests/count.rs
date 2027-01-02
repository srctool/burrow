// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use std::fs;

use burrow_core::location::{Root, Roots};
use burrow_sidecar::service::Service;
use serde_json::json;

#[test]
fn fr38_before_a_folder_goes_every_file_in_it_is_counted() {
    let dir = tempfile::tempdir().unwrap();
    let trip = dir.path().join("trip");
    fs::create_dir_all(trip.join("raw/.cache")).unwrap();
    for file in ["a.jpg", "notes.txt", "raw/b.cr2", "raw/.cache/c", "raw/.d"] {
        fs::write(trip.join(file), "x").unwrap();
    }
    // A link is one entry to lose, not what it points at.
    #[cfg(unix)]
    std::os::unix::fs::symlink(dir.path(), trip.join("raw/out")).unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));

    let got = service
        .handle("burrow.count", json!({ "uri": "croft://local/p1/trip" }))
        .unwrap();
    assert_eq!(got["files"], if cfg!(unix) { 6 } else { 5 });
    assert!(got["path"].as_str().unwrap().ends_with("trip"));
}

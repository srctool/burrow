// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use std::fs;

use burrow_core::location::{Root, Roots};
use burrow_sidecar::service::Service;
use serde_json::{Value, json};

#[test]
fn br_4_a_typed_path_is_looked_at_only_inside_what_is_open() {
    let dir = tempfile::tempdir().unwrap();
    let open = dir.path().canonicalize().unwrap().join("open");
    fs::create_dir_all(open.join("sub")).unwrap();
    fs::write(open.join("sub/a.txt"), "x").unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new("croft://local/p1", "p", &open)]));
    let locate = |path: &std::path::Path| {
        service.handle("burrow.locate", json!({ "text": path.to_str().unwrap() }))
    };

    let file = locate(&open.join("sub/a.txt")).unwrap();
    assert_eq!(file["uri"], "croft://local/p1/sub/a.txt");
    assert_eq!(file["folder"], false);
    assert_eq!(locate(&open.join("sub")).unwrap()["folder"], true);
    assert!(locate(&open.join("gone")).is_err());

    // Outside is only named, there or not.
    let outside = locate(&dir.path().join("nowhere")).unwrap();
    assert_eq!(outside["uri"], Value::Null);
    assert!(outside["file"].as_str().unwrap().starts_with("file://"));

    // A link to an open folder is that folder.
    #[cfg(unix)]
    {
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&open, &link).unwrap();
        let got = locate(&link.join("sub")).unwrap();
        assert_eq!(got["uri"], "croft://local/p1/sub");
    }
    assert!(
        service
            .handle("burrow.locate", json!({ "text": "a.txt" }))
            .is_err()
    );
}

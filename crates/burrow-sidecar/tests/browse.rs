// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use burrow_core::location::{Root, Roots};
use burrow_sidecar::service::Service;
use serde_json::json;

#[test]
fn fr1_a_view_browses_and_reads_by_address_only() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.md"), "# hi").unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));

    let roots = service.handle("burrow.roots", json!({})).unwrap();
    assert_eq!(roots["roots"][0]["uri"], "croft://local/p1/");
    let listed = service
        .handle("burrow.list", json!({ "uri": "croft://local/p1/" }))
        .unwrap();
    assert_eq!(listed["items"][0]["name"], "a.md");
    let read = service
        .handle(
            "burrow.read",
            json!({ "uri": "croft://local/p1/a.md", "offset": 2 }),
        )
        .unwrap();
    assert_eq!(read, json!({ "data": "aGk=", "size": 4 }));
    let refused = service.handle("burrow.list", json!({ "uri": "croft://local/p2/" }));
    assert_eq!(refused.unwrap_err().code, "burrow-location-open-denied");
}

#[test]
fn fr3_the_session_comes_back_after_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let first = Service::default();
    first.set_storage(dir.path().join("store"));
    let session = json!({ "tabs": [{ "uri": "croft://local/p1/" }] });
    first
        .handle("burrow.session.set", json!({ "session": session }))
        .unwrap();
    let second = Service::default();
    second.set_storage(dir.path().join("store"));
    let got = second.handle("burrow.session.get", json!({})).unwrap();
    assert_eq!(got["session"], session);
}

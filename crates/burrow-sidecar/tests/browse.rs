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

/// Asks for the jobs until `id` ends, as a view does.
fn finished(service: &Service, id: u64) -> String {
    loop {
        let report = service.handle("burrow.jobs", json!({})).unwrap();
        let job = report["jobs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|j| j["id"] == id);
        match job.map(|j| j["state"].as_str().unwrap().to_owned()) {
            Some(state) if state != "running" => return state,
            _ => std::thread::sleep(std::time::Duration::from_millis(5)),
        }
    }
}

#[test]
fn fr9_files_are_made_renamed_copied_and_undone_by_address() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    service.set_storage(dir.path().join(".store"));

    let made = service
        .handle(
            "burrow.newFolder",
            json!({ "uri": "croft://local/p1/", "name": "new" }),
        )
        .unwrap();
    let renamed = service
        .handle(
            "burrow.rename",
            json!({ "uri": made["uri"], "name": "kept" }),
        )
        .unwrap();
    assert_eq!(renamed["uri"], "croft://local/p1/kept");
    std::fs::write(dir.path().join("a.txt"), "a").unwrap();
    let job = service
        .handle(
            "burrow.copy",
            json!({ "sources": ["croft://local/p1/a.txt"], "into": "croft://local/p1/kept" }),
        )
        .unwrap();
    assert_eq!(finished(&service, job["job"].as_u64().unwrap()), "done");
    assert!(dir.path().join("kept/a.txt").exists());

    // What could be undone still can after a restart: the rename is under the copy.
    assert!(dir.path().join(".store/undo.json").exists());
    let outside = service.handle(
        "burrow.move",
        json!({ "sources": ["croft://local/p1/a.txt"], "into": "croft://local/p2/" }),
    );
    assert_eq!(outside.unwrap_err().code, "burrow-location-open-denied");
    service.handle("burrow.undo", json!({})).unwrap();
    assert!(!dir.path().join("kept/a.txt").exists());
    service.handle("burrow.undo", json!({})).unwrap();
    assert!(dir.path().join("new").is_dir());
}

#[test]
fn fr12_fr15_names_are_searched_and_tags_follow_a_rename_and_its_undo() {
    let dir = tempfile::tempdir().unwrap();
    let store = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("sub")).unwrap();
    std::fs::write(dir.path().join("sub/photo.jpg"), "p").unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    service.set_storage(store.path().to_owned());

    let found = loop {
        let answer = service
            .handle("burrow.search", json!({ "query": "pho" }))
            .unwrap();
        if answer["indexing"] == false {
            break answer;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    };
    assert_eq!(found["items"][0]["uri"], "croft://local/p1/sub/photo.jpg");

    service
        .handle(
            "burrow.tag.set",
            json!({ "uris": ["croft://local/p1/sub/photo.jpg"], "add": ["Trip"] }),
        )
        .unwrap();
    service
        .handle(
            "burrow.rename",
            json!({ "uri": "croft://local/p1/sub", "name": "holiday" }),
        )
        .unwrap();
    let tagged = |service: &Service| {
        service
            .handle("burrow.tagged", json!({ "name": "Trip" }))
            .unwrap()["items"][0]["uri"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    assert_eq!(tagged(&service), "croft://local/p1/holiday/photo.jpg");
    service.handle("burrow.undo", json!({})).unwrap();
    assert_eq!(tagged(&service), "croft://local/p1/sub/photo.jpg");
}

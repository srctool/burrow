// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use std::path::Path;
use std::time::Duration;

use burrow_core::location::{Root, Roots};
use burrow_sidecar::service::Service;
use serde_json::{Value, json};

fn service(files: &Path, store: &Path) -> Service {
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new("croft://local/p1/", "p", files)]));
    service.set_storage(store.to_owned());
    service
}

fn search(service: &Service, query: &str) -> Value {
    service
        .handle("burrow.search", json!({ "query": query }))
        .unwrap()
}

/// Asks until the walk is over, as a view does.
fn walked(service: &Service, query: &str) -> Value {
    loop {
        let got = search(service, query);
        if got["indexing"] == false {
            return got;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn names(got: &Value) -> Vec<String> {
    let items = got["items"].as_array().unwrap();
    items
        .iter()
        .map(|i| i["name"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn fr12_reported_changes_reach_a_search_without_another_walk() {
    let files = tempfile::tempdir().unwrap();
    let store = tempfile::tempdir().unwrap();
    let service = service(files.path(), store.path());
    service.handle("burrow.watching", json!({})).unwrap();
    assert!(names(&walked(&service, "note")).is_empty());

    std::fs::write(files.path().join("note.txt"), "").unwrap();
    service
        .handle(
            "burrow.changed",
            json!({ "uris": ["croft://local/p1/note.txt", "croft://local/p9/x"] }),
        )
        .unwrap();
    let got = search(&service, "note");
    assert_eq!(got["indexing"], false);
    assert_eq!(names(&got), ["note.txt"]);
}

#[test]
fn fr12_after_a_restart_the_saved_names_answer_while_the_walk_runs() {
    let files = tempfile::tempdir().unwrap();
    let store = tempfile::tempdir().unwrap();
    std::fs::write(files.path().join("saved.txt"), "").unwrap();
    walked(&service(files.path(), store.path()), "saved");
    assert!(store.path().join("index.bin").is_file());

    // A new run answers its first question from the saved names.
    let got = search(&service(files.path(), store.path()), "saved");
    assert_eq!(names(&got), ["saved.txt"]);
}

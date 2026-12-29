// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use std::fs;
use std::path::Path;
use std::time::Duration;

use burrow_core::location::{Root, Roots};
use burrow_core::places::Place;
use burrow_sidecar::service::{Machine, Service, file_uri};
use serde_json::{Value, json};

/// A home with `Documents` and `work`, and one disk beside it.
fn machine(dir: &Path) -> Machine {
    for folder in ["home/Documents", "home/work", "disk/films"] {
        fs::create_dir_all(dir.join(folder)).unwrap();
    }
    Machine {
        home: Some(dir.join("home")),
        one_drive: None,
        disks: vec![Place::new("Stick", dir.join("disk"))],
    }
}

fn named<'a>(places: &'a Value, section: &str, name: &str) -> Option<&'a Value> {
    places[section]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == name)
}

#[test]
fn fr32_places_say_how_to_open_them_and_where_they_are_once_opened() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::default();
    service.set_machine(machine(dir.path()));

    let before = service.handle("burrow.places", json!({})).unwrap();
    let documents = named(&before, "favourites", "Documents").unwrap();
    assert_eq!(
        documents["file"],
        file_uri(&dir.path().join("home/Documents"))
    );
    assert_eq!(documents.get("uri"), None);
    assert_eq!(named(&before, "disks", "Stick").unwrap().get("uri"), None);

    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/home/",
        "home",
        dir.path().join("home"),
    )]));
    let after = service.handle("burrow.places", json!({})).unwrap();
    assert_eq!(
        named(&after, "favourites", "Documents").unwrap()["uri"],
        "croft://local/home/Documents"
    );
    assert_eq!(
        named(&after, "favourites", "home").unwrap()["uri"],
        "croft://local/home/"
    );
    assert_eq!(named(&after, "disks", "Stick").unwrap().get("uri"), None);
}

#[test]
fn fr37_the_home_entry_says_it_is_home() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::default();
    service.set_machine(machine(dir.path()));
    let places = service.handle("burrow.places", json!({})).unwrap();
    assert_eq!(named(&places, "favourites", "home").unwrap()["home"], true);
    let documents = named(&places, "favourites", "Documents").unwrap();
    assert_eq!(documents.get("home"), None);
}

#[test]
fn fr33_a_pinned_folder_stays_after_a_restart_and_can_be_removed() {
    let dir = tempfile::tempdir().unwrap();
    let start = |dir: &Path| {
        let service = Service::default();
        service.set_machine(machine(dir));
        service.set_storage(dir.join("store"));
        service.set_roots(Roots::new(vec![Root::new(
            "croft://local/home/",
            "home",
            dir.join("home"),
        )]));
        service
    };
    fs::create_dir_all(dir.path().join("store")).unwrap();
    let first = start(dir.path());
    first
        .handle(
            "burrow.places.pin",
            json!({ "uri": "croft://local/home/work" }),
        )
        .unwrap();
    let work = file_uri(&dir.path().join("home/work"));
    first
        .handle("burrow.places.move", json!({ "file": work, "to": 0 }))
        .unwrap();

    let second = start(dir.path());
    let places = second.handle("burrow.places", json!({})).unwrap();
    assert_eq!(places["favourites"][0]["name"], "work");
    let places = second
        .handle("burrow.places.unpin", json!({ "file": work }))
        .unwrap();
    assert!(named(&places, "favourites", "work").is_none());
}

#[test]
fn fr35_search_stays_in_the_place_the_tab_is_in() {
    let dir = tempfile::tempdir().unwrap();
    let service = Service::default();
    service.set_machine(machine(dir.path()));
    fs::write(dir.path().join("home/work/report.txt"), "").unwrap();
    fs::write(dir.path().join("disk/films/report.mov"), "").unwrap();
    service.set_roots(Roots::new(vec![
        Root::new("croft://local/home/", "home", dir.path().join("home")),
        Root::new("croft://local/disk/", "Stick", dir.path().join("disk")),
    ]));
    let found = |under: &str| loop {
        let got = service
            .handle(
                "burrow.search",
                json!({ "query": "report", "under": under }),
            )
            .unwrap();
        if got["indexing"] == false {
            let names: Vec<String> = got["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|i| i["name"].as_str().unwrap().to_owned())
                .collect();
            break names;
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    assert_eq!(found("croft://local/home/work"), ["report.txt"]);
    assert_eq!(found("croft://local/disk/"), ["report.mov"]);
}

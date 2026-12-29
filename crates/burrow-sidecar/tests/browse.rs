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

/// A ZIP holding `docs/a.txt` and `docs/b.txt`, stored without compression.
fn zip(path: &std::path::Path) {
    let file = std::fs::File::create(path).unwrap();
    let mut writer =
        bale_core::formats::create(path, bale_core::formats::Format::Zip, &Default::default())
            .unwrap();
    drop(file);
    for (name, text) in [("docs/a.txt", "alpha"), ("docs/b.txt", "beta")] {
        let entry = bale_core::formats::Entry::file(name, text.len() as u64);
        writer.add(&entry, &mut text.as_bytes()).unwrap();
    }
    writer.finish().unwrap();
}

#[test]
fn fr17_ac6_an_archive_opens_like_a_folder_and_one_file_comes_out_alone() {
    let dir = tempfile::tempdir().unwrap();
    zip(&dir.path().join("pack.zip"));
    std::fs::create_dir(dir.path().join("out")).unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    let list = |uri: &str| {
        service
            .handle("burrow.list", json!({ "uri": uri }))
            .unwrap()["items"]
            .clone()
    };

    // A folder is listed in the file system's order.
    let here = list("croft://local/p1/");
    let mut entries = here.as_array().unwrap().iter();
    let packed = entries.find(|i| i["name"] == "pack.zip").unwrap();
    assert_eq!(packed["kind"], "archive");
    let top = list("croft://local/p1/pack.zip");
    assert_eq!(top[0]["uri"], "croft://local/p1/pack.zip/docs");
    assert_eq!(list("croft://local/p1/pack.zip/docs")[1]["name"], "b.txt");

    let refused = service.handle(
        "burrow.trash",
        json!({ "uris": ["croft://local/p1/pack.zip/docs/a.txt"] }),
    );
    assert_eq!(refused.unwrap_err().code, "burrow-archive-change-readOnly");

    let job = service
        .handle(
            "burrow.copy",
            json!({ "sources": ["croft://local/p1/pack.zip/docs/a.txt"], "into": "croft://local/p1/out" }),
        )
        .unwrap()["job"]
        .as_u64()
        .unwrap();
    assert_eq!(finished(&service, job), "done");
    assert_eq!(
        std::fs::read_to_string(dir.path().join("out/a.txt")).unwrap(),
        "alpha"
    );
    assert_eq!(
        std::fs::read_dir(dir.path().join("out")).unwrap().count(),
        1
    );

    let job = service
        .handle(
            "burrow.extract",
            json!({ "uri": "croft://local/p1/pack.zip" }),
        )
        .unwrap()["job"]
        .as_u64()
        .unwrap();
    assert_eq!(finished(&service, job), "done");
    assert!(dir.path().join("pack/docs/b.txt").exists());
}

#[test]
fn fr21_a_batch_is_previewed_renamed_and_undone_by_address() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.txt"), "a").unwrap();
    std::fs::write(dir.path().join("b.txt"), "b").unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    service.set_storage(dir.path().join("store"));
    let uris = json!(["croft://local/p1/b.txt", "croft://local/p1/a.txt"]);
    let pattern = json!({ "number": { "prefix": true, "start": 1, "step": 1, "digits": 2, "separator": "-" } });
    let args = json!({ "uris": uris, "pattern": pattern });

    let preview = service
        .handle("burrow.rename.preview", args.clone())
        .unwrap();
    assert_eq!(
        preview["rows"][0],
        json!({ "name": "b.txt", "newName": "01-b.txt", "status": "ok", "message": null })
    );
    assert!(dir.path().join("b.txt").exists());

    let done = service.handle("burrow.rename.batch", args).unwrap();
    assert_eq!(
        done["uris"],
        json!(["croft://local/p1/01-b.txt", "croft://local/p1/02-a.txt"])
    );
    assert!(dir.path().join("02-a.txt").exists());
    assert!(!dir.path().join("store/rename.json").exists());

    service.handle("burrow.undo", json!({})).unwrap();
    assert!(dir.path().join("a.txt").exists() && dir.path().join("b.txt").exists());
}

#[test]
fn fr23_a_view_lists_a_folder_with_its_subfolders() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("sub")).unwrap();
    std::fs::write(dir.path().join("sub/a.png"), "x").unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    let got = service
        .handle("burrow.tree", json!({ "uri": "croft://local/p1/" }))
        .unwrap();
    assert_eq!(got["items"][0]["uri"], "croft://local/p1/sub/a.png");
    assert_eq!(got["capped"], false);
    let refused = service.handle("burrow.tree", json!({ "uri": "croft://local/p2/" }));
    assert_eq!(refused.unwrap_err().code, "burrow-location-open-denied");
}

#[test]
fn fr26_a_view_asks_for_the_folder_tree() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("sub")).unwrap();
    std::fs::write(dir.path().join("sub/a.png"), "x").unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    let got = service
        .handle("burrow.folders", json!({ "uri": "croft://local/p1/" }))
        .unwrap();
    assert_eq!(
        got["folders"][1],
        json!({ "uri": "croft://local/p1/sub", "name": "sub", "files": 1 })
    );
    assert_eq!(got["capped"], false);
}

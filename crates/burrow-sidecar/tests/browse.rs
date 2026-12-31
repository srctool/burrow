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
fn fr37_copy_path_gives_the_real_paths() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a b.md"), "x").unwrap();
    let service = Service::default();
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    let got = service
        .handle(
            "burrow.paths",
            json!({ "uris": ["croft://local/p1/a b.md", "croft://local/p1/"] }),
        )
        .unwrap();
    let real = |p: std::path::PathBuf| p.to_string_lossy().into_owned();
    let paths: Vec<&str> = got["paths"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|p| p.as_str())
        .collect();
    assert_eq!(paths.len(), 2);
    assert!(paths[0].ends_with("a b.md"));
    assert_eq!(
        std::fs::canonicalize(paths[1]).map(real).unwrap(),
        std::fs::canonicalize(dir.path()).map(real).unwrap()
    );
    let refused = service.handle("burrow.paths", json!({ "uris": ["croft://local/p2/x"] }));
    assert!(refused.is_err());
}

#[test]
fn fr38_a_marked_folder_says_so_and_the_tag_lists_what_is_marked() {
    let dir = tempfile::tempdir().unwrap();
    for file in [
        "one/a.png",
        "one/sub/b.mp4",
        "one/c.txt",
        "two/d.jpg",
        "plain/e.png",
        "loose.gif",
    ] {
        let path = dir.path().join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "x").unwrap();
    }
    let service = Service::default();
    service.set_storage(dir.path().join(".store"));
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    let listed = |uri: &str| {
        service
            .handle("burrow.list", json!({ "uri": uri }))
            .unwrap()
    };
    assert_eq!(listed("croft://local/p1/one").get("media"), None);

    service
        .handle(
            "burrow.tag.create",
            json!({ "name": "Holiday", "opens": "media" }),
        )
        .unwrap();
    service
        .handle(
            "burrow.tag.set",
            json!({ "uris": [
                "croft://local/p1/one",
                "croft://local/p1/one/sub",
                "croft://local/p1/two",
                "croft://local/p1/loose.gif",
            ], "add": ["Holiday"], "remove": [] }),
        )
        .unwrap();
    assert_eq!(listed("croft://local/p1/one")["media"], true);

    let names = |method: &str, args: serde_json::Value| {
        let got = service.handle(method, args).unwrap();
        let mut names: Vec<String> = got["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["name"].as_str().unwrap().to_owned())
            .collect();
        names.sort();
        names
    };
    assert_eq!(
        names("burrow.media", json!({ "uri": "croft://local/p1/one" })),
        ["a.png", "b.mp4"]
    );
    // The tag itself names the folders and reads nothing inside them.
    assert_eq!(
        names("burrow.tagged", json!({ "name": "Holiday" })),
        ["loose.gif", "one", "sub", "two"]
    );
    // Set back to a normal folder, it is one again.
    service
        .handle(
            "burrow.tag.edit",
            json!({ "name": "Holiday", "opens": "folder" }),
        )
        .unwrap();
    assert_eq!(listed("croft://local/p1/one").get("media"), None);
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

#[cfg(target_os = "macos")]
#[test]
fn fr13_asking_for_tags_reads_what_the_system_finds_and_walks_nothing() {
    use burrow_core::tags::finder;
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("sub")).unwrap();
    for (file, tag) in [("known.txt", "Found"), ("sub/other.txt", "Unasked")] {
        std::fs::write(dir.path().join(file), "x").unwrap();
        finder::write(&dir.path().join(file), &[(tag.into(), 0)]).unwrap();
    }
    let service = Service::default();
    // Stands for Spotlight: it knows one of the two.
    service.set_tag_finder(|folder| vec![folder.join("known.txt")]);
    service.set_roots(Roots::new(vec![Root::new(
        "croft://local/p1",
        "p",
        dir.path(),
    )]));
    let tags = loop {
        let answer = service.handle("burrow.tags", json!({})).unwrap();
        if answer["indexing"] == false {
            break answer["tags"].clone();
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    };
    let names: Vec<&str> = tags
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|t| t["name"].as_str())
        .collect();
    assert_eq!(names, ["Found"]);
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! FR-21: rename several files and folders together.

use std::fs;
use std::path::{Path, PathBuf};

use burrow_core::rename::{Number, Pattern, Row, Status, apply, preview, recover};
use burrow_core::undo::Journal;
use tempfile::TempDir;

/// Each name as a file holding its own first name; a trailing `/` makes a folder.
fn folder(names: &[&str]) -> (TempDir, Vec<PathBuf>) {
    let dir = tempfile::tempdir().expect("temp dir");
    let paths = names
        .iter()
        .map(|name| {
            let path = dir.path().join(name.trim_end_matches('/'));
            if name.ends_with('/') {
                fs::create_dir(&path).expect("folder");
            } else {
                fs::write(&path, name).expect("file");
            }
            path
        })
        .collect();
    (dir, paths)
}

fn listed(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .expect("read")
        .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

fn read(path: PathBuf) -> String {
    fs::read_to_string(path).expect("read")
}

fn replace(find: &str, with: &str) -> Pattern {
    Pattern {
        find: find.into(),
        replace: with.into(),
        ..Pattern::default()
    }
}

fn regex(find: &str, with: &str) -> Pattern {
    Pattern {
        regex: true,
        ..replace(find, with)
    }
}

fn numbered(prefix: bool, start: u64, step: u64, digits: u32, separator: &str) -> Pattern {
    Pattern {
        number: Some(Number {
            prefix,
            start,
            step,
            digits,
            separator: separator.into(),
        }),
        ..Pattern::default()
    }
}

fn names(rows: &[Row]) -> Vec<&str> {
    rows.iter().map(|r| r.new_name.as_str()).collect()
}

fn statuses(rows: &[Row]) -> Vec<Status> {
    rows.iter().map(|r| r.status).collect()
}

#[test]
fn fr21_finds_and_replaces_in_the_name_without_the_extension() {
    let (_dir, paths) = folder(&["draft.draft", ".draftrc", "v1.draft/"]);
    let rows = preview(&paths, &replace("draft", "final"));
    // A folder and a dotfile have no extension.
    assert_eq!(names(&rows), ["final.draft", ".finalrc", "v1.final"]);
}

#[test]
fn fr21_takes_the_extension_and_the_case_as_asked() {
    let (_dir, paths) = folder(&["Note.TXT"]);
    let mut pattern = replace("txt", "md");
    assert_eq!(names(&preview(&paths, &pattern)), ["Note.TXT"]);
    pattern.extension = true;
    assert_eq!(names(&preview(&paths, &pattern)), ["Note.md"]);
    pattern.match_case = true;
    assert_eq!(names(&preview(&paths, &pattern)), ["Note.TXT"]);
}

#[test]
fn fr21_reads_a_regular_expression_and_plain_text_as_written() {
    let (_dir, paths) = folder(&["photo12.jpg"]);
    assert_eq!(
        names(&preview(&paths, &regex(r"(\d+)", "[$1]"))),
        ["photo[12].jpg"]
    );
    assert_eq!(
        names(&preview(&paths, &replace("12", "$1"))),
        ["photo$1.jpg"]
    );
    let broken = preview(&paths, &regex("(", "x"));
    assert_eq!(statuses(&broken), [Status::Invalid]);
    assert!(broken[0].message.is_some());
}

#[test]
fn fr21_numbers_in_the_order_given() {
    let (_dir, paths) = folder(&["b.jpg", "a.jpg"]);
    let rows = preview(&paths, &numbered(false, 1, 1, 3, "_"));
    assert_eq!(names(&rows), ["b_001.jpg", "a_002.jpg"]);
    let rows = preview(&paths, &numbered(true, 10, 5, 2, "-"));
    assert_eq!(names(&rows), ["10-b.jpg", "15-a.jpg"]);
}

#[test]
fn fr21_marks_each_name_unchanged_ok_duplicate_taken_or_invalid() {
    let (dir, paths) = folder(&["one.txt", "two.txt", "three.txt", "four.txt", "keep.txt"]);
    fs::write(dir.path().join("there.txt"), "there").expect("file");
    let pattern = regex("^(one|two)$", "same");
    assert_eq!(
        statuses(&preview(&paths[..3], &pattern)),
        [Status::Duplicate, Status::Duplicate, Status::Unchanged]
    );
    assert_eq!(
        statuses(&preview(&paths[..2], &regex("^one$", "there"))),
        [Status::Taken, Status::Unchanged]
    );
    assert_eq!(
        statuses(&preview(&paths[..2], &regex("^one$", "a/b"))),
        [Status::Invalid, Status::Unchanged]
    );
    assert_eq!(
        statuses(&preview(&paths[..1], &replace("one", "new"))),
        [Status::Ok]
    );
    // A name that stays is not free for another of the batch.
    assert_eq!(
        statuses(&preview(&paths[3..], &regex("^four$", "keep"))),
        [Status::Duplicate, Status::Duplicate]
    );
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn fr21_names_that_differ_only_in_case_are_the_same_name_here() {
    let (_dir, paths) = folder(&["a1.txt", "a2.txt"]);
    let rows = preview(&paths, &regex("^a1$", "A2"));
    assert_eq!(statuses(&rows), [Status::Duplicate, Status::Duplicate]);
    // Changing only the case of one's own name is fine.
    assert_eq!(
        statuses(&preview(&paths[..1], &regex("^a1$", "A1"))),
        [Status::Ok]
    );
}

#[test]
fn fr21_a_chain_and_a_case_change_lose_nothing_and_one_undo_takes_all_back() {
    let (dir, paths) = folder(&["1.txt", "2.txt", "3.txt"]);
    // 1 → 2, 2 → 3, 3 → 4: every name but the last is freed by the batch itself.
    let steps = apply(&paths, &numbered_over(2), None).expect("renamed");
    assert_eq!(listed(dir.path()), ["2.txt", "3.txt", "4.txt"]);
    assert_eq!(read(dir.path().join("2.txt")), "1.txt");
    assert_eq!(read(dir.path().join("4.txt")), "3.txt");

    let mut journal = Journal::default();
    journal.record(steps);
    assert!(journal.undo(|_| true).expect("undone"));
    assert_eq!(listed(dir.path()), ["1.txt", "2.txt", "3.txt"]);
    assert_eq!(read(dir.path().join("1.txt")), "1.txt");
    assert!(journal.redo(|_| true).expect("redone"));
    assert_eq!(read(dir.path().join("3.txt")), "2.txt");
}

/// Every name replaced by its number, from `start`.
fn numbered_over(start: u64) -> Pattern {
    Pattern {
        number: numbered(false, start, 1, 1, "").number,
        ..regex("^.*$", "")
    }
}

#[test]
fn fr21_renames_a_folder_and_what_is_inside_it_together() {
    let (dir, mut paths) = folder(&["old/"]);
    let inside = paths[0].join("old.txt");
    fs::write(&inside, "inside").expect("file");
    paths.push(inside);
    let steps = apply(&paths, &replace("old", "new"), None).expect("renamed");
    assert_eq!(read(dir.path().join("new/new.txt")), "inside");

    let mut journal = Journal::default();
    journal.record(steps);
    journal.undo(|_| true).expect("undone");
    assert_eq!(read(dir.path().join("old/old.txt")), "inside");
}

#[test]
fn fr21_refuses_the_whole_batch_when_one_name_is_wrong() {
    let (dir, paths) = folder(&["a.txt", "b.txt"]);
    fs::write(dir.path().join("taken.txt"), "").expect("file");
    let error = apply(&paths, &regex("^b$", "taken"), None).expect_err("refused");
    assert_eq!(error.code, "burrow-files-rename-batch");
    assert_eq!(listed(dir.path()), ["a.txt", "b.txt", "taken.txt"]);
}

#[test]
fn fr21_a_batch_stopped_in_the_middle_is_put_back() {
    let (dir, paths) = folder(&["1.txt", "2.txt"]);
    let record = dir.path().join("kept").join("rename.json");
    // What a crash leaves: the record, and the files part way.
    let temp = |n: u8| dir.path().join(format!(".burrow-rename-test-{n}"));
    let plan = |committing: bool| {
        fs::create_dir_all(dir.path().join("kept")).expect("folder");
        let moves: Vec<_> = paths
            .iter()
            .zip([temp(0), temp(1)])
            .zip(["2.txt", "3.txt"])
            .map(|((from, temp), to)| {
                serde_json::json!({ "from": from, "temp": temp, "to": dir.path().join(to) })
            })
            .collect();
        let plan = serde_json::json!({ "groups": [moves], "group": 0, "committing": committing });
        fs::write(&record, plan.to_string()).expect("record");
    };

    // Stopped while staging: only the first is aside.
    plan(false);
    fs::rename(&paths[0], temp(0)).expect("stage");
    recover(&record);
    assert_eq!(listed(dir.path()), ["1.txt", "2.txt", "kept"]);
    assert!(!record.exists());

    // Stopped while committing: the first has its new name, which is the second's old one.
    plan(true);
    fs::rename(&paths[0], temp(0)).expect("stage");
    fs::rename(&paths[1], temp(1)).expect("stage");
    fs::rename(temp(0), &paths[1]).expect("commit");
    recover(&record);
    assert_eq!(listed(dir.path()), ["1.txt", "2.txt", "kept"]);
    assert_eq!(read(paths[0].clone()), "1.txt");
    assert_eq!(read(paths[1].clone()), "2.txt");
}

#[test]
fn fr21_a_finished_batch_leaves_no_record() {
    let (dir, paths) = folder(&["a.txt"]);
    let record = dir.path().join("rename.json");
    apply(&paths, &replace("a", "b"), Some(&record)).expect("renamed");
    assert_eq!(listed(dir.path()), ["b.txt"]);
}

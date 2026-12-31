// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

use std::fs;

use burrow_core::trash::Trashed;
use burrow_core::undo::{Journal, Step};

fn moved(from: &str, to: &str) -> Step {
    Step::Moved {
        from: from.into(),
        to: to.into(),
    }
}

fn undo_name(steps: Vec<Step>) -> Option<String> {
    let mut journal = Journal::default();
    journal.record(steps);
    journal.names().0
}

#[test]
fn br_6_the_menu_names_what_it_would_undo() {
    assert_eq!(Journal::default().names(), (None, None));
    assert_eq!(
        undo_name(vec![moved("/a/x.txt", "/a/y.txt")]).as_deref(),
        Some("rename of x.txt")
    );
    assert_eq!(
        undo_name(vec![
            moved("/a/x", "/b/x"),
            moved("/a/y", "/b/y"),
            moved("/a/z", "/b/z")
        ])
        .as_deref(),
        Some("move of 3 items")
    );
    assert_eq!(
        undo_name(vec![Step::created("/a/new".into())]).as_deref(),
        Some("adding new")
    );
    let gone = Step::Trashed(Trashed {
        original: "/a/x.txt".into(),
        at: "/trash/x.txt".into(),
    });
    assert_eq!(
        undo_name(vec![gone]).as_deref(),
        Some("Move to Trash of x.txt")
    );
}

#[test]
fn br_6_redo_is_named_like_the_action_it_repeats() {
    let dir = tempfile::tempdir().unwrap();
    let (from, to) = (dir.path().join("old.txt"), dir.path().join("new.txt"));
    fs::write(&to, "x").unwrap();
    let mut journal = Journal::default();
    journal.record(vec![Step::Moved {
        from: from.clone(),
        to,
    }]);
    journal.undo(|_| true).unwrap();
    assert_eq!(journal.names(), (None, Some("rename of old.txt".into())));

    let copy = dir.path().join("copy.txt");
    fs::write(&copy, "x").unwrap();
    journal.record(vec![Step::created(copy)]);
    journal.undo(|_| true).unwrap();
    assert_eq!(journal.names(), (None, Some("adding copy.txt".into())));
}

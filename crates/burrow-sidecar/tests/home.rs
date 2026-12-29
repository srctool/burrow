// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

#![allow(clippy::unwrap_used)]

use std::path::Path;

use burrow_sidecar::service::{Service, file_uri};
use serde_json::json;

#[cfg(not(windows))]
#[test]
fn fr1_a_folder_is_addressed_as_a_file_uri() {
    assert_eq!(file_uri(Path::new("/Users/me")), "file:///Users/me");
    assert_eq!(
        file_uri(Path::new("/home/ana maría/50% #1?")),
        "file:///home/ana%20mar%C3%ADa/50%25%20%231%3F"
    );
}

#[cfg(windows)]
#[test]
fn fr1_a_folder_is_addressed_as_a_file_uri() {
    assert_eq!(
        file_uri(Path::new(r"C:\Users\ana maria")),
        "file:///C:/Users/ana%20maria"
    );
}

#[test]
fn fr1_the_home_folder_is_where_a_general_field_starts() {
    let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let home = std::env::var_os(variable).unwrap();
    let answer = Service::default().handle("burrow.home", json!({})).unwrap();
    assert_eq!(answer["uri"], file_uri(Path::new(&home)));
}

#[test]
fn fr1_a_set_start_folder_is_addressed_and_a_tilde_means_home() {
    let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let home = std::env::var_os(variable).unwrap();
    let home = Path::new(&home);
    let ask = |path: &str| {
        let answer = Service::default().handle("burrow.home", json!({ "path": path }));
        answer.unwrap()["uri"].as_str().unwrap().to_owned()
    };
    let set = home.join("work");
    assert_eq!(ask(set.to_str().unwrap()), file_uri(&set));
    assert_eq!(ask("~"), file_uri(home));
    assert_eq!(ask("~/work"), file_uri(&home.join("work")));
    assert_eq!(ask("  "), file_uri(home));
    assert_eq!(ask("not/a/full/path"), file_uri(home));
}

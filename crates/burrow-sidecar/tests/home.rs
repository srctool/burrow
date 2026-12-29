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

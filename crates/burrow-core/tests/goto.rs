// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

// The paths read here are written the Unix way.
#![cfg(unix)]

use std::path::{Path, PathBuf};

use burrow_core::goto::typed_path;

#[test]
fn br_4_a_typed_or_pasted_path_is_read() {
    let home = Path::new("/home/me");
    let read = |text| typed_path(text, Some(home));
    let docs = Some(PathBuf::from("/home/me/My Docs"));
    assert_eq!(read("  /home/me/My Docs \n"), docs);
    assert_eq!(read("\"/home/me/My Docs\""), docs);
    assert_eq!(read("'/home/me/My Docs'"), docs);
    assert_eq!(read("~/My Docs"), docs);
    assert_eq!(read("file:///home/me/My%20Docs"), docs);
    assert_eq!(read("~"), Some(home.to_path_buf()));
    assert_eq!(read("My Docs"), None);
    assert_eq!(read(""), None);
}

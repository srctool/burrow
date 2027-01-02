// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! A path as a person types or pastes it: quoted, starting at home, or a `file://` address.

use std::path::{Path, PathBuf};

fn unquoted(text: &str) -> &str {
    ['"', '\'']
        .iter()
        .find_map(|&q| text.strip_prefix(q)?.strip_suffix(q))
        .unwrap_or(text)
}

fn unescaped(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let code = bytes
            .get(at + 1..at + 3)
            .filter(|_| bytes[at] == b'%')
            .and_then(|hex| std::str::from_utf8(hex).ok())
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match code {
            Some(byte) => {
                out.push(byte);
                at += 3;
            }
            None => {
                out.push(bytes[at]);
                at += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The full path `text` means, or `None` when it is not one.
pub fn typed_path(text: &str, home: Option<&Path>) -> Option<PathBuf> {
    let text = unquoted(text.trim());
    let path = if let Some(address) = text.strip_prefix("file://") {
        let decoded = unescaped(address);
        // `file:///C:/x` carries a slash before the drive.
        let drive = decoded.as_bytes().get(2) == Some(&b':');
        PathBuf::from(if cfg!(windows) && drive {
            &decoded[1..]
        } else {
            &decoded
        })
    } else if text == "~" {
        home?.to_path_buf()
    } else if let Some(rest) = text.strip_prefix("~/").or_else(|| text.strip_prefix("~\\")) {
        home?.join(rest)
    } else {
        PathBuf::from(text)
    };
    path.is_absolute().then_some(path)
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

use std::fmt;
use std::io;

/// Which family of failure, so the sidecar can pick the JSON-RPC code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Invalid,
    Denied,
    NotFound,
    Conflict,
    Cancelled,
    Io,
}

/// A failure with a stable code (`burrow-<area>-<op>-<reason>`) and words for the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub kind: Kind,
    pub code: &'static str,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(kind: Kind, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            code,
            message: message.into(),
        }
    }

    /// An I/O failure on `name` while doing what `code` names.
    pub fn io(code: &'static str, name: &std::path::Path, error: &io::Error) -> Self {
        let kind = match error.kind() {
            io::ErrorKind::NotFound => Kind::NotFound,
            io::ErrorKind::PermissionDenied => Kind::Denied,
            io::ErrorKind::AlreadyExists => Kind::Conflict,
            _ => Kind::Io,
        };
        let shown = name.file_name().map_or_else(
            || name.display().to_string(),
            |n| n.to_string_lossy().into_owned(),
        );
        Self::new(kind, code, format!("{shown}: {error}"))
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for Error {}

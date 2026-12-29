// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Burrow's file work, free of the plugin API so it can be tested on temporary folders.

pub mod archive;
pub mod audio;
mod error;
pub mod jobs;
pub mod list;
pub mod location;
pub mod ops;
pub mod picture;
pub mod play;
pub mod rename;
pub mod search;
pub mod tags;
pub mod trash;
pub mod undo;
pub mod video;

pub use error::{Error, Kind, Result};

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Burrow's file work, free of the plugin API so it can be tested on temporary folders.

pub mod archive;
pub mod compress;
pub mod disks;
mod error;
pub mod goto;
pub mod jobs;
pub mod list;
pub mod location;
pub mod ops;
pub mod places;
pub mod search;
pub mod tags;
pub mod trash;
pub mod undo;

pub use error::{Error, Kind, Result};

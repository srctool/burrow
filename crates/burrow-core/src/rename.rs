// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Renaming several entries together (FR-21). The new names and the two-stage moves come from
//! Wiki's Find Replace Rename, brought under MPL-2.0.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use regex::Regex;
use serde::{Deserialize, Serialize};

use crate::ops::{entry_name, rename_new, taken};
use crate::undo::Step;
use crate::{Error, Kind, Result};

/// The widest a number is padded.
const MAX_DIGITS: usize = 10;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Number {
    /// Before the name rather than after it.
    pub prefix: bool,
    pub start: u64,
    pub step: u64,
    pub digits: u32,
    pub separator: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Pattern {
    pub find: String,
    pub replace: String,
    /// `find` is a regular expression, and `replace` may use what it captured.
    pub regex: bool,
    pub match_case: bool,
    /// Find and replace looks at the extension too.
    pub extension: bool,
    pub number: Option<Number>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Ok,
    Unchanged,
    /// Two of the batch would get this name.
    Duplicate,
    /// Something that stays has this name.
    Taken,
    Invalid,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    #[serde(skip)]
    pub path: PathBuf,
    pub name: String,
    pub new_name: String,
    pub status: Status,
    pub message: Option<String>,
}

/// The name before its last dot and after it. A folder or a dotfile has no extension.
fn split(name: &str, folder: bool) -> (&str, &str) {
    match name.rfind('.') {
        Some(at) if at > 0 && !folder => name.split_at(at),
        _ => (name, ""),
    }
}

fn matcher(pattern: &Pattern) -> std::result::Result<Option<Regex>, regex::Error> {
    if pattern.find.is_empty() {
        return Ok(None);
    }
    let source = if pattern.regex {
        pattern.find.clone()
    } else {
        regex::escape(&pattern.find)
    };
    let flag = if pattern.match_case { "" } else { "(?i)" };
    Regex::new(&format!("{flag}{source}")).map(Some)
}

fn new_name(
    name: &str,
    folder: bool,
    pattern: &Pattern,
    find: Option<&Regex>,
    index: u64,
) -> String {
    let replaced = |text: &str| match find {
        Some(find) if pattern.regex => find.replace_all(text, &pattern.replace).into_owned(),
        Some(find) => find
            .replace_all(text, regex::NoExpand(&pattern.replace))
            .into_owned(),
        None => text.to_owned(),
    };
    let (stem, extension) = split(name, folder);
    let (stem, extension) = if pattern.extension {
        let whole = replaced(name);
        let (stem, extension) = split(&whole, folder);
        (stem.to_owned(), extension.to_owned())
    } else {
        (replaced(stem), extension.to_owned())
    };
    let Some(number) = &pattern.number else {
        return format!("{stem}{extension}");
    };
    let value = number
        .start
        .saturating_add(index.saturating_mul(number.step));
    let width = (number.digits as usize).min(MAX_DIGITS);
    let value = format!("{value:0width$}");
    let separator = &number.separator;
    if number.prefix {
        format!("{value}{separator}{stem}{extension}")
    } else {
        format!("{stem}{separator}{value}{extension}")
    }
}

/// How two names are compared: the usual disks of macOS and Windows ignore case.
fn fold(name: &str) -> String {
    if cfg!(any(target_os = "macos", windows)) {
        name.to_lowercase()
    } else {
        name.to_owned()
    }
}

fn key(row: &Row, name: &str) -> (Option<PathBuf>, String) {
    (row.path.parent().map(Path::to_owned), fold(name))
}

/// What each entry would be called, numbered in the order given.
pub fn preview(paths: &[PathBuf], pattern: &Pattern) -> Vec<Row> {
    let (find, broken) = match matcher(pattern) {
        Ok(find) => (find, None),
        Err(error) => (None, Some(error.to_string())),
    };
    let mut rows: Vec<Row> = paths
        .iter()
        .zip(0..)
        .map(|(path, index)| {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let folder = path.symlink_metadata().is_ok_and(|m| m.is_dir());
            let new_name = if broken.is_some() {
                name.clone()
            } else {
                new_name(&name, folder, pattern, find.as_ref(), index)
            };
            let status = if broken.is_some() || entry_name(&new_name).is_err() {
                Status::Invalid
            } else if new_name == name {
                Status::Unchanged
            } else {
                Status::Ok
            };
            Row {
                path: path.clone(),
                name,
                new_name,
                status,
                message: broken.clone(),
            }
        })
        .collect();

    let mut wanted = HashMap::new();
    for row in &rows {
        *wanted.entry(key(row, &row.new_name)).or_insert(0) += 1;
    }
    // The names the batch itself gives up.
    let freed: HashSet<_> = rows
        .iter()
        .filter(|row| row.status == Status::Ok)
        .map(|row| key(row, &row.name))
        .collect();
    for row in &mut rows {
        if row.status == Status::Invalid {
            continue;
        }
        if wanted[&key(row, &row.new_name)] > 1 {
            row.status = Status::Duplicate;
        } else if row.status == Status::Ok
            && taken(&row.path.with_file_name(&row.new_name))
            && !freed.contains(&key(row, &row.new_name))
        {
            row.status = Status::Taken;
        }
    }
    rows
}

#[derive(Debug, Serialize, Deserialize)]
struct Move {
    from: PathBuf,
    temp: PathBuf,
    to: PathBuf,
}

/// What a batch is about to do, and how far it got: enough to put it back after a crash.
/// Each group is moved aside and then named before the next: what is inside a folder comes
/// before the folder.
#[derive(Debug, Serialize, Deserialize)]
struct Plan {
    groups: Vec<Vec<Move>>,
    group: usize,
    committing: bool,
}

fn save(plan: &Plan, record: Option<&Path>) -> Result<()> {
    let Some(record) = record else { return Ok(()) };
    let part = record.with_extension("part");
    serde_json::to_vec(plan)
        .map_err(std::io::Error::other)
        .and_then(|bytes| {
            fs::create_dir_all(record.parent().unwrap_or(Path::new(".")))?;
            fs::write(&part, bytes)?;
            fs::rename(&part, record)
        })
        .map_err(|e| Error::io("burrow-files-rename-record", record, &e))
}

fn run(plan: &mut Plan, record: Option<&Path>) -> Result<()> {
    for group in 0..plan.groups.len() {
        (plan.group, plan.committing) = (group, false);
        save(plan, record)?;
        for m in &plan.groups[group] {
            rename_new(&m.from, &m.temp)?;
        }
        plan.committing = true;
        save(plan, record)?;
        for m in &plan.groups[group] {
            rename_new(&m.temp, &m.to)?;
        }
    }
    Ok(())
}

/// Puts every entry of the plan back under its first name, newest move first. The record goes
/// once all are back.
fn put_back(mut plan: Plan, record: Option<&Path>) {
    let mut whole = true;
    let mut rename = |from: &Path, to: &Path| {
        if let Err(e) = rename_new(from, to) {
            eprintln!("burrow: couldn't put back {}: {e}", to.display());
            whole = false;
        }
    };
    let keep = |plan: &Plan| {
        if let Err(e) = save(plan, record) {
            eprintln!("burrow: {e}");
        }
    };
    while plan.group < plan.groups.len() {
        if plan.committing {
            // One no longer aside has its new name: aside again first.
            for m in &plan.groups[plan.group] {
                if !taken(&m.temp) {
                    rename(&m.to, &m.temp);
                }
            }
            plan.committing = false;
            keep(&plan);
        }
        for m in &plan.groups[plan.group] {
            if taken(&m.temp) {
                rename(&m.temp, &m.from);
            }
        }
        if plan.group == 0 {
            break;
        }
        (plan.group, plan.committing) = (plan.group - 1, true);
        keep(&plan);
    }
    if whole && let Some(record) = record {
        let _ = fs::remove_file(record);
    }
}

/// Renames them all, or none. The steps are what undo takes back.
pub fn apply(paths: &[PathBuf], pattern: &Pattern, record: Option<&Path>) -> Result<Vec<Step>> {
    let rows = preview(paths, pattern);
    if rows
        .iter()
        .any(|r| !matches!(r.status, Status::Ok | Status::Unchanged))
    {
        return Err(Error::new(
            Kind::Conflict,
            "burrow-files-rename-batch",
            "Some of those names can't be used, so nothing was renamed.",
        ));
    }
    let mut changing: Vec<&Row> = rows.iter().filter(|r| r.status == Status::Ok).collect();
    // Deepest first, so a folder is renamed after what is inside it.
    changing.sort_by_key(|r| std::cmp::Reverse(r.path.components().count()));
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let temp = |index: usize| format!(".burrow-rename-{}-{stamp}-{index}", std::process::id());
    let mut plan = Plan {
        groups: Vec::new(),
        group: 0,
        committing: false,
    };
    let mut depth = 0;
    for (index, row) in changing.iter().enumerate() {
        if plan.groups.is_empty() || row.path.components().count() != depth {
            depth = row.path.components().count();
            plan.groups.push(Vec::new());
        }
        if let Some(group) = plan.groups.last_mut() {
            group.push(Move {
                from: row.path.clone(),
                temp: row.path.with_file_name(temp(index)),
                to: row.path.with_file_name(&row.new_name),
            });
        }
    }
    if let Err(error) = run(&mut plan, record) {
        put_back(plan, record);
        return Err(error);
    }
    if let Some(record) = record {
        let _ = fs::remove_file(record);
    }
    let moved = |from: &Path, to: &Path| Step::Moved {
        from: from.to_owned(),
        to: to.to_owned(),
    };
    Ok(plan
        .groups
        .iter()
        .flat_map(|group| {
            let aside = group.iter().map(|m| moved(&m.from, &m.temp));
            aside.chain(group.iter().map(|m| moved(&m.temp, &m.to)))
        })
        .collect())
}

/// Puts back what a batch left half done, if Burrow stopped in the middle of one.
pub fn recover(record: &Path) {
    if let Some(plan) = fs::read(record)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    {
        put_back(plan, Some(record));
    }
}

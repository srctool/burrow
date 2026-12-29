// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! What this computer has to show in the sidebar. Names and paths only: the sidecar runs as
//! the user, and opening a place is still Croft's to allow.

use std::path::PathBuf;

use burrow_core::places::{self, Os, Place};

#[derive(Debug, Clone)]
pub struct Machine {
    pub home: Option<PathBuf>,
    /// Where Windows says `OneDrive` is.
    pub one_drive: Option<PathBuf>,
    pub disks: Vec<Place>,
}

pub(crate) fn home() -> Option<PathBuf> {
    let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(variable)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

fn disks() -> Vec<Place> {
    match Os::current() {
        Os::Mac => {
            let mounted = std::process::Command::new("/sbin/mount")
                .output()
                .map(|out| String::from_utf8_lossy(&out.stdout).into_owned())
                .unwrap_or_default();
            let hidden = places::unbrowsable(&mounted);
            let mut disks = places::volumes("/Volumes".as_ref());
            disks.retain(|disk| !hidden.contains(&disk.path));
            disks
        }
        Os::Linux => places::mounts(&std::fs::read_to_string("/proc/mounts").unwrap_or_default()),
        Os::Windows => ('A'..='Z')
            .map(|letter| Place::new(format!("{letter}:"), format!("{letter}:\\")))
            .filter(|disk| disk.path.is_dir())
            .collect(),
    }
}

impl Machine {
    #[must_use]
    pub fn real() -> Self {
        Self {
            home: home(),
            one_drive: std::env::var_os("OneDrive").map(PathBuf::from),
            disks: disks(),
        }
    }
}

/// The favourites before the user changes them: the system's folders, and what its file
/// manager lists besides, where that can be read.
pub(crate) fn standard(machine: &Machine) -> Vec<Place> {
    let Some(home) = machine.home.as_deref() else {
        return Vec::new();
    };
    let mut list = places::standard(Os::current(), home);
    let more = match Os::current() {
        // Finder's own list is closed to other programs.
        Os::Mac => Vec::new(),
        Os::Linux => {
            let read = |file: &str| std::fs::read_to_string(home.join(file)).unwrap_or_default();
            let mut more = places::gtk_bookmarks(&read(".config/gtk-3.0/bookmarks"));
            more.extend(places::kde_bookmarks(&read(
                ".local/share/user-places.xbel",
            )));
            more
        }
        Os::Windows => quick_access(),
    };
    for place in more {
        if place.path.is_dir() && !list.iter().any(|p| p.path == place.path) {
            list.push(place);
        }
    }
    list
}

#[cfg(not(windows))]
fn quick_access() -> Vec<Place> {
    Vec::new()
}

/// File Explorer's Quick access, asked of Windows' own shell. The question is fixed text; the
/// answer is kept for a minute, as the sidebar is asked for often.
#[cfg(windows)]
fn quick_access() -> Vec<Place> {
    use std::os::windows::process::CommandExt;
    use std::sync::{Mutex, PoisonError};
    use std::time::{Duration, Instant};

    const NO_WINDOW: u32 = 0x0800_0000;
    const ASK: &str = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; \
        (New-Object -ComObject Shell.Application)\
        .Namespace('shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}').Items() | \
        ForEach-Object { if ($_.IsFolder) { $_.Name + [char]9 + $_.Path } }";
    static KEPT: Mutex<Option<(Instant, Vec<Place>)>> = Mutex::new(None);

    let mut kept = KEPT.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((at, places)) = kept.as_ref()
        && at.elapsed() < Duration::from_secs(60)
    {
        return places.clone();
    }
    let places = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", ASK])
        .creation_flags(NO_WINDOW)
        .output()
        .map(|out| places::quick_access(&String::from_utf8_lossy(&out.stdout)))
        .unwrap_or_default();
    *kept = Some((Instant::now(), places.clone()));
    places
}

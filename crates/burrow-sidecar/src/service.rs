// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The methods, synchronous and host-free so tests call them on temporary folders.

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use base64::Engine;
use burrow_core::archive;
use burrow_core::compress::compress;
use burrow_core::goto;
use burrow_core::jobs::{Transfer, discard_to_trash, transfer};
use burrow_core::location::Roots;
use burrow_core::ops::{Answer, entry_name, rename_new};
use burrow_core::places::{self, Favourites, Os, Place};
use burrow_core::tags::{Opens, Store};
use burrow_core::undo::{Journal, Step};
use burrow_core::{Error, Kind, Result, list};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::archives::Archives;
use crate::find::{Find, TagSearch};
use crate::jobs::Jobs;
use crate::machine;
pub use crate::machine::Machine;

pub const METHODS: &[&str] = &[
    "burrow.roots",
    "burrow.home",
    "burrow.places",
    "burrow.places.pin",
    "burrow.places.unpin",
    "burrow.places.move",
    "burrow.image",
    "burrow.eject",
    "burrow.list",
    "burrow.media",
    "burrow.info",
    "burrow.count",
    "burrow.paths",
    "burrow.locate",
    "burrow.read",
    "burrow.session.get",
    "burrow.session.set",
    "burrow.copy",
    "burrow.move",
    "burrow.trash",
    "burrow.compress",
    "burrow.rename",
    "burrow.newFolder",
    "burrow.jobs",
    "burrow.job.pause",
    "burrow.job.cancel",
    "burrow.job.answer",
    "burrow.undo",
    "burrow.redo",
    "burrow.search",
    "burrow.tags",
    "burrow.tagged",
    "burrow.tag.create",
    "burrow.tag.set",
    "burrow.tag.edit",
    "burrow.extract",
    "burrow.unlock",
];

/// The most bytes one `burrow.read` answers; a view asks again for the rest.
pub const READ_MAX: u64 = 1 << 20;
const SESSION_MAX: usize = 256 * 1024;
/// More pictures and videos than this are not shown.
const MEDIA_MAX: usize = 10_000;

#[derive(Deserialize)]
struct ImageParams {
    uri: String,
    /// Mounts it, when it isn't yet.
    #[serde(default)]
    open: bool,
}

#[derive(Deserialize)]
struct EjectParams {
    file: String,
}

#[derive(Deserialize)]
struct HomeParams {
    path: Option<String>,
}

#[derive(Deserialize)]
struct LocateParams {
    text: String,
}

/// The `file://` address of a folder on this device.
#[must_use]
pub fn file_uri(path: &Path) -> String {
    let text = path.to_string_lossy();
    let text = text.replace(std::path::MAIN_SEPARATOR, "/");
    let mut uri = String::from("file://");
    if !text.starts_with('/') {
        uri.push('/');
    }
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~/:".contains(&byte) {
            uri.push(char::from(byte));
        } else {
            uri.push_str(&format!("%{byte:02X}"));
        }
    }
    uri
}

/// The folder a general field starts in: the one set in Croft's Settings when it is a full path
/// (`~` is home), or else the user's home, as a file manager starts somewhere without being asked.
fn start_folder(set: Option<&str>) -> Option<PathBuf> {
    let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let home = std::env::var_os(variable).map(PathBuf::from);
    let set = set.map(str::trim).and_then(|path| match path {
        "~" => home.clone(),
        _ => match path.strip_prefix("~/") {
            Some(rest) => home.as_ref().map(|home| home.join(rest)),
            None => Some(PathBuf::from(path)),
        },
    });
    set.filter(|path| path.is_absolute())
        .or_else(|| home.filter(|path| path.is_absolute()))
}

#[derive(Default)]
pub struct Service {
    roots: Mutex<Option<Roots>>,
    storage: Mutex<Option<PathBuf>>,
    jobs: Jobs,
    journal: Arc<Mutex<Journal>>,
    tags: Arc<Mutex<Store>>,
    find: Find,
    tag_search: TagSearch,
    archives: Archives,
    /// What a test says this computer is; `None` asks the computer.
    machine: Mutex<Option<Machine>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn params<T: DeserializeOwned>(args: Value) -> Result<T> {
    serde_json::from_value(args)
        .map_err(|e| Error::new(Kind::Invalid, "burrow-rpc-call-invalid", e.to_string()))
}

#[derive(Deserialize)]
struct ListParams {
    uri: String,
    #[serde(default)]
    hidden: bool,
}

#[derive(Deserialize)]
struct UriParams {
    uri: String,
}

#[derive(Deserialize)]
struct ReadParams {
    uri: String,
    #[serde(default)]
    offset: u64,
    length: Option<u64>,
}

#[derive(Deserialize)]
struct TransferParams {
    sources: Vec<String>,
    into: String,
}

#[derive(Deserialize)]
struct MediaParams {
    uri: String,
    #[serde(default)]
    hidden: bool,
}

#[derive(Deserialize)]
struct PathsParams {
    uris: Vec<String>,
}

#[derive(Deserialize)]
struct TrashParams {
    uris: Vec<String>,
}

#[derive(Deserialize)]
struct NameParams {
    uri: String,
    name: String,
}

#[derive(Deserialize)]
struct PauseParams {
    id: u64,
    paused: bool,
}

#[derive(Deserialize)]
struct IdParams {
    id: u64,
}

#[derive(Deserialize)]
struct AnswerParams {
    id: u64,
    answer: Answer,
    #[serde(default)]
    all: bool,
}

#[derive(Deserialize)]
struct SearchParams {
    query: String,
    #[serde(default)]
    hidden: bool,
    /// The folder the tab is in; the search stays in its place.
    under: Option<String>,
}

#[derive(Deserialize)]
struct PinParams {
    uri: String,
}

#[derive(Deserialize)]
struct PlaceParams {
    file: String,
    #[serde(default)]
    to: usize,
}

#[derive(Deserialize)]
struct TaggedParams {
    name: String,
}

#[derive(Deserialize)]
struct CreateTag {
    name: String,
    #[serde(default)]
    color: u8,
    #[serde(default)]
    opens: Opens,
}

#[derive(Deserialize)]
struct SetTags {
    uris: Vec<String>,
    #[serde(default)]
    add: Vec<String>,
    #[serde(default)]
    remove: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditTag {
    name: String,
    new_name: Option<String>,
    color: Option<u8>,
    opens: Option<Opens>,
    #[serde(default)]
    delete: bool,
}

#[derive(Deserialize)]
struct ExtractParams {
    uri: String,
    #[serde(default)]
    uris: Vec<String>,
    into: Option<String>,
}

#[derive(Deserialize)]
struct UnlockParams {
    uri: String,
    password: String,
}

#[derive(Deserialize)]
struct SessionParams {
    session: Value,
}

impl Service {
    pub fn set_roots(&self, roots: Roots) {
        *lock(&self.roots) = Some(roots);
    }

    pub fn has_roots(&self) -> bool {
        lock(&self.roots).is_some()
    }

    /// Where Burrow keeps its own files; what could be undone last time still can.
    pub fn set_storage(&self, path: PathBuf) {
        if let Some(journal) = fs::read(path.join("undo.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        {
            *lock(&self.journal) = journal;
        }
        *lock(&self.tags) = Store::load(&path.join("tags.json"));
        *lock(&self.storage) = Some(path);
    }

    pub fn has_storage(&self) -> bool {
        lock(&self.storage).is_some()
    }

    pub fn storage(&self) -> Option<PathBuf> {
        lock(&self.storage).clone()
    }

    fn roots(&self) -> Roots {
        lock(&self.roots).clone().unwrap_or_default()
    }

    fn session_file(&self) -> Option<PathBuf> {
        lock(&self.storage).as_ref().map(|s| s.join("session.json"))
    }

    fn undo_file(&self) -> Option<PathBuf> {
        lock(&self.storage).as_ref().map(|s| s.join("undo.json"))
    }

    fn tag_file(&self) -> Option<PathBuf> {
        lock(&self.storage).as_ref().map(|s| s.join("tags.json"))
    }

    /// Records what an action did, in memory and on disk.
    fn recorder(&self) -> impl FnOnce(Vec<Step>) + Send + 'static {
        let (journal, file) = (self.journal.clone(), self.undo_file());
        let (tags, tag_file) = (self.tags.clone(), self.tag_file());
        move |steps| {
            let moves = steps.iter().filter_map(|step| match step {
                Step::Moved { from, to } => Some((from.clone(), to.clone())),
                _ => None,
            });
            follow(&tags, tag_file.as_deref(), moves);
            let mut journal = lock(&journal);
            journal.record(steps);
            keep(file.as_deref(), &journal);
        }
    }

    fn transfer(&self, what: Transfer, p: TransferParams) -> Result<Value> {
        let roots = self.roots();
        let into = outside(roots.resolve(&p.into)?)?;
        let sources = entries(&roots, &p.sources)?;
        if let Some(packed) = packed(&sources)? {
            if what == Transfer::Move {
                return Err(read_only());
            }
            return self.extract(packed, into);
        }
        let verb = match what {
            Transfer::Copy => "Copying",
            Transfer::Move => "Moving",
        };
        let id = self.jobs.start(
            title(verb, &sources),
            move |control, steps| transfer(what, &sources, &into, control, steps),
            self.recorder(),
        );
        Ok(json!({ "job": id }))
    }

    /// Extracts in a job; refused here, before it starts, when a password is wanting.
    fn extract(&self, (from, wanted): (PathBuf, Vec<String>), into: PathBuf) -> Result<Value> {
        let listed = self.archives.entries(&from)?;
        let password = self.archives.password(&from);
        if password.is_none() && archive::needs_password(&listed, &wanted) {
            return Err(archive::password_needed(&from));
        }
        let archives = self.archives.clone();
        let id = self.jobs.start(
            title("Extracting", std::slice::from_ref(&from)),
            move |control, steps| {
                archive::extract(&from, password.as_deref(), &wanted, &into, control, steps)
                    .inspect_err(|e| {
                        // A wrong one is asked for again.
                        if e.code == "burrow-archive-open-password" {
                            archives.forget(&from);
                        }
                    })
            },
            self.recorder(),
        );
        Ok(json!({ "job": id }))
    }

    fn control(&self, id: u64) -> Result<Arc<burrow_core::ops::Control>> {
        self.jobs.control(id).ok_or_else(|| {
            Error::new(
                Kind::NotFound,
                "burrow-files-job-gone",
                "That job has already ended.",
            )
        })
    }

    fn step_back(&self, redo: bool) -> Result<Value> {
        let roots = self.roots();
        let allowed = |path: &Path| roots.uri_of(path).is_some();
        let mut journal = lock(&self.journal);
        let done = if redo {
            journal.redo(allowed)
        } else {
            journal.undo(allowed)
        };
        keep(self.undo_file().as_deref(), &journal);
        follow(&self.tags, self.tag_file().as_deref(), journal.take_moves());
        Ok(json!({ "done": done? }))
    }

    /// Each item with its tags and their colours.
    fn tagged_items(&self, roots: &Roots, mut items: Vec<list::Item>) -> Vec<list::Item> {
        let mut store = lock(&self.tags);
        let mut new = false;
        // Following a folder's links to check it is asked once per folder, not once per file.
        let mut folders: HashMap<String, Option<PathBuf>> = HashMap::new();
        for item in &mut items {
            let Some((above, _)) = item.uri.rsplit_once('/') else {
                continue;
            };
            let folder = folders
                .entry(format!("{above}/"))
                .or_insert_with_key(|uri| roots.resolve(uri).ok());
            let Some(path) = folder.as_ref().map(|folder| folder.join(&item.name)) else {
                continue;
            };
            let (changed, tags) = store.seen_tags(&path);
            new |= changed;
            item.tags = tags;
        }
        if new {
            save(&store, self.tag_file().as_deref());
        }
        items
    }

    fn change_tags(&self, change: impl FnOnce(&mut Store) -> Result<()>) -> Result<Value> {
        let mut store = lock(&self.tags);
        let done = change(&mut store);
        save(&store, self.tag_file().as_deref());
        done.map(|()| json!({ "tags": store.all() }))
    }

    /// Stands in for the system's own search for tagged files.
    pub fn set_tag_finder(&self, finder: fn(&Path) -> Vec<PathBuf>) {
        self.tag_search.set_finder(finder);
    }

    pub fn set_machine(&self, machine: Machine) {
        *lock(&self.machine) = Some(machine);
    }

    fn machine(&self) -> Machine {
        lock(&self.machine).clone().unwrap_or_else(Machine::real)
    }

    fn favourites_file(&self) -> Option<PathBuf> {
        lock(&self.storage)
            .as_ref()
            .map(|s| s.join("favourites.json"))
    }

    /// The sidebar's three sections. A place under an opened folder carries its address there.
    fn places(&self) -> Value {
        let machine = self.machine();
        let os = Os::current();
        let standard = machine::standard(&machine);
        let kept = self
            .favourites_file()
            .map(|file| Favourites::load(&file))
            .unwrap_or_default();
        let real = |path: &Path| fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let opened = Roots::new(
            self.roots()
                .all()
                .iter()
                .map(|r| burrow_core::location::Root::new(&r.uri, &r.name, real(&r.path)))
                .collect(),
        );
        let entries = |places: Vec<Place>| -> Vec<Value> {
            places
                .into_iter()
                .map(|place| {
                    let mut entry = json!({ "name": place.name, "file": file_uri(&place.path) });
                    if let Some(uri) = opened.uri_of(&real(&place.path)) {
                        entry["uri"] = uri.into();
                    }
                    if machine.home.as_deref() == Some(place.path.as_path()) {
                        entry["home"] = true.into();
                    }
                    entry
                })
                .collect()
        };
        let cloud = machine.home.as_deref().map_or_else(Vec::new, |home| {
            places::cloud(os, home, machine.one_drive.as_deref())
        });
        let mut disks = entries(machine.disks.clone());
        for (entry, place) in disks.iter_mut().zip(&machine.disks) {
            if crate::disks::ejectable(&place.path) {
                entry["eject"] = true.into();
            }
        }
        json!({
            "favourites": entries(kept.list(&standard)),
            "cloud": entries(cloud),
            "disks": disks,
        })
    }

    fn change_favourites(&self, change: impl FnOnce(&mut Favourites, &[Place])) -> Result<Value> {
        if let Some(file) = self.favourites_file() {
            let mut kept = Favourites::load(&file);
            change(&mut kept, &machine::standard(&self.machine()));
            kept.save(&file)
                .map_err(|e| Error::io("burrow-places-save-failed", &file, &e))?;
        }
        Ok(self.places())
    }

    /// The favourite a view named by its `file://` address.
    fn favourite(&self, file: &str) -> Option<PathBuf> {
        let kept = self.favourites_file().map(|f| Favourites::load(&f))?;
        kept.list(&machine::standard(&self.machine()))
            .into_iter()
            .map(|place| place.path)
            .find(|path| file_uri(path) == file)
    }

    /// The opened folders, the disks among them left out: walking a whole disk is asked for by
    /// searching it.
    fn everyday(&self, roots: &Roots) -> Vec<PathBuf> {
        let disks = self.machine().disks;
        roots
            .all()
            .iter()
            .map(|r| r.path.clone())
            .filter(|path| !disks.iter().any(|d| d.path == *path))
            .collect()
    }

    fn search(&self, p: SearchParams) -> Result<Value> {
        let roots = self.roots();
        let place = p
            .under
            .as_deref()
            .map(|uri| roots.resolve(uri))
            .transpose()?
            .and_then(|folder| {
                roots
                    .all()
                    .iter()
                    .map(|r| r.path.clone())
                    .filter(|root| folder.starts_with(root))
                    .max_by_key(|root| root.components().count())
            });
        let everyday = self.everyday(&roots);
        let walk = match &place {
            Some(place) if !everyday.contains(place) => vec![place.clone()],
            _ => everyday,
        };
        self.find.refresh(walk);
        // Asked before reading: a walk that ends in between must not pass for "all found".
        let indexing = self.find.busy();
        let (paths, capped) = self
            .find
            .search(&roots, &p.query, p.hidden, place.as_deref());
        let items: Vec<list::Item> = paths
            .iter()
            .filter_map(|path| list::item(&roots, path))
            .collect();
        Ok(json!({
            "items": self.tagged_items(&roots, items),
            "indexing": indexing,
            "capped": capped,
        }))
    }

    /// What a typed path means. A place inside what is open is looked at; one outside is only
    /// named, so that opening it goes through Croft's permission.
    fn locate(&self, text: &str) -> Result<Value> {
        let variable = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
        let home = std::env::var_os(variable).map(PathBuf::from);
        let path = goto::typed_path(text, home.as_deref()).ok_or_else(|| {
            Error::new(
                Kind::Invalid,
                "burrow-locate-notPath",
                "That is not a full path.",
            )
        })?;
        let roots = self.roots();
        // A link into what is open (macOS's /tmp) is what it leads to.
        let inside = roots
            .uri_of(&path)
            .or_else(|| roots.uri_of(&path.canonicalize().ok()?))
            .filter(|uri| roots.resolve(uri).is_ok());
        if inside.is_some() && !path.exists() {
            return Err(Error::new(
                Kind::NotFound,
                "burrow-locate-missing",
                "There is no file or folder there.",
            ));
        }
        Ok(json!({
            "file": file_uri(&path),
            "parent": path.parent().map(file_uri),
            "folder": inside.is_some() && path.is_dir(),
            "uri": inside,
        }))
    }

    fn tagged(&self, p: TaggedParams) -> Result<Value> {
        let roots = self.roots();
        let paths = lock(&self.tags).tagged(&p.name);
        let items: Vec<list::Item> = paths
            .iter()
            .filter(|path| roots.uri_of(path).is_some())
            .filter_map(|path| list::item(&roots, path))
            .collect();
        Ok(json!({ "items": self.tagged_items(&roots, items) }))
    }

    fn marked(&self, roots: &Roots, path: &Path) -> bool {
        let Some(item) = list::item(roots, path) else {
            return false;
        };
        let items = self.tagged_items(roots, vec![item]);
        let store = lock(&self.tags);
        items[0].tags.iter().any(|t| store.opens(t) == Opens::Media)
    }

    /// The pictures and videos of one folder and of the folders in it.
    fn media(&self, p: MediaParams) -> Result<Value> {
        let roots = self.roots();
        let path = roots.resolve(&p.uri)?;
        let (items, capped) = list::media(&roots, &path, p.hidden, MEDIA_MAX)?;
        Ok(json!({ "items": self.tagged_items(&roots, items), "capped": capped }))
    }

    pub fn handle(&self, method: &str, args: Value) -> Result<Value> {
        match method {
            "burrow.roots" => {
                let roots: Vec<Value> = self
                    .roots()
                    .all()
                    .iter()
                    .map(|r| json!({ "uri": r.uri, "name": r.name, "file": file_uri(&r.path) }))
                    .collect();
                Ok(json!({ "roots": roots }))
            }
            "burrow.places" => Ok(self.places()),
            "burrow.places.pin" => {
                let p: PinParams = params(args)?;
                let folder = self.roots().resolve(&p.uri)?;
                if !folder.is_dir() {
                    return Err(Error::new(
                        Kind::Invalid,
                        "burrow-places-pin-notFolder",
                        "Only a folder can be pinned.",
                    ));
                }
                self.change_favourites(|kept, standard| kept.pin(standard, &folder))
            }
            "burrow.places.unpin" => {
                let p: PlaceParams = params(args)?;
                let found = self.favourite(&p.file);
                self.change_favourites(|kept, standard| {
                    if let Some(path) = &found {
                        kept.unpin(standard, path);
                    }
                })
            }
            "burrow.places.move" => {
                let p: PlaceParams = params(args)?;
                let found = self.favourite(&p.file);
                self.change_favourites(|kept, standard| {
                    if let Some(path) = &found {
                        kept.shift(standard, path, p.to);
                    }
                })
            }
            "burrow.image" => {
                let p: ImageParams = params(args)?;
                let path = self.roots().resolve(&p.uri)?;
                crate::disks::image(&path, p.open)
            }
            "burrow.eject" => {
                let p: EjectParams = params(args)?;
                let disks = self.machine().disks;
                let disk = disks
                    .iter()
                    .find(|disk| file_uri(&disk.path) == p.file)
                    .filter(|disk| crate::disks::ejectable(&disk.path))
                    .ok_or_else(|| {
                        Error::new(
                            Kind::Invalid,
                            "burrow-disk-eject-unknown",
                            "That isn't a disk that can be ejected.",
                        )
                    })?;
                crate::disks::eject(&disk.path)?;
                Ok(self.places())
            }
            "burrow.home" => {
                let p: HomeParams = params(args)?;
                let folder = start_folder(p.path.as_deref());
                Ok(json!({ "uri": folder.map(|path| file_uri(&path)) }))
            }
            "burrow.locate" => self.locate(&params::<LocateParams>(args)?.text),
            "burrow.list" => {
                let p: ListParams = params(args)?;
                let roots = self.roots();
                let path = roots.resolve(&p.uri)?;
                if let Some((from, inner)) = archive::split(&path) {
                    let items = self.archives.list(&from, &inner, &p.uri, p.hidden)?;
                    return Ok(json!({ "items": items }));
                }
                let items = list::folder(&roots, &path, p.hidden)?;
                let mut listed = json!({ "items": self.tagged_items(&roots, items) });
                if self.marked(&roots, &path) {
                    listed["media"] = true.into();
                }
                Ok(listed)
            }
            "burrow.media" => {
                let p: MediaParams = params(args)?;
                self.media(p)
            }
            "burrow.paths" => {
                let p: PathsParams = params(args)?;
                let roots = self.roots();
                let paths = p
                    .uris
                    .iter()
                    .map(|uri| Ok(roots.resolve(uri)?.to_string_lossy().into_owned()))
                    .collect::<Result<Vec<_>>>()?;
                Ok(json!({ "paths": paths }))
            }
            "burrow.count" => {
                let p: UriParams = params(args)?;
                let path = self.roots().resolve(&p.uri)?;
                Ok(json!({ "files": list::count_files(&path), "path": path.to_string_lossy() }))
            }
            "burrow.info" => {
                let p: UriParams = params(args)?;
                let roots = self.roots();
                let path = roots.resolve(&p.uri)?;
                let meta = fs::metadata(&path)
                    .map_err(|e| Error::io("burrow-browse-info-failed", &path, &e))?;
                let created = meta
                    .created()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64);
                Ok(json!({
                    "item": list::item(&roots, &path),
                    "created": created,
                    "readonly": meta.permissions().readonly(),
                }))
            }
            "burrow.read" => self.read(params(args)?),
            "burrow.session.get" => {
                let session = self
                    .session_file()
                    .and_then(|f| fs::read(f).ok())
                    .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
                Ok(json!({ "session": session }))
            }
            "burrow.session.set" => {
                let p: SessionParams = params(args)?;
                let text = p.session.to_string();
                if text.len() > SESSION_MAX {
                    return Err(Error::new(
                        Kind::Invalid,
                        "burrow-session-save-tooBig",
                        "The session is too big to keep.",
                    ));
                }
                if let Some(file) = self.session_file() {
                    let dir = file.parent().map(PathBuf::from).unwrap_or_default();
                    fs::create_dir_all(&dir)
                        .and_then(|()| fs::write(&file, text))
                        .map_err(|e| Error::io("burrow-session-save-failed", &file, &e))?;
                }
                Ok(json!({}))
            }
            "burrow.copy" => self.transfer(Transfer::Copy, params(args)?),
            "burrow.move" => self.transfer(Transfer::Move, params(args)?),
            "burrow.compress" => {
                let p: TrashParams = params(args)?;
                let sources = changeable(&self.roots(), &p.uris)?;
                if sources.windows(2).any(|w| w[0].parent() != w[1].parent()) {
                    return Err(Error::new(
                        Kind::Invalid,
                        "burrow-files-compress-apart",
                        "Only items of one folder go into one ZIP.",
                    ));
                }
                let id = self.jobs.start(
                    title("Compressing", &sources),
                    move |control, steps| compress(&sources, control, steps),
                    self.recorder(),
                );
                Ok(json!({ "job": id }))
            }
            "burrow.trash" => {
                let p: TrashParams = params(args)?;
                let sources = changeable(&self.roots(), &p.uris)?;
                let id = self.jobs.start(
                    title("Trashing", &sources),
                    move |control, steps| discard_to_trash(&sources, control, steps),
                    self.recorder(),
                );
                Ok(json!({ "job": id }))
            }
            "burrow.rename" => {
                let p: NameParams = params(args)?;
                let roots = self.roots();
                let from = outside_entry(roots.resolve_entry(&p.uri)?)?;
                let to = from.with_file_name(entry_name(&p.name)?);
                if to != from {
                    rename_new(&from, &to)?;
                    self.recorder()(vec![Step::Moved {
                        from,
                        to: to.clone(),
                    }]);
                }
                Ok(json!({ "uri": roots.uri_of(&to) }))
            }
            "burrow.newFolder" => {
                let p: NameParams = params(args)?;
                let roots = self.roots();
                let made = outside(roots.resolve(&p.uri)?)?.join(entry_name(&p.name)?);
                fs::create_dir(&made)
                    .map_err(|e| Error::io("burrow-files-newFolder-failed", &made, &e))?;
                self.recorder()(vec![Step::created(made.clone())]);
                Ok(json!({ "uri": roots.uri_of(&made) }))
            }
            "burrow.jobs" => {
                let mut report = self.jobs.report();
                let journal = lock(&self.journal);
                let (undo, redo) = journal.can();
                report["canUndo"] = undo.into();
                report["canRedo"] = redo.into();
                let (undo, redo) = journal.names();
                report["undoName"] = undo.into();
                report["redoName"] = redo.into();
                Ok(report)
            }
            "burrow.job.pause" => {
                let p: PauseParams = params(args)?;
                self.control(p.id)?.pause(p.paused);
                Ok(json!({}))
            }
            "burrow.job.cancel" => {
                let p: IdParams = params(args)?;
                self.control(p.id)?.cancel();
                Ok(json!({}))
            }
            "burrow.job.answer" => {
                let p: AnswerParams = params(args)?;
                self.control(p.id)?.answer(p.answer, p.all);
                Ok(json!({}))
            }
            "burrow.search" => self.search(params(args)?),
            "burrow.tags" => {
                // Finder's own tags on files not yet listed are asked of the system.
                let folders = self.everyday(&self.roots());
                self.tag_search
                    .refresh(folders, &self.tags, self.tag_file());
                let indexing = self.tag_search.busy();
                let tags = lock(&self.tags).all();
                Ok(json!({ "tags": tags, "indexing": indexing }))
            }
            "burrow.tagged" => self.tagged(params(args)?),
            "burrow.tag.create" => {
                let p: CreateTag = params(args)?;
                self.change_tags(|store| {
                    store.create(&p.name, p.color)?;
                    store.set_opens(&p.name, p.opens);
                    Ok(())
                })
            }
            "burrow.tag.set" => {
                let p: SetTags = params(args)?;
                let paths = changeable(&self.roots(), &p.uris)?;
                self.change_tags(|store| store.change(&paths, &p.add, &p.remove))
            }
            "burrow.tag.edit" => {
                let p: EditTag = params(args)?;
                self.change_tags(|store| {
                    let color = p.color.unwrap_or_else(|| store.color(&p.name));
                    let new = p.new_name.as_deref().unwrap_or(&p.name);
                    store.retag(&p.name, (!p.delete).then_some((new, color)))?;
                    if let (false, Some(opens)) = (p.delete, p.opens) {
                        store.set_opens(new, opens);
                    }
                    Ok(())
                })
            }
            "burrow.extract" => {
                let p: ExtractParams = params(args)?;
                let roots = self.roots();
                let path = roots.resolve(&p.uri)?;
                let (from, inner) = archive::split(&path).ok_or_else(|| {
                    Error::new(
                        Kind::Invalid,
                        "burrow-archive-extract-notArchive",
                        "That is not an archive.",
                    )
                })?;
                let wanted = match packed(&entries(&roots, &p.uris)?)? {
                    Some((of, wanted)) if of == from => wanted,
                    Some(_) => return Err(mixed()),
                    None if !p.uris.is_empty() => return Err(mixed()),
                    None if inner.is_empty() => Vec::new(),
                    None => vec![inner],
                };
                let into = match &p.into {
                    Some(into) => roots.resolve(into)?,
                    // Beside the archive.
                    None => from.parent().map(Path::to_owned).unwrap_or_default(),
                };
                if roots.uri_of(&into).is_none() {
                    return Err(Error::new(
                        Kind::Denied,
                        "burrow-location-open-denied",
                        "That is outside the folders Burrow may use.",
                    ));
                }
                self.extract((from, wanted), outside(into)?)
            }
            "burrow.unlock" => {
                let p: UnlockParams = params(args)?;
                let path = self.roots().resolve(&p.uri)?;
                if let Some((from, _)) = archive::split(&path) {
                    self.archives.unlock(&from, p.password);
                }
                Ok(json!({}))
            }
            "burrow.undo" => self.step_back(false),
            "burrow.redo" => self.step_back(true),
            other => Err(Error::new(
                Kind::Invalid,
                "burrow-rpc-call-unknown",
                format!("Burrow doesn't serve {other}."),
            )),
        }
    }

    fn read(&self, p: ReadParams) -> Result<Value> {
        let path = self.roots().resolve(&p.uri)?;
        let fail = |e: std::io::Error| Error::io("burrow-preview-read-failed", &path, &e);
        // A pipe or a device would block or never end.
        let meta = fs::metadata(&path).map_err(fail)?;
        if !meta.is_file() {
            return Err(Error::new(
                Kind::Invalid,
                "burrow-preview-read-notFile",
                "Only a file has contents to show.",
            ));
        }
        let mut file = fs::File::open(&path).map_err(fail)?;
        file.seek(SeekFrom::Start(p.offset)).map_err(fail)?;
        let mut bytes = Vec::new();
        file.take(p.length.unwrap_or(READ_MAX).min(READ_MAX))
            .read_to_end(&mut bytes)
            .map_err(fail)?;
        Ok(json!({
            "data": base64::engine::general_purpose::STANDARD.encode(bytes),
            "size": meta.len(),
        }))
    }
}

/// Tags stay with what Burrow moved or renamed (FR-15).
fn follow(
    tags: &Mutex<Store>,
    file: Option<&Path>,
    moves: impl IntoIterator<Item = (PathBuf, PathBuf)>,
) {
    let mut store = lock(tags);
    let mut changed = false;
    for (from, to) in moves {
        changed |= store.moved(&from, &to);
    }
    if changed {
        save(&store, file);
    }
}

pub(crate) fn save(store: &Store, file: Option<&Path>) {
    if let Some(file) = file
        && let Err(e) = store.save(file)
    {
        eprintln!("burrow: {e}");
    }
}

/// The entries behind the addresses, as themselves: a link is moved or trashed, not its target.
fn entries(roots: &Roots, uris: &[String]) -> Result<Vec<PathBuf>> {
    uris.iter().map(|uri| roots.resolve_entry(uri)).collect()
}

fn read_only() -> Error {
    Error::new(
        Kind::Denied,
        "burrow-archive-change-readOnly",
        "What is inside an archive can't be changed. Extract it first.",
    )
}

fn mixed() -> Error {
    Error::new(
        Kind::Invalid,
        "burrow-archive-extract-mixed",
        "Pick things from one archive at a time.",
    )
}

/// A folder that things may be put in: not one inside an archive.
fn outside(folder: PathBuf) -> Result<PathBuf> {
    match archive::split(&folder) {
        Some(_) => Err(read_only()),
        None => Ok(folder),
    }
}

/// An entry that may be changed. An archive itself may; what is inside it may not.
fn outside_entry(path: PathBuf) -> Result<PathBuf> {
    match archive::split(&path) {
        Some((_, inner)) if !inner.is_empty() => Err(read_only()),
        _ => Ok(path),
    }
}

fn changeable(roots: &Roots, uris: &[String]) -> Result<Vec<PathBuf>> {
    entries(roots, uris)?
        .into_iter()
        .map(outside_entry)
        .collect()
}

/// The archive and the entries in it that `sources` are, when they are all inside one; `None`
/// when none is inside an archive.
fn packed(sources: &[PathBuf]) -> Result<Option<(PathBuf, Vec<String>)>> {
    let mut found: Option<(PathBuf, Vec<String>)> = None;
    let mut plain = false;
    for source in sources {
        match archive::split(source).filter(|(_, inner)| !inner.is_empty()) {
            None => plain = true,
            Some((from, inner)) => match &mut found {
                None => found = Some((from, vec![inner])),
                Some((of, wanted)) if *of == from => wanted.push(inner),
                Some(_) => return Err(mixed()),
            },
        }
    }
    if plain && found.is_some() {
        return Err(mixed());
    }
    Ok(found)
}

fn title(verb: &str, sources: &[PathBuf]) -> String {
    match sources {
        [one] => format!(
            "{verb} {}",
            one.file_name().unwrap_or_default().to_string_lossy()
        ),
        many => format!("{verb} {} items", many.len()),
    }
}

/// Saved through a temporary file, so a crash never leaves half a journal.
fn keep(file: Option<&Path>, journal: &Journal) {
    let Some(file) = file else { return };
    let part = file.with_extension("part");
    let saved = serde_json::to_vec(journal)
        .map_err(std::io::Error::other)
        .and_then(|bytes| {
            fs::create_dir_all(file.parent().unwrap_or(Path::new(".")))?;
            fs::write(&part, bytes)?;
            fs::rename(&part, file)
        });
    if let Err(e) = saved {
        eprintln!("burrow: couldn't save {}: {e}", file.display());
    }
}

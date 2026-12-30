// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! The sidecar against a host with Croft's rule in a general field: `fs.*` answers only for the
//! folder opened last.

#![allow(clippy::unwrap_used)]

use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

use serde_json::{Value, json};

struct Sidecar<'a> {
    child: Child,
    to: ChildStdin,
    from: BufReader<ChildStdout>,
    /// The opened folders as `(project id, path)`; the last is the one `fs.*` answers for.
    opened: Vec<(&'static str, &'a Path)>,
    storage: &'a Path,
    next: u64,
}

impl<'a> Sidecar<'a> {
    fn start(storage: &'a Path, opened: Vec<(&'static str, &'a Path)>) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_burrow-sidecar"))
            .env_remove("BURROW_DEV_ROOT")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let to = child.stdin.take().unwrap();
        let from = BufReader::new(child.stdout.take().unwrap());
        let mut sidecar = Self {
            child,
            to,
            from,
            opened,
            storage,
            next: 0,
        };
        sidecar.request(
            "initialize",
            json!({
                "apiVersion": "0.10.0",
                "sprout": { "id": "srctool.burrow", "version": "0.1.0" },
                "field": { "id": "test" },
                "device": { "id": "local" },
                "locale": "en",
                "theme": {},
            }),
        );
        sidecar.send(&json!({ "method": "initialized", "params": {} }));
        sidecar
    }

    fn send(&mut self, message: &Value) {
        let mut message = message.clone();
        message["jsonrpc"] = "2.0".into();
        let body = message.to_string();
        write!(self.to, "Content-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        self.to.flush().unwrap();
    }

    fn receive(&mut self) -> Value {
        let mut length = 0;
        loop {
            let mut line = String::new();
            assert_ne!(self.from.read_line(&mut line).unwrap(), 0, "sidecar ended");
            if line == "\r\n" {
                break;
            }
            if let Some(value) = line.strip_prefix("Content-Length: ") {
                length = value.trim().parse().unwrap();
            }
        }
        let mut body = vec![0; length];
        self.from.read_exact(&mut body).unwrap();
        serde_json::from_slice(&body).unwrap()
    }

    fn croft(&self, method: &str, params: &Value) -> Result<Value, Value> {
        match method {
            "storage.path" => Ok(json!({ "path": self.storage })),
            "projects.list" => Ok(json!({ "projects": self.opened.iter()
                .map(|(id, _)| json!({ "id": id, "name": id }))
                .collect::<Vec<_>>() })),
            "projects.roots" => {
                let id = params["projectId"].as_str().unwrap();
                Ok(json!({ "roots": [format!("croft://local/{id}/")] }))
            }
            "fs.localPath" => {
                let (id, path) = self.opened.last().unwrap();
                if params["uri"] == format!("croft://local/{id}/") {
                    Ok(json!({ "path": path }))
                } else {
                    Err(
                        json!({ "code": -32000, "message": "That address is outside this project." }),
                    )
                }
            }
            _ => Ok(json!({})),
        }
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        self.next += 1;
        let id = self.next;
        self.send(&json!({ "id": id, "method": method, "params": params }));
        loop {
            let message = self.receive();
            if let Some(asked) = message["method"].as_str() {
                if let Some(id) = message.get("id") {
                    let reply = match self.croft(asked, &message["params"]) {
                        Ok(result) => json!({ "id": id, "result": result }),
                        Err(error) => json!({ "id": id, "error": error }),
                    };
                    self.send(&reply);
                }
            } else if message["id"] == id {
                return message;
            }
        }
    }

    fn roots(&mut self) -> Vec<String> {
        let answer = self.request("burrow.roots", json!({}));
        answer["result"]["roots"]
            .as_array()
            .unwrap_or_else(|| panic!("{answer}"))
            .iter()
            .map(|r| r["uri"].as_str().unwrap().to_owned())
            .collect()
    }
}

impl Drop for Sidecar<'_> {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

const HOME: &str = "croft://local/home/";
const STICK: &str = "croft://local/stick/";

#[test]
fn fr32_a_second_disk_opens_beside_the_first_also_after_the_sidecar_restarts() {
    let dir = tempfile::tempdir().unwrap();
    let [home, stick, storage] = ["home", "stick", "storage"].map(|n| dir.path().join(n));
    for folder in [&home, &stick, &storage] {
        std::fs::create_dir(folder).unwrap();
    }

    let mut sidecar = Sidecar::start(&storage, vec![("home", &home)]);
    assert_eq!(sidecar.roots(), [HOME]);
    sidecar.opened.push(("stick", &stick));
    assert_eq!(sidecar.roots(), [HOME, STICK]);
    drop(sidecar);

    // Home is no longer the folder Croft answers for, and this process never asked about it.
    let mut again = Sidecar::start(&storage, vec![("home", &home), ("stick", &stick)]);
    assert_eq!(again.roots(), [HOME, STICK]);
    let listed = again.request("burrow.list", json!({ "uri": HOME }));
    assert!(listed["result"]["items"].is_array(), "{listed}");
}

#[test]
fn fr32_a_folder_croft_will_not_place_does_not_take_the_others_with_it() {
    let dir = tempfile::tempdir().unwrap();
    let [home, stick, storage] = ["home", "stick", "storage"].map(|n| dir.path().join(n));
    for folder in [&home, &stick, &storage] {
        std::fs::create_dir(folder).unwrap();
    }
    let mut sidecar = Sidecar::start(&storage, vec![("home", &home), ("stick", &stick)]);
    assert_eq!(sidecar.roots(), [STICK]);
}

// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Runs Burrow's sidecar on stdin and stdout and exits with the plugin API's exit code.

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let dev = std::env::var_os("BURROW_DEV_ROOT").map(Into::into);
    match burrow_sidecar::sprout(dev).run_stdio().await {
        Ok(exit) => std::process::exit(exit.code()),
        Err(error) => {
            eprintln!("burrow-sidecar: {error}");
            std::process::exit(2);
        }
    }
}

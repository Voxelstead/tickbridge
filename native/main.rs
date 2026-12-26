//! Tickbridge local Java Edition client. All authority comes from the operator.
mod action;
mod aim;
mod catalog;
mod client;
mod collision;
mod config;
mod expect;
mod inventory;
mod item;
mod jobs;
mod lab;
mod ledger;
mod light;
mod model;
mod motion;
mod navigation;
mod nbt;
mod observer;
mod orders;
mod play;
mod ray;
mod recipes;
mod region;
mod registry;
mod render;
mod scenario;
mod scene;
mod schematic;
mod server;
mod signals;
mod state;
mod studio;
mod support;
mod wire;
mod world;

use rmcp::{
    ServiceExt,
    transport::{async_rw::AsyncRwTransport, io::stdio_pipes},
};
use std::{env, process::ExitCode};

const HELP: &str = "Tickbridge native
  tickbridge --attach FILE     Local offline server, client evidence only
  tickbridge --target FILE     Local offline server with explicit Observer access
  tickbridge --lab FILE        Prepared Paper run with local lifecycle controls
  tickbridge --check FILE      Validate and describe settings without connecting
  Append --focus design for detached authoring or --focus play for game tests
  Append --structured-only for clients reading structuredContent directly
  Append --swatches FILE for a local numeric block colour profile
  tickbridge --versions        List built-in Java versions and wire IDs
  tickbridge --version
See docs/native.md for grants, supported versions and driver selection.";

#[tokio::main(worker_threads = 2)]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("tickbridge: {e}");
            ExitCode::FAILURE
        }
    }
}
async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    if args == ["--versions"] {
        for &(version, protocol, _, _) in registry::RELEASES {
            println!("{version} {protocol}")
        }
        return Ok(());
    }
    if args == ["--version"] {
        println!("tickbridge {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    if args == ["--help"] || args == ["-h"] {
        println!("{HELP}");
        return Ok(());
    }
    let [mode, path, options @ ..] = args.as_slice() else {
        return Err(HELP.into());
    };
    let mut focus = config::Focus::All;
    let mut swatches = None;
    let mut structured_only = false;
    let mut options = options.iter();
    while let Some(flag) = options.next() {
        match flag.as_str() {
            "--swatches" if swatches.is_none() => {
                swatches = Some(options.next().ok_or(HELP)?.as_str())
            }
            "--structured-only" if !structured_only => structured_only = true,
            "--focus" if focus == config::Focus::All => {
                focus = match options.next().map(String::as_str) {
                    Some("design") => config::Focus::Design,
                    Some("play") => config::Focus::Play,
                    _ => return Err(HELP.into()),
                }
            }
            _ => return Err(HELP.into()),
        }
    }
    let mut cfg = config::Config::read(mode, path)?;
    cfg.set_focus(focus);
    cfg.structured_only = structured_only;
    let server = server::Server::new(cfg, swatches)?;
    if mode == "--check" {
        println!("{}", server.status());
        return Ok(());
    }
    let (read, write) = stdio_pipes();
    let transport = AsyncRwTransport::new_server(read, write).with_max_line_length(256 * 1024);
    let lab = server.lab.clone();
    let running = server.serve(transport).await?;
    let result = running.waiting().await;
    if let Some(lab) = lab {
        lab.shutdown().await;
    }
    result?;
    Ok(())
}

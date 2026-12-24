//! Tickbridge local Java Edition client. All authority comes from the operator.
mod action;
mod catalog;
mod client;
mod config;
mod expect;
mod inventory;
mod item;
mod jobs;
mod lab;
mod ledger;
mod model;
mod navigation;
mod nbt;
mod observer;
mod orders;
mod play;
mod recipes;
mod region;
mod registry;
mod render;
mod scenario;
mod schematic;
mod server;
mod signals;
mod state;
mod studio;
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
    let [mode, path] = args.as_slice() else {
        return Err(HELP.into());
    };
    let cfg = config::Config::read(mode, path)?;
    let server = server::Server::new(cfg)?;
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

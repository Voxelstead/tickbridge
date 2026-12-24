---
name: mcp-architecture
description: Design Tickbridge Rust component boundaries, state ownership, fault isolation and driver parity without weakening evidence.
---

# Choose a boundary by ownership

Trace one observable task in `docs/native.md` through `native/server.rs`. Identify its grants, mutable owner, cancellation point and source of truth. Use `docs/redesign.md` when reconsidering a boundary. The standalone Rust and JavaScript servers are separate entry points.

| Decision | Inspect under `native/` | Preserve |
|---|---|---|
| Protocol | `wire.rs`, `client.rs`, `play.rs`, `registry.rs` | Ordered writes, persistent reads, bounded framing, generated IDs and explicit version exceptions |
| State | `state.rs`, `world.rs`, `region.rs` | One perspective per player. Share immutable tables. Invalidate world references on respawn and clear connection data on reconfiguration |
| Scheduling | `jobs.rs`, `scenario.rs`, `navigation.rs` | No long I/O under state locks. Bound admission through actual job exit. Drain siblings and report partial results |
| Authority | `config.rs`, `lab.rs`, `observer.rs`, `studio.rs` | Operator-controlled mode, hash pins, process ownership and independent observations |
| Retry | `ledger.rs`, `orders.rs` | Separate bounded in-process retries from durable shop reconciliation |

Keep ordinary transforms synchronous. Add a task, trait, crate or process only for a demonstrated isolation, substitution or scheduling need. Identify what survives shutdown or a failed write.

Use `cargo test --locked` and `node verify.mjs --native` on the release build. Pick an authorized live replay from `docs/native-verification.md` for changed behavior. Compare equivalent outcomes against the JS reference where relevant. Check unknown cells, stale evidence, disconnects, partial effects and lost replies.

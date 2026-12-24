# Dependency decisions

Reviewed on 2026-12-23. [Locked inventory](evidence/dependencies.tsv) records version, source, declared license, role, direct consumers and flags. The four locks have 94 external crates and 183, 91 and 114 npm entries respectively. The 298 distinct review rows include platform alternatives, build dependencies and duplicates across scopes. The graph is larger than any one deployed product. License strings are package metadata. No license is being assigned to this repository.

## Native binary

| Direct dependency | Decision, cost and boundary |
| --- | --- |
| [rmcp](https://github.com/modelcontextprotocol/rust-sdk) | Keep the official SDK for request dispatch, negotiation and cancellation. Disable default features. Enable server and stdio only. Its JSON types and compatibility text add response bytes. Test both protocol generations and measure the full SDK reply. |
| [Tokio](https://github.com/tokio-rs/tokio), tokio-util | Two workers for network I/O, timers, stdio and process supervision. Per-player bounded queues and cancellation tokens. Limit simultaneous image jobs and offload them from socket tasks. No web server or separate bridge. |
| futures-util | Poll concurrent scenario lanes with `FuturesUnordered` under one owner. Enable `alloc` only on the direct edge. The SDK already resolves this package. Dropping the group releases pending lane futures. |
| [Serde](https://serde.rs/), serde_json | Derive strict input types, reject unknown fields, share generated registry data. Use JSON values at the tool and plugin boundaries. Minecraft frames, columns and state IDs remain binary. Keep proc macros in the build. |
| flate2 | Reuse the inflater, cap frame length and expanded size, verify full consumption. Retain the Rust backend for portable builds. The same crate handles gzip schematic data. |
| png, base64 | Emit RGB PNG on demand, then encode for stdio images. Account for the larger base64 result. No runtime GPU, Java client or texture extraction in a preview. |
| uuid | OS randomness for session identities and nonces. Store entity identities inline and serialize only the selected page. |
| [RustCrypto](https://github.com/RustCrypto) sha2, hmac | Use established primitives for pinned file checks, durable order names and signed Studio requests. Studio keys belong to a private prepared run. No custom cryptography. |

Transitive roles in the table identify where to look for cost. The `async` group covers sockets, scheduling and buffers. `codec` covers compressed bytes and checksums. `identity` covers digest, entropy and related arithmetic. `json` and `sdk` include schema and compatibility code. `derive` and the build flags identify code generators. `platform` includes Windows, Unix, WASI and WebAssembly alternatives. Inspect the active graph with `cargo tree --locked -e features`. Avoid estimates of linked code based on package counts.

Reviewed the 19 build-script and 11 proc-macro packages, including one in both sets. The rmcp script has a conditional Git hooks setup for a source checkout. The registry source here did not meet those conditions and the project has no added hook. Crate checksums and the offline lock limit fetches. Builds still run trusted code with the builder's permissions. The [cargo-deny](https://github.com/EmbarkStudios/cargo-deny) check passed for sources, advisories, licenses and bans. It warns about miniz_oxide 0.8/0.9 via png/flate2 and windows-link 0.2/0.101 via windows-sys/Tokio. Keep the compatible resolutions selected upstream. No forced ABI or codec substitution.

## Optional JavaScript graphs

- **Game and login**. Preserve Mineflayer, pathfinder, Prismarine data, chunk, motion, NBT, protocol and vec3 for older wires, online accounts and specialty workflows. The 261 module tree is isolated from five pinned Git archives in the root. Both use the same compatible uuid override for the Microsoft and Yggdrasil dependencies. Never put account state in the project or a report. vec3 0.1.10 and 0.2.0 declare only `BSD`. Check the upstream license text before redistribution.
- **Schema, HTTP, types and utilities**. The official JS SDK also resolves web, authentication and schema packages on a stdio install. Restrict those costs to the JS process. Use Zod 4 JSON Schema export directly. The SDK still has a transitive zod-to-json-schema edge. Keep npm overrides under test. The root and asset SDK are 1.32.3. Updates include Zod 4.6.7 and uuid 11.1.1.
- **Assets**. [Blockbench MCP](https://github.com/jasonjgardner/blockbench-mcp-plugin) declares GPL-3.0-only. Its source pin runs separately on Bun. Use the matching optional platform executable with install scripts disabled. Keep pngjs and fflate 0.8.4 here for pack verification and archive handling. No Bun code, client assets, server jars or plugin binaries are linked into Rust.

After updates, `npm audit` reported zero known findings for each lock. This does not assess arbitrary Git commits or prove safety. Review upstream diffs, install hooks and lock integrity before refreshing. `npm ci --ignore-scripts` keeps the transitive Bun installer disabled. The original 2.0 benchmark deliberately uses the earlier locks in its private directory.

## Recheck

Run `cargo fetch --locked`, `node tools/dependencies.mjs --check` and `cargo deny --locked check`. Run `npm audit` at the root and with `--prefix drivers/261` and `--prefix drivers/blockbench`. After intentional dependency changes review `node tools/dependencies.mjs --write` and its diff. The inventory rejects unresolved required edges, unpinned archives and unexpected registries.

For a local binary package, `node tools/dependencies.mjs --notices x86_64-pc-windows-gnu` collects the target's notices into `runtime/notices/<target>/CARGO-NOTICES.txt`. Substitute `x86_64-unknown-linux-musl` or `aarch64-unknown-linux-musl` for the Linux builds. Each graph here includes 79 external packages including build dependencies. Repeated generation produced identical files for each target. Keep the toolchain's `share/doc/rust/COPYRIGHT-library.html` from `rustc --print sysroot` alongside them. Check the [data sources](../THIRD_PARTY.md) and any other bundled files separately before distributing a build.

`node tools/dependencies.mjs --measure` loads each JS driver in five fresh processes. Medians on this Windows x64 host with Node 24.24.0 were 519 ms wall, 578 ms process CPU, +35.5 MB working set and +20.2 MB heap for 261. For 263 they were 525 ms, 608 ms, +36.3 MB and +21.3 MB. This isolates driver loading after the configuration module, excluding a player connection. Shared runtime, garbage collection and JIT make individual transitives' costs non-additive. The [paired workload](../test/crossover.mjs) measures actual process costs separately.

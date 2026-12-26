# Native verification

See [native performance](native-performance.md) for the paired comparison and [the operating guide](native.md) for settings, permissions and examples. The [original compatibility record](compatibility.md) and [2.0 performance report](performance.md) refer to the unmodified baseline.

## Current checks

On Windows x64, all 143 Rust tests passed with 1.88.0 and 1.100.1. The debug and release builds passed the wire checks for 2025-11-25 and 2026-07-28 including the published schemas. All 55 JavaScript unit tests passed on Node 24.24.0. The pack file checks exercised seven versions with local fixtures. There was no graphical Minecraft client in this run.

The first check of this release with `node test/pack-files.mjs` passed the seven formats and the geometry change, then hit MCP timeout `-32001` on `mc_pack` for `fixture-invalid` at [line 97](../test/pack-files.mjs#L97). Three unchanged replays each took about 3.2 seconds for the entire test and all rejected the invalid texture rotation with `UNSUPPORTED_UV`. The initial timeout is unexplained. A successful replay writes `runtime/pack-files.json`. The first run failed before writing a report.

Two builds from independent source and target directories with `node tools/native-release.mjs` produced the same 6,987,264-byte Windows executable (SHA-256 `82f82cec833e397276156232e31556d5fcad8048086cba7ff87c1883ac62783e`). A single relocated copy under a path containing spaces passed `--version`, `--versions`, `--check` and both stdio contracts with only system directories on PATH. The test runner started Node by absolute path. Local paths and the PE timestamp can change the hash of a build made without the release helper.

The Windows run of `node verify.mjs --native --live` passed all 74 steps. The [current matrix](evidence/studio-matrix.json) ties the binary to the tested source and includes 42 native cases and 50 JS cases. Across 21 Java releases the native client passed 484 gameplay checks with no reported inventory decoding errors and matched 8,257,536 block states read independently from saved terrain. The matrix counts cases by test group. Some versions appear in several groups.

A prior verification stopped while `lab-264-project` was starting. Its isolated JVM had lost its controller and was terminated separately. The focused replay `node test/native-lab.mjs 264 --studio --project` passed in a fresh world and shut down cleanly. The 74 results above come from a new uninterrupted run. To recompute the comparisons from the portable records, use `node experiments/validation/check.mjs`.

On emulated Linux x86-64 and ARM64 with musl, all 143 Rust tests, both wire versions and the four [offline examples](building.md#try-a-complete-scene) passed. Each offline guest used two virtual CPUs, 1,100 MiB, Alpine 3.25.1 and Node 24.24.0. Every example produced a byte-identical PNG on Windows and both Linux guests. The [cross-platform instructions](#release-builds) describe the setup. Linux x86-64 glibc and macOS ARM64 passed `cargo check --locked --all-targets` only.

Both `node test/codex.mjs --lab` and `node test/codex.mjs --lab --structured-only` passed against the local Codex app-server (0.180.0-alpha.5.1). Each run used a temporary home. The client discovered 19 tools for the prepared lab and fetched a resource, structured data and a PNG. It then exercised two players, a menu click, the inventory and balance, an identical replay and clean shutdown. The separate Responses WebSocket did not connect. Neither test sends a model turn or measures billed tokens.

## Building and play workflows

[Operating guide](building.md) · [Study and results (DE)](field-study.md) · [Extended field replays](../experiments/validation/README.md)

After compiling the release, run the following offline tests. `TICKBRIDGE_CHECK_INPUT=1` also validates successful calls from the SDK tests against the native server's advertised input schemas. Omit it for measurements. Set `TICKBRIDGE_DESIGN_OUT` to an existing empty directory to save the PNGs.

```sh
node test/native-design.mjs
node test/native-design-bench.mjs
node test/native-discovery.mjs
```

The gallery uses the default origins in [the CLI](../examples/preview.mjs). The design fixture also places the lighthouse at `[-321,35,147]` to test nonzero and negative coordinates. The world-anchored grain and leaf openings differ between these locations. Compare the geometry in a common coordinate system or render both at the same origin.

The first test covers shapes, transforms, persistent parts, lighting, cutouts, unknown cells, precalculated routes, sight lines, selective edits and SDK startup. It checks counts and PNG pixels independently. The second warms each task, alternates requests in ABBA order and checks matching output across each pair before reporting times. Use an absolute release binary from [the previous revision](https://github.com/Voxelstead/tickbridge/commit/69c72445a99e18aa2ee49eacab456cffe33c0633) in `TICKBRIDGE_RENDER_CONTROL` for the older gates, gallery and click tests. Approach and destination comparisons require the new binary on both sides. Results mark these pairs with `bothOnCandidate`.

The discovery test starts a new process for each sample, lists tools and reads status without joining a server. It compares the control with the full catalog, design and play. Each mode has one warmup, then 20 runs in balanced order. The working set comes from Windows or Linux after the status response. For calibrated counts see [measurement setup](../experiments/validation/README.md).

The following are focused real-server checks with the [isolated lab prerequisites](#isolated-game-tests). Run them one at a time. The native live plan includes all six, with the first three repeated on profiles 261 and 264. Test-only diagnostic plugins provide the independent controls. They are never required by an ordinary client.

| Command | What it exercises |
| --- | --- |
| `node test/native-revisions.mjs 263` | Owner, digest and support checks, conflict rejection, interrupted batches, different views of the same volume, fresh edits after reconnect, managed handoff, cold restart and a walk to the lighthouse. |
| `node test/native-motion.mjs 263 --reference` | Packet, Paper ray and crosshair agreement, walk speeds, attack and displacement, eight paired trajectories against independent server mannequins. |
| `node test/native-lab.mjs 263 --studio --project` | Stale menus, cursor reconciliation, exact and minimum counts, side effects, stale markers and overlapping damage. |
| `node test/native-lab.mjs 263 --studio --arrivals` | Eight waves of eight concurrent arrivals, each checked against the server pose. |
| `node test/native-capacity.mjs 263` | Check the 131,072-cell ceiling, incomplete capacity, replacement, receipt eviction and complete recovery. |
| `node test/native-silkport.mjs 263` | Build and undo a 56,507-block scene. Compare 1,109,205 cells with the reader, repaint from two cameras, protect the reverse and walk the piers in both directions. |

In `runtime/matrix` look for the file printed by each test. On failure inspect the first failed assertion and the last confirmed check. Use a fresh lab to replay the same command. Keep logs, credentials, paths, worlds and signing keys private.

### When a saved walk is one packet short

In an earlier 73/74 run (Windows binary `245cd498a065`, source `c53a1f20c1da`), the first failure was `game-1.21.9`. A jump from below a ledge ended locally at `[4.5, -59, 4.5]`. The server supplied `[4.5, -58.975575911786315, 4.5]` on reconnect. The next `mc_act` with `goto` returned `UNSAFE_START` and `effect.status: "unconfirmed"`. The discrepancy predated pathfinding. The movement packets had been sent, but the game thread could lose the last one on disconnect.

Replay `node test/native.mjs 1.21.9` to check five positions. For a controlled delay and an unresponsive peer, use [the departure replay](../experiments/validation/departure.mjs) with [these instructions](../experiments/validation/README.md#messdaten-und-fehler). Its private output is `runtime/matrix/vanilla-1.21.9-*/departures.json`. The [portable data](evidence/field-trials.json) compares the original release with the updated executable. The in-progress build that first exposed the failure is distinct from the original release.

## Earlier compatibility record

The results below refer to [the pre-study revision](https://github.com/Voxelstead/tickbridge/tree/69c72445a99e18aa2ee49eacab456cffe33c0633) and earlier fixtures. Rerun the commands below for a new build.

The live host ran Windows 11 x64 on a Ryzen 5 7535HS with Node 24.24.0, JDK 25.0.5.1 and Rust 1.100.1 GNU. All 54 Rust unit tests passed here with both 1.100.1 and 1.88.0. The same 54 tests and both raw stdio contracts passed on emulated Linux x86-64 and ARM64 with musl. Linux x86-64 glibc and macOS ARM64 passed `cargo check --locked --all-targets` only.

The final Windows run of `node verify.mjs --native --live` passed 64/64 steps. These include grouped server tests, 442 gameplay checks across 21 versions with no reported inventory decoding errors, and 8,257,536 block comparisons against saved terrain. The extra Linux cold starts below are separate. A passed step covers its stated assertions only.

The [machine-readable matrix](evidence/matrix.json) records 42/42 native and 50/50 JS cases across six groups per driver. These totals count cases, including different tests on the same release. The `passed` arrays in `games` and `labs` are zero-based indexes into `tests`. For each of the three managed Paper versions, two players observed a 1,596-block build in an 11,340-cell plot. The test checked 32 server samples, two matching exports, three matching previews and verified undo.

| Boundary | Evidence and scope |
|---|---|
| MCP | Raw stdio exercises two protocol generations. The [Codex app-server](https://developers.openai.com/codex/app-server/) probe with CLI 0.180.0-alpha.5 found the 22 repository skills, discovered 13 tools in the restricted profile, read the status resource, called tools and received a model and PNG. [Inspector](https://github.com/modelcontextprotocol/inspector) 2.20.0 found 13 tools, two prompts and the status resource. Its resource and tool reads agreed, and a 3³ model contained one stone and 26 air cells. Catalog size depends on grants. |
| Direct Vanilla | 21 native releases from 1.20.5 through 26.4.1. JS additionally covered 1.8.8, 1.8.9, 1.12.2, 1.16.5, 1.18.2, 1.19.4, 1.20.1 and 1.20.4. The matrix checks login, spawn, position, inventory, movement persisted across reconnect and permissions. |
| Attach and restart | Both drivers attached to Vanilla and Paper on each of 1.21.11, 26.1.2, 26.3 and 26.4.1. Vanilla, Paper, Purpur and Spigot 1.21.11 retained the moved player across a fixture restart. Matrix startup is owned by the test harness. Only the prepared Paper mode exposes lifecycle operations over MCP. |
| Other platforms | Both drivers joined Minestom, Fabric, Forge and NeoForge 1.21.11. The loader fixtures check a server mod. The NeoForge negative control requires a missing client mod. Native also played on Pumpkin 26.4 and Folia 1.21.11. JS tested Pumpkin status only and the Folia probe only. Folia checks region ownership at two locations. |
| Routing | Both drivers changed backends via Velocity and BungeeCord, rejecting a prior survey. ViaVersion translated a 26.1.2 client to Paper 1.21.11. This does not imply support for arbitrary proxy policies, forwarding, mods or release pairs. |
| JS regression | 52 unit tests, seven managed tests per JS profile, the four-case [example suite](../examples/suite.json) on each and a live cursor and stale-state test. The unchanged 2.0.0 baseline passed its 48 unit tests separately. |
| Assets | Profiles 261 and 263 round-tripped 11,340 lodge cells and 65 states through JS → native → JS. A real headless Blockbench MCP 1.10.1 process checked the source model. [Pack evidence](evidence/pack-files.json) covers seven 26.x archives, swapped controls and file edits. The licensed game-client screenshot test was not run. |

These are local, offline tests. They do not certify authenticated connections, every game mechanic, untested platforms or compatibility with a later protocol.

### What the live checks establish

- **Impulse paths.** On the three Paper profiles, the [motion replay](../test/native-motion.mjs) compares the movement packet trace, the Observer's server samples and a second [server-simulated entity](../fixtures/diagnostics/Probe.java) on a translated copy of the same terrain. The reference receives the pre-hit velocity plus Paper's knockback vector. The test retains idle and contact ticks, checks contiguous batch counters and requires the final marker. It calculates worst positional errors under order-preserving alignment, the endpoint error and coverage in the opposite direction. A server tick can contain several movement packets. The Observer takes server positions at [client tick boundaries](https://jd.papermc.io/paper/26.3/io/papermc/paper/event/packet/ClientTickEndEvent.html) and records fallback poll indices. The eight reference paths require every point to have a measured neighbour within 0.005 blocks in both directions. A separate control compares the same flat hit after a teleport and after walking back. The pinned builds skip one event target at step 13 after teleport, even with the same endpoint. Check the first differing target, actual frame, gap, final pose and matching shortened reply. An independent interpolation check verifies both eight-point paths and the default budget on longer arcs.
- **Gameplay**. On each direct native release, [two real players](../test/native.mjs) join and exchange messages. Checks include placement and digging, recipe output in storage, an offered trade, a damage check on the server, exact menu selection, HUD and event changes, death and respawn, a Nether transfer and invalidation of old observations. Navigation includes a detour, vegetation, an obstructed ascent, jumping, cancellation, slabs and carpets. A separate check puts a solid block in a direct path during motion. It checks where the player stopped on reconnect, removes the block and verifies the final position after a second reconnect. Each of five reconnects must reproduce the predicted position within 0.000001 block. A [delayed departure replay](../experiments/validation/departure.mjs) coalesces the last walk over a loopback connection, with and without nine extra idle ticks. A deliberately late response must make the client report `noReply` and give up waiting. The statistics request is a timing aid. A fresh connection provides the independent position. No claim is made about arbitrary shapes, vehicles, aquatic movement or modded physics.
- **Real terrain**. The [terrain comparison](../test/native-terrain.mjs) checks 393,216 cells per release, including air, across the full height of four Overworld chunks. It compares geometry and state properties with the saved Anvil world. It does not validate client lighting, block entities, textures or game rendering.
- **Failure retained.** A [prior run](evidence/terrain-transition.json) passed 56 of 61 steps. In natural terrain the old section-count check rejected valid fluid data on 1.21.9, 1.21.10 and 1.21.11. See [the six measured sections](redesign.md#engineering-checks). Two other logins timed out on 26.1.2 and 26.2 during simultaneous fresh world generation and a debug compile. The terrain harness now waits for all four server columns with `execute if loaded` before joining. It accepts both formats of the game time response. These normal-world tests run one at a time. The independent post-login coverage check remains in force.
- **Shutdown**. A later [63/64 run](evidence/recovery.json) reached the 25 s shutdown limit after the Vanilla 1.21.1 checks had passed. Its last log entry was `Saving worlds`. Four fresh repeats using the same JAR and JDK stopped in 2.577, 3.257, 2.454 and 3.045 s. A thread dump was armed at 9 s. No repeat reached that threshold. The original cause remains unknown.
- **Join deadlines**. Run `node test/native-join.mjs` with no game server. Three synthetic local peers use the uncompressed 26.4.1 wire. The status-only peer reached `JOIN_TIMEOUT` at 20.025 s. A peer that accepted the profile but withheld the world got 17 pong replies and timed out at 35.014 s. A third join was cancelled at 22.009 s. Replaying all three request IDs left the login count at one per peer. See [the recorded checks](evidence/joins.json).
- **Managed Paper**. [Studio and project runs](../test/native-lab.mjs) check signed apply and undo, stale previews, permissions, busy profile handling, deployment drift before launch, grouped stack traces and synthetic credential redaction. A cancelled inventory event and the resulting change have to agree in one Observer response. Restart retains the world and invalidates old player references. The bundled LabShop separately checks durable recovery without a second debit. Those guarantees do not extend to an arbitrary project plugin.
- **Purchase timing**. For the [paired check](evidence/orders.json) use a fresh lab per profile (263, 261, 264). Join two players, alternate them and use `mc_purchase` as the first operation. Each player buys five times with order IDs `first1` through `first5`. After each order, reuse the order with a new request ID. Immediate confirmations rose from 27/30 to 30/30. Both builds reconciled 30/30 without duplicate debits. Three earlier uncertain responses count as such even though the items arrived.
- **Continuous purchases**. Repeat on the release binary with no pause between calls and verify storage after each pair. The three fresh labs confirmed all 30 purchases and matched all 30 receipts. Twelve of the new purchases took over a second, up to 3.404 s. Three commands for a new purchase plus one for reconciliation consume all four burst credits. The first player in the serial sequence can pay most of the wait while both players replenish credits. These times include concurrent build activity.
- **Negative cases**. Tests exercise a missing Observer, loss of a bounded event history, cancellation from either scenario lane, refusal to rerun an evicted request and fresh ownership after failure. [Check the result codes](native.md#work-in-verified-steps) before repeating an action. Reconcile any uncertain operation after reconnecting.
- **Retry limit**. A separate 16,411-call stdio check used the example attach settings without joining. Send 16,384 sequential `mc_session` leaves for LabAlice with distinct IDs. At capacity, IDs 16,257–16,384 form the 128-entry window. The oldest and newest in that window replayed. IDs 1 and 16,256 gave `RETRY_EXPIRED`. Switching the last request to LabBob returned `REQUEST_ID_CONFLICT`. A new leave and a new `mc_cancel` returned `REQUEST_HISTORY_FULL`. The status read reported zero remaining IDs and no connections. Closing stdin exited cleanly.
- **Recovery at capacity**. On a fresh 263 lab, start, join, make order `boundaryOne`, issue 16,380 distinct leave requests for the unused player and use the final ID on a 175-tick scenario. As [recorded](evidence/recovery.json), new cancel and stop tool calls failed with `REQUEST_HISTORY_FULL`. Sending `notifications/cancelled` for the active JSON-RPC ID still released the player. Closing stdin released the server lock. Reopen the same lab manifest and repeat the order. The reconciled result and Observer inventory agreed with the original four items, balance 80 and one debit.

## Reproduce the checks

Use a fresh checkout with Git history including [the baseline](https://github.com/Voxelstead/tickbridge/tree/0c483f01362987dbfa2e9bfe3a03f570c62df2ff). Rust 1.88+ builds the executable. For these test harnesses use Node 24, `npm ci --ignore-scripts` and `npm ci --prefix drivers/261 --ignore-scripts`. Windows PowerShell can invoke `npm.cmd` directly. The pure stdio test requires Node alone once the executable is built.

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --release --locked
node test/native-stdio.mjs
node verify.mjs --native
node test/codex.mjs
npm test
```

`node verify.mjs --native` runs stdio, Schematic exchange, fixed renders and the offline building checks. Set `TICKBRIDGE_TEST_EXE` to an absolute executable path for a different build. `node test/codex.mjs` requires a Codex CLI supporting the experimental app-server client methods. Set `TICKBRIDGE_CODEX` if it is outside PATH. No account, model request, user configuration edit or live player is involved. See [SDK and client setup](native.md) for a read-only probe.

The [settings helper](../tools/mcp-config.mjs) produced the expected command, arguments and environment for ten format names in three native modes and both JS profiles. Tests parsed all 50 outputs as TOML or JSON. Six invalid combinations returned errors. The JS SDK launched the native executable under a Windows path with spaces and non-BMP characters, using UTF-8 settings with a byte order mark. The attach example exposed 13 tools. Enabling Observer in `--target` exposed 14. These checks cover serialization and SDK startup. They do not establish that each named editor was run.

The raw stdio test fragments a UTF-8 character, combines two request lines, holds a connection open on a loopback listener and verifies concurrent responses. A [cancellation notification](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/cancellation) must close that connection. A retry of the interrupted write must never rejoin.

For protocol schema checks run `node test/native-stdio.mjs --schemas` after installing the locked JS dependencies. This optional mode downloads the published [2025-11-25](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/38c84e9f93ad191d9eb26d92b945d17bd0efcaf3/schema/2025-11-25/schema.json) and [2026-07-28](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/5f5440bb26a62e2cf3440b92da5a667efa03b267/schema/2026-07-28/schema.json) JSON schemas, verifies their SHA-256 digests and validates the response envelopes, method results and advertised tool schemas with Ajv. Both revisions passed. The [official server runner](https://github.com/modelcontextprotocol/conformance) expects an HTTP URL. Tickbridge exposes only stdio. These checks cover the exercised methods and clients.

For the [live input check](evidence/recovery.json), compile each server's `tools/list` input schemas with Ajv 2020 and validate the JSON arguments passed by the JS SDK. In four focused 1.21.1 runs, 26.4.1 gameplay and batch checks, and 263 lab and lodge checks, 502 successful calls across 20 tool names matched their advertised schemas. Record negative tests separately. One of the 69 rejected calls failed schema validation. A valid input shape alone does not establish permissions or live preconditions.

For an independent check with the [official Inspector CLI](https://github.com/modelcontextprotocol/inspector) generate an isolated JSON config with `node tools/mcp-config.mjs cursor --native --attach examples/native-attach.json`. Save its stdout as UTF-8 in a private file. With Inspector 2.20.0 installed outside this project, run `mcp-inspector --cli --config FILE --server tickbridge --format json --method tools/list`. Repeat for `prompts/list`, `resources/list`, `resources/read --uri tickbridge://status` and `tools/call --tool-name mc_status`. No browser listener is needed.

A separate check used the [Python SDK](https://py.sdk.modelcontextprotocol.io/client/) [2.4.1](https://pypi.org/project/mcp/2.4.1/) with Python 3.12.10 on Windows. Automatic negotiation selected `2026-07-28`. Legacy initialization selected `2025-11-25`. Both returned 13 tools in the restricted profile, two prompts with intact Unicode arguments, the status resource, 16 concurrent status replies and a structured error for an invalid field. A 3³ shell covered 26 cells. Both 128 px PNGs had the same SHA-256.

Codex and the Python SDK also launched the Windows release using the same private TOML entry for a stopped 263 lab with Studio and one read-only design alias. Both found 20 tools. Codex read the status and returned a schematic image. Python repeated its checks on both protocol revisions and returned the same preview bytes on each. This check needed neither a running game nor a model turn.

To repeat discovery and concurrency with this SDK, use a separate Python environment with `mcp==2.4.1`. Run from the repository root with the executable path as the first argument.

```python
import asyncio, json, sys
from pathlib import Path
from mcp import Client, StdioServerParameters

async def check():
    server = StdioServerParameters(command=str(Path(sys.argv[1]).resolve()),
                                   args=["--attach", "examples/native-attach.json"])
    for mode in ("auto", "legacy"):
        async with Client(server, mode=mode) as client:
            tools = (await client.list_tools()).tools
            resource = await client.read_resource("tickbridge://status")
            version = json.loads(resource.contents[0].text)["version"]
            replies = await asyncio.gather(*(client.call_tool("mc_status", {}) for _ in range(16)))
            assert all(r.structured_content["version"] == version for r in replies)
            print(client.protocol_version, len(tools), version)

asyncio.run(check())
```

### Release builds

For a personal build `cargo build --release --locked` suffices. For a shareable executable run `node tools/native-release.mjs` with Node 24, or pass `--target TRIPLE`. This optional helper uses [rustc path remapping](https://doc.rust-lang.org/rustc/remap-source-paths.html) for the workspace and the local toolchain. It preserves spaces with [Cargo's encoded flags](https://doc.rust-lang.org/cargo/reference/environment-variables.html), clears the GNU Windows linker timestamp and scans the executable for those path prefixes. The output includes a local filename, byte count and SHA-256. Review artifacts separately for secrets and licenses. The scan does not cover debug companions or external plugins.

The [previous release build checks](evidence/builds.json) use the same Rust sources, `Cargo.toml`, `Cargo.lock`, generated tables and `profiles.json`. The latter is embedded in the binary for lab artifact verification. Separate source and output directories produced byte-identical Windows GNU executables here. A relocated copy under a path containing spaces passed `--version`, `--versions`, `--check` and both stdio tests with only Windows system directories on PATH. The test client launched Node by absolute path. A change of toolchain or target can change the bytes. See [dependency notices](dependencies.md#recheck) for the filtered Cargo graphs.

For Linux on this Windows host, install Rust targets `x86_64-unknown-linux-musl` and `aarch64-unknown-linux-musl`. Set `CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER` and `CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER` to `rust-lld`. Run the helper per target and build the corresponding test harness with `cargo test --release --locked --target TRIPLE --no-run`. On a matching Linux system, run that harness and `node test/native-stdio.mjs` with `TICKBRIDGE_TEST_EXE` set to the absolute Linux executable path.

Here [QEMU 11.2.0](https://www.qemu.org/download/) booted [Alpine 3.25.1](https://www.alpinelinux.org/downloads/) with two virtual CPUs, 768 MiB and a temporary in-memory filesystem containing the test inputs and [Node 24.24.0](https://github.com/docker-library/repo-info/blob/master/repos/node/remote/24-alpine.md). Only guest loopback was available. These are execution checks with emulated CPUs. The full game matrix and all performance comparisons use Windows.

For a separate Linux gameplay check run `node matrix.mjs --native --group platforms --target pumpkin-26.4` on x86-64 or ARM64. The [Linux report](evidence/linux-play.json) records the release, platform-specific binary digests, CPU configuration and actual checks. The emulated guests used 2 GiB and [Ubuntu Base 26.04.1](https://cdimage.ubuntu.com/ubuntu-base/releases/26.04/release/) runtime libraries for Pumpkin alongside Alpine. Each had only loopback, an empty world and preverified inputs. Bedrock was disabled. The server still logged a failed attempt to obtain Bedrock keys. The Java Edition assertions check storage and position on a new session before shutdown. A late server write to a disconnected client can still warn.

Early cold trials exceeded the join timeout on two and four x86-64 vCPUs and on eight ARM64 vCPUs. The two-core server also exceeded the harness shutdown deadline. The [development warning](https://github.com/Pumpkin-MC/Pumpkin/blob/0.3.0%2B26.4-26.70/crates/pumpkin/src/dedicated_server.rs) precedes world setup. The launcher now waits for the address announcement and sets the child's log level explicitly. Even then the first player may require expensive terrain generation. After two more cold timeouts with eight and ten x86-64 vCPUs, a local relay confirmed that configuration traffic had already passed. Keep the 20 s limit for the login phase. A validated profile can now use up to 35 s from the original join for the spawn position. This never repeats a login or extends a deadline on a ping. Virtual CPU counts here do not establish hardware requirements or a performance ranking.

Five of six fresh guests completed login, movement, inventory, reconnection and shutdown using the release binaries. All used 2 GiB and the same seed. The time below spans the end of the permissions check through the join response. On two virtual CPUs the server logged the player joining 11 seconds after it began closing that connection. The test did not report a playable session. The server still shut down cleanly.

| Emulated Linux | vCPUs | Time to join |
|---|---:|---:|
| x86-64 | 2 | `JOIN_TIMEOUT` |
| x86-64 | 4 | 29.400 s |
| x86-64 | 8 | 22.598 s |
| x86-64 | 10 | 22.122 s |
| ARM64 | 8 | 25.577 s |
| ARM64 | 10 | 20.477 s |

**Recovery on two virtual CPUs.** A separate new guest reproduced `JOIN_TIMEOUT`. The host waited a further 14.147 s for the late join and disconnect log entries, then stopped Pumpkin cleanly and restarted it on the **same world**. A new MCP client joined in 978 ms, completed the movement and storage checks and confirmed the saved position and three stones after reconnecting. Both server stops completed cleanly. The [restart record](evidence/linux-play.json) keeps this separate from the cold failure. For a slow authorized test host, wait for world generation and the prior session to settle before reconnecting. Never infer that a timed-out player was absent on the server.

### Isolated game tests

For the full set, use the [private lab prerequisites](verification.md#prepare-a-private-lab), a JDK 25, Java 21 JDK, Java 17 and Java 8. Set `TICKBRIDGE_EULA_FILE` only to the operator's own existing acceptance file for these tests. The full run starts real servers, creates private test worlds and runs test plugins. Keep the ports free. Never reuse a production world, authentication store or untrusted JAR.

- Prepare all three [Paper profiles](native.md#run-a-paper-development-cycle). Use the [pinned operator steps](verification.md#dependencies-prepared-by-the-operator) for Spigot, NeoForge and Minestom. For Forge verify the [installer](https://files.minecraftforge.net/net/minecraftforge/forge/index_1.21.11.html) against `forge-1.21.11` in [fixtures.json](../fixtures.json). In a fresh `runtime/cache/forge` use JDK 21 with `java -Djava.awt.headless=true -jar ../forge-1.21.11.jar --installServer .`. Both loader checks compare the complete library JAR inventory. A valid hash identifies the reviewed artifact. It does not sandbox the installer.
- The [Pumpkin build](https://github.com/Pumpkin-MC/Pumpkin/releases/tag/0.3.0%2B26.4-26.70) is pinned by OS and CPU for Windows x64 and Linux x86-64 or ARM64. For Linux, Pumpkin itself uses glibc. A manual cache needs the correct executable bit and the name `pumpkin-linux-x64` or `pumpkin-linux-arm64`. On a cache miss the harness downloads the matching executable, checks SHA-256 and creates it with owner execute permission. Keep the platform qualifier when comparing results. See the [fixture pins](../fixtures.json) and [profile pins](../profiles.json), [routing](../src/routing.mjs) for the proxy backends and [platform preparation](../src/platforms.mjs) for mod probes.
- On JDK 17+ Vanilla fixtures, the [Mojang bundler](https://www.minecraft.net/en-us/article/caves---cliffs--part-ii-out-today-java) uses `runtime/bundles/<server SHA-256>` for the libraries and server implementation. A first extraction publishes a complete directory. Startup checks the outer JAR and the bundler verifies the extracted entries. Worlds, settings, logs and EULA files stay in individual runs. The 26.4.1 set had 42 files totaling 71,733,508 bytes. Concurrent cold extraction passed for 1.20.4 and 1.20.5. Java 8 fixtures keep their original layout.
- For a real Codex client run, `node test/codex.mjs --lab` stages a fresh managed 263 world with Studio. The isolated Codex CLI discovered 19 tools, started Paper, joined two players and returned a [schematic menu](assets/native-menu.png). The test picked slot 4, completed a guarded purchase, repeated the same request and verified four items in server storage plus the balance response before shutdown. The isolated CLI logged a failed model WebSocket connection. The app-server calls used no model turn. Repeat with `node test/codex.mjs --lab --structured-only` to check responses without a text copy of the JSON body.
- Inspect `node verify.mjs --native --live --plan` first. Then run `node verify.mjs --native --live`. It writes one private index under `runtime/matrix/verify-*/results.json` with source and binary fingerprints, focused replays, logs and proof hashes. A full live run uses up to two concurrent fixtures. Run benchmarks separately on an idle machine.
- To isolate a failure, try `node matrix.mjs --native --group versions --target vanilla-26.4.1`, `node test/native.mjs 26.4.1`, `node test/native-lab.mjs 263 --studio` or `node test/native-lab.mjs 261 --project --studio`. The project fixture stages LabShop as a pinned third-party plugin. It checks generic menu actions without access to the dedicated purchase tool.
- `node test/native-lodge.mjs 263` imports the [lodge](../examples/lodge.json) on a fresh static plot. Repeat with `261` or `264`. Two players need full air coverage before an edit. Each independently compares, previews and exports the placed volume. The test checks the results with the JS codec, takes 32 independent server samples before and after undo and compares both perspectives with their original captures. Pass `--repeat` to add 50 more apply and undo cycles with distinct request IDs.
- `node test/native-terrain.mjs 26.4.1` tests ordinary generated terrain with seed 75331. After a spectator teleport it waits for four columns, freezes the world and exports six stacked 32 × 64 × 32 surveys over MCP. After shutdown the harness reads only its own Anvil files, resolves packed states with [Prismarine data](https://github.com/PrismarineJS/minecraft-data) and compares the six Sponge files with the saved blocks in coordinate order. The server executable has no region-file access. See [the region format implementation](https://github.com/PrismarineJS/prismarine-provider-anvil/blob/master/src/region.js).
- Run `node test/native-stream.mjs` separately for 160 round trips on a normal 26.4.1 Overworld. Use `--quick` for 22. One player stays at home and the other alternates between home and destinations at x = ±384. Every leg must supply four new columns and a complete 65,536-cell survey. The test checks a remote edit, visibility on both sides, a one-block diff on return, snapshot isolation and eviction. Only the fixture console sets blocks. External counters sample the MCP process at each endpoint.
- For JS, run `node matrix.mjs --group GROUP` once each for `versions`, `attach`, `lifecycle`, `platforms`, `routing` and `via`. Pass the native verification index followed by the six JS reports to `node tools/native-evidence.mjs` to produce the shareable matrix beside the index. Review before sharing. Raw files may contain private logs and absolute paths.
- For asset files install the optional [Blockbench prerequisites](modeling.md) and run `node test/pack-files.mjs`. The separate [real-client test](verification.md#resource-packs-and-client-evidence) requires a licensed Java client installation. Never substitute a drawing for client evidence.

### Update the releases

1. Check the [official release manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json) with `node tools/vanilla-release.mjs`. Use `--cache VERSION` for a verified download only. Compare the release ID, metadata digest, embedded protocol and world version, and JAR SHA-256 before changing the pins, aliases and version table inputs.
2. With the authorized lab environment, `node tools/native-data.mjs --generate --check` regenerates the source reports and compares derived tables with the checked-in ones. Use `--generate` alone to rewrite tables deliberately after reviewing changed protocols. `--check` alone reuses cached reports. Generation also runs [OutlineProbe](../tools/OutlineProbe.java) across the pinned server jars. Keep the matching version mappings available for obfuscated versions. No step downloads or redistributes game textures.
3. Inspect changes to login, configuration, registries, packet fields, movement, inventory components and chunk widths. Identical registry tables do not establish wire compatibility. Rebuild and rerun the released binary against a real fixture before expanding any compatibility claim.

### Compare performance

```sh
node tools/baseline-2.mjs
node test/crossover.mjs --connections
node test/crossover.mjs --sustained
node test/scale.mjs --sustained
node test/development.mjs
node test/native-batch.mjs
node test/native-render.mjs
```

The baseline helper exports and checks every tracked 2.0.0 blob and installs its locked root dependencies with lifecycle scripts disabled. Use `TICKBRIDGE_BASELINE` for a separate existing verified extraction. In an isolated tools directory install `gpt-tokenizer@4.1.2` with lifecycle scripts disabled and point `TICKBRIDGE_TOKENIZER` to that directory, which contains `node_modules`. Otherwise the crossover reports bytes only. The tokenizer stays outside Tickbridge.

`--connections` starts 40 fresh MCP processes on one private JVM. The two drivers alternate in ABBA then BAAB order, repeated five times. Each process joins, obtains full coverage, resets to the same start, requests `goto` and checks the destination cell through Paper. This run uses the Rust survey's `waitMs`. The sustained comparison polls on both sides. For fixed 50 ms intervals in the load trial, add `--fixed-phase` to `node test/scale.mjs --sustained`. The default sustained trial varies request times across the 50 ms tick while keeping the same task counts.

Before the development comparison run `node fixtures/prepare.mjs 263` in **each** checkout with the same approved lab environment. Point `TICKBRIDGE_ARTIFACT_CACHE` to the absolute path of the populated `runtime/cache` if needed. Keep both profiles idle. The test compiles a private copy of LabShop with two different response markers. It checks the deployed JAR bytes, plugin readiness, a real GUI click, server inventory and a revision-specific balance message. The project source stays untouched.

The last two commands check current behavior on their own. Provide `TICKBRIDGE_BATCH_CONTROL` and `TICKBRIDGE_RENDER_CONTROL` as absolute paths to compatible earlier Rust builds for alternating comparisons. The private development builds are separate from the reproducible Git baseline. For compiler tuning, `node test/native-render.mjs --profiles BIN_A BIN_B BIN_C` runs all six orders with an additional architecture scene.

Pass the five reports starting with the sustained crossover in the order above to `node tools/native-measurements.mjs`. This checks source and executable identity, task counts, correctness and per-scene hashes before writing a compact summary beside the crossover report. It pools raw latency samples using the nearest rank. Review files before sharing. A quick smoke run does not replace a full measurement. Check [the dependency inventory](dependencies.md) separately.

Run `node test/native-startup.mjs` separately to compare a full block-update cycle on Pumpkin and Vanilla 26.4, using the same native binary. Keep the report with the paired measurements. See [the methods and limitations](native-performance.md#how-to-read-the-measurements).

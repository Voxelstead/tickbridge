# Native performance

For the **current building and play workflows**, see the [new measurements (DE)](field-study.md) and [replays](native-verification.md#building-and-play-workflows). They use the pre-study native executable as a control where it supports the task. The following older comparison uses different binaries and a different token accounting method.

## Original 3.0 development measurements

We compared [the original Tickbridge 3.0.0 development build](https://github.com/Voxelstead/tickbridge/tree/69c72445a99e18aa2ee49eacab456cffe33c0633) with [the unmodified 2.0.0 checkout](https://github.com/Voxelstead/tickbridge/tree/0c483f01362987dbfa2e9bfe3a03f570c62df2ff) on one Windows 11 Ryzen 5 7535HS laptop. The [paired measurements](evidence/measurements.json) and [replay commands](native-verification.md#compare-performance) include build IDs, JARs, workload sizes and limits. Keep the [historical report](performance.md) separate. Other hardware, worlds and plugins can change the outcome.

The largest gains were in process startup, memory per player and local world queries. Grouping five independent predicates into one Paper read saved four ticks. A single independent snapshot still took about one tick. At eight players both systems sustained about 20 TPS. The Rust client also has a [narrower feature set](native.md) than the JS driver.

## Startup and one complete trip

The [40 launches](evidence/connections.json) used one running Paper lab and 20 fresh MCP processes of each driver. The order alternated JS–Rust–Rust–JS and Rust–JS–JS–Rust five times. Each cell gives the **median / p95 / maximum**. Twenty runs cannot resolve a useful p99. Ready ends after initialization, tool discovery and status. Spawn and coverage both start at the join request. The route starts after resetting the server position to [8.5, −60, 3.5]. It ends only when Paper confirms the destination cell [14, −60, 7].

| Measurement | JS 2.0.0 | Rust |
|---|---:|---:|
| Ready (ms) | 534.6 / 578.0 / 8,784.7 | 23.0 / 31.0 / 36.4 |
| To spawn (ms) | 1,078.3 / 1,132.5 / 8,127.9 | 172.9 / 192.6 / 193.4 |
| To 2,048 cells (ms) | 1,252.7 / 1,297.9 / 8,406.2 | 430.6 / 454.4 / 466.3 |
| Route to proof (ms) | 1,806.3 / 1,848.8 / 1,857.7 | 1,675.1 / 1,697.1 / 1,701.0 |

All 40 processes reached the specified cell with one `goto` and one independent snapshot. The first JS launch and join took 8.78 s and 8.13 s. Those samples are included. The median working set before joining was 72.25 MiB for JS and 7.84 MiB for Rust. With one player before previewing it was 163.19 and 9.04 MiB respectively. Median game traffic through settling stayed similar at 51,777 and 50,884 bytes.

In the [first series](evidence/initial-connections.json), Rust reached the cell in 1,837 ms at the median, slower than JS at 1,800 ms. The grid path stepped through intermediate centers. For clear, level routes to an exact goal, the [new route](redesign.md#engineering-checks) checks the player's swept volume and heads directly to the destination. The measured median dropped by 162 ms across builds, while the JS median rose by 6 ms. These are separate runs with other changes between them. The real obstacle test forces a mid-route stop and checks the location on a new login.

The initial Rust integration polled for coverage with a median of six queries. Using `waitMs` produced a complete survey in one call in every Rust trial here. JS also needed only one call here. Including control, instrumentation and teardown, the harness used a median of 10 calls on JS and 11 on Rust, including one Rust-only metrics read. The separate sustained comparison below uses equal polling intervals.

## Local work and server round trips

For the [sustained runs](evidence/measurements.json) each row pools two fresh processes per driver. Cells give nearest-rank p50 / p95 / p99. The workload includes a 32 × 12 × 32 survey, a 12 × 8 × 12 shell checked against an empty site and a 320 px preview. The JS and Rust previews use different renderers and projections. A snapshot reads four blocks from Paper. The motion workflow waits for a command response, walks for 400 ms and compares independent Paper positions before and after.

| Task | Samples per driver | JS 2.0.0 (ms) | Rust (ms) |
|---|---:|---:|---:|
| Status | 600 | 0.51 / 0.85 / 1.05 | 0.22 / 0.37 / 0.51 |
| Default observation | 200 | 0.46 / 0.88 / 1.06 | 0.27 / 0.43 / 0.60 |
| Status at concurrency 16 | 3,200 | 2.08 / 4.52 / 7.24 | 0.84 / 1.50 / 1.90 |
| Independent four-block snapshot | 200 | 49.97 / 51.62 / 52.40 | 49.96 / 51.30 / 52.04 |
| Survey 12,288 cells | 200 | 4.56 / 6.97 / 10.08 | 0.77 / 1.12 / 1.32 |
| Flat route to [14, −60, 7] | 200 | 6.44 / 9.45 / 15.60 | 0.55 / 0.88 / 1.16 |
| Recheck unchanged survey | 200 | 3.24 / 4.54 / 5.76 | 0.64 / 0.98 / 1.39 |
| Warm 320 px preview | 200 | 13.49 / 26.63 / 30.46 | 6.96 / 8.23 / 9.02 |
| Plan and compare 552 cells | 200 | 3.31 / 5.32 / 9.38 | 0.76 / 1.12 / 1.47 |
| Read both players concurrently | 200 | 1.37 / 2.24 / 3.85 | 0.77 / 1.25 / 1.63 |
| Command, response, walk and server checks | 200 | 438.35 / 452.62 / 454.64 | 342.30 / 362.34 / 364.00 |

The following measurements show the two sustained runs separately, in order within each driver. The 1,600-call burst in each process uses 100 groups of 16. The bytes are game traffic, including background traffic.

| Measurement | JS 2.0.0 | Rust |
|---|---:|---:|
| Launch through tools and status (ms) | 852.5 · 529.9 | 34.2 · 21.2 |
| First playable spawn (ms) | 2,996.9 · 1,063.3 | 189.0 · 173.3 |
| Join through 2,048 known cells (ms) | 3,285.2 · 1,251.9 | 497.6 · 483.9 |
| Second player join (ms) | 169.6 · 159.1 | 156.8 · 172.0 |
| Idle before joining (MiB) | 71.8 · 72.1 | 7.9 · 7.8 |
| One player before rendering (MiB) | 163.4 · 163.8 | 9.1 · 9.1 |
| One player after rendering (MiB) | 318.8 · 197.4 | 9.9 · 9.9 |
| First join and settling (bytes) | 49,911 · 51,549 | 51,305 · 50,685 |
| 100 four-block snapshots (bytes) | 55,790 · 57,768 | 45,601 · 45,110 |
| Status burst (calls/s) | 5,029 · 6,618 | 10,728 · 10,665 |
| Burst MCP CPU (ms) | 453 · 266 | 141 · 172 |
| First 320 px preview (ms) | 234.0 · 237.0 | 7.1 · 9.6 |
| 101 previews, MCP CPU (ms) | 2,844 · 3,188 | 359 · 656 |
| Cancel an active walk (ms) | 2.71 · 3.20 | 0.65 · 0.49 |

The Rust preview encoded 7,961 PNG bytes against 6,905 for JS. The preview saved time and CPU while increasing the image payload. A second join was similar in both drivers. The large first-join difference does not apply to every additional player.

Both drivers get the same duration request and must demonstrate motion in the requested direction. The sustained command workflow checks for 0.6–2.6 blocks of signed displacement between Paper reads. The load trial checks 0.5–2.6. A native walk sends 0.212-block strides on the client tick grid, starting immediately. The JS driver holds a control. These are different motion models. Compare actual distance as well as time to proof. Use the fixed-cell trip above when the endpoint must be the same.

| Server displacement | JS 2.0.0 (blocks) | Rust (blocks) |
|---|---:|---:|
| 400 ms workflow | 1.469 / 1.684 / 1.684 | 1.696 / 1.696 / 1.696 |
| 300 ms, 1 player | 0.908 / 1.183 / 1.335 | 1.272 / 1.272 / 1.272 |
| 300 ms, 4 players | 0.802 / 1.091 / 1.157 | 1.272 / 1.272 / 1.272 |
| 300 ms, 8 players | 0.802 / 1.121 / 1.127 | 1.272 / 1.272 / 1.272 |

## Agent workflows

Each row counts a trace after discovery, except the catalog itself. The pair task starts two players and checks LabShop. The plugin trace includes stop. Catalog, calls and results are counted separately from the wall time to compile and deploy.

| Task | Calls JS → Rust | JS 2.0.0 tokens | Rust tokens |
|---|---:|---:|---:|
| Entire target catalog | 1 → 1 | 5,767 | 3,362 |
| One shell plan at live site | 1 → 1 | 401–403 | 173–175 |
| Command and verified movement | 3 → 3 | 910 | 569 |
| Two joins and LabShop checks | 3 → 1 | 735–739 | 160 |
| Project plugin cycle with stop | 4 → 3 | 1,526–1,565 | 399–402 |

The target catalogs contain 28 and 15 tools, respectively (22,965 and 13,036 JSON bytes). They cover different capabilities. For the verified movement workflow, the median input / output split was 121 / 789 tokens on JS and 116 / 451 on Rust. Counting the complete SDK representation increased the medians to 1,767 and 1,108 tokens. The two-player check saved calls but the elapsed times overlapped (175–253 ms JS, 188–206 ms Rust). These are measured MCP traces with `o200k_base` estimates. They do not predict a model's success rate or invoice.

### Grouping related Paper reads

On Rust, alternate five `mc_wait` requests with one `paper_all` condition. Check position, ground, LabShop, stone count and air, all for the same player. All observations matched. Timings pool 200 repetitions each. Traffic totals cover 100 repetitions per process. Token counts are for one set of checks per process.

| Native verification | p50 / p95 / p99 (ms) | Messages on game connection (bytes) | Trace tokens |
|---|---:|---:|---:|
| sequential | 249.89 / 251.22 / 251.85 | 216,637 · 217,350 | 630 · 630 |
| grouped | 50.01 / 51.26 / 52.26 | 50,849 · 51,155 | 222 · 222 |

The grouped read returns the observations with one server tick number. Five successive observations can span different states in a changing world.

### From source change to a verified plugin

The [development fixture](../test/development.mjs) compiles two LabShop revisions, stages a fresh Paper instance, opens the menu, buys an item, verifies storage and checks the revision-specific reply. The JAR hashes matched across drivers for each revision. Each trial includes a fresh server and teardown.

| Revision | Driver | Time to proof / through stop (s) | Calls | Trace tokens | SDK bytes |
|---|---:|---:|---:|---:|---:|
| ALPHA | JS 2.0.0 | 29.12 / 29.87 | 4 | 1,526 | 8,571 |
| ALPHA | Rust | 22.49 / 23.25 | 3 | 399 | 2,042 |
| BETA | Rust | 22.01 / 23.14 | 3 | 402 | 2,041 |
| BETA | JS 2.0.0 | 24.51 / 25.55 | 4 | 1,565 | 8,586 |

Rust staging and MCP connection cost 0.99–1.09 s against 0.53–0.58 s for JS. The native path stages before MCP startup. Most of the elapsed time in either workflow was Paper startup. There is only one pair per revision. The repeatable difference here is the number of calls and trace size.

## Load, server impact and cancellation

The [load trial](../test/scale.mjs) schedules 20 alternating local and server reads per second, plus one status and one 320 px preview. Every player starts a 300 ms walk simultaneously once per second and gets an independent position check. Each run has 10 s of connected idle measurement, then 60 s of scheduled work. The server read samples pose and one block. The latency column mixes both types of read and includes positive scheduling delay. Separate values joined by · are the two runs, in execution order within that driver.

| Players, driver | Before images (MiB) | After load (MiB) | MCP CPU (s) | Paper CPU (s) | Read incl. queue (ms) | Move to proof incl. queue (ms) |
|---|---:|---:|---:|---:|---:|---:|
| 1, JS 2.0.0 | 162.4 · 163.4 | 224.4 · 211.7 | 4.83 · 5.28 | 18.19 · 8.17 | 14.18 / 30.53 / 32.50 | 336.39 / 368.71 / 378.33 |
| 1, Rust | 9.0 · 9.1 | 9.7 · 9.8 | 1.00 · 1.39 | 12.92 · 9.05 | 8.07 / 15.18 / 16.32 | 249.71 / 265.81 / 270.02 |
| 4, JS 2.0.0 | 176.6 · 175.8 | 258.1 · 231.2 | 5.92 · 6.20 | 11.97 · 9.69 | 13.58 / 30.02 / 31.99 | 329.91 / 354.34 / 371.61 |
| 4, Rust | 10.2 · 10.5 | 12.1 · 12.8 | 2.50 · 1.28 | 11.72 · 8.22 | 7.92 / 15.09 / 16.32 | 242.25 / 264.20 / 268.10 |
| 8, JS 2.0.0 | 256.3 · 242.7 | 279.1 · 338.0 | 8.45 · 8.61 | 12.45 · 11.48 | 13.33 / 30.20 / 32.63 | 328.72 / 344.73 / 366.47 |
| 8, Rust | 12.2 · 12.3 | 15.9 · 16.0 | 2.63 · 1.83 | 11.00 · 10.55 | 7.96 / 14.95 / 16.14 | 235.48 / 258.72 / 263.27 |

All 22,080 scheduled requests completed with zero reported errors, wrong observations or movement warnings. This includes 3,120 walks with independent confirmations. At eight players, the working set increase from pre-join to pre-render divided by eight was 21.33–23.07 MiB per JS player and 0.55 MiB per Rust player. This amortizes shared initialization. The first player alone cost 91.6 and 1.2 MiB respectively. The eight-player SDK response totals, including previews, were 3.55 MB on JS and 2.63 MB on Rust in each minute.

After each timed run, begin a three-second walk and queue 40 deliberately unsatisfiable waits with 800 ms limits. Time a status read and cancellation until the walk returns `CANCELLED`. Rejections in this separate test are expected. When cancellation leaves a player connected, confirm a matching Paper block snapshot before leaving.

| Players, driver | Idle tick p95 (ms) | Loaded tick (ms) | Loaded TPS | Idle MCP CPU (ms) | Status under overload (ms) | Cancel under overload (ms) |
|---|---:|---:|---:|---:|---:|---:|
| 1, JS 2.0.0 | 3.25 | 1.49 / 3.00 / 4.55 | 19.99 · 20.00 | 453 · 500 | 3.23 · 3.36 | 7.17 · 8.43 |
| 1, Rust | 2.28 | 1.28 / 1.89 / 2.32 | 20.00 · 20.00 | 0 · 0 | 2.12 · 2.64 | 0.34 · 0.34 |
| 4, JS 2.0.0 | 2.32 | 1.37 / 1.99 / 2.33 | 19.99 · 19.99 | 750 · 531 | 4.18 · 3.16 | 6.36 · 4.82 |
| 4, Rust | 1.91 | 1.30 / 1.87 / 2.24 | 20.00 · 20.00 | 94 · 16 | 2.51 · 2.05 | 0.69 · 0.38 |
| 8, JS 2.0.0 | 2.98 | 2.02 / 3.06 / 3.84 | 19.99 · 19.99 | 594 · 1,000 | 3.06 · 5.41 | 5.06 · 7.14 |
| 8, Rust | 3.34 | 2.13 / 3.09 / 3.83 | 20.00 · 20.00 | 31 · 78 | 1.99 · 1.85 | 0.49 · 0.27 |

All twelve trials rejected nine excess waits. In the six JS trials the other 31 returned `DISCONNECTED`. In all six Rust trials they returned `TIMEOUT` and the player stayed connected. These outcomes agree with the [earlier pilot](evidence/scale-pilot.json). Both drivers completed cancellation. A zero CPU reading means no measurable increment during the window. At eight players, Paper tick p95 rose from 3.06 to 3.09 ms across drivers and p99 fell from 3.84 to 3.83 ms. These measurements do not show a meaningful tick-rate advantage.

## Choosing a server for a short test

The [server comparison](evidence/startup.json) starts 26.4 with the same native client. Time runs from starting the prepared fixture through a playable join, a 676-cell region with full coverage and a verified block update. On restart, the client must see the previous edit in the same column before checking a second change. Memory is the server process working set at that point. Each cell shows both runs.

| Server | Fresh (s) | Restart (s) | Fresh server MiB | Restart server MiB |
|---|---:|---:|---:|---:|
| Vanilla | 19.74 · 22.11 | 15.21 · 15.45 | 765.4 · 899.5 | 543.2 · 549.3 |
| Pumpkin | 1.18 · 1.18 | 0.70 · 0.72 | 90.2 · 98.6 | 65.5 · 70.5 |

Pumpkin is useful for short protocol checks. The world generators, startup paths and feature sets differ. Use the actual target to check mechanics, plugins and platform behavior. One fresh Pumpkin run logged a packet flush warning. The saved change was present after restart. The [first run](evidence/initial-startup.json) is retained separately. The [Linux results](native-verification.md) include a cold-start timeout with two emulated CPUs.

## Native implementation checks

[Compiler experiment](evidence/compiler.json) on an earlier source snapshot. Run all six orders of three profiles, each process producing 165 views of 15 fixed scenes. All 2,970 previews preserved the expected PNG and probe results. Each timing below is the nearest-rank median of six process totals for the render handler.

| Optimization, LTO, code generation units | Bytes | 165 views (ms) | Warm architecture view p50 / p95 (ms) |
|---|---:|---:|---:|
| 3, thin, 16 | 6,437,376 | 1,840 | 21.03 / 23.01 |
| 3, fat, 1 | 4,789,760 | 1,867 | 21.28 / 23.62 |
| s, thin, 1 | 4,122,112 | 2,822 | 29.61 / 34.44 |

The release profile uses 3, fat LTO and one unit. It saved about 26% of the first executable's size with similar total render time. The size-focused build took about 51% longer than the selected build here. Use the normal dev profile for faster rebuilds. The executables in this experiment predate the final changes.

[Query experiment](evidence/queries.json) with `node test/native-queries.mjs` on Vanilla 26.4.1. The table shows two earlier Rust builds' changes together, compared with the build before either change. Each cell gives p50 / p95 / p99 in milliseconds for 800 stdio requests across two fresh sessions. The four runs alternate A, B, B, A. Setup, five warmups per case and result checks are outside the timed interval. The test freezes simulation before building the obstacles. Otherwise grass can turn into dirt while the experiment runs. All 38,400 measured responses across three comparisons matched the expected route or palette digest.

| Query | Fixed search and per-cell reads | Adaptive search and packed row reads |
|---|---:|---:|
| Open path | 0.681 / 1.124 / 1.343 | 0.317 / 0.502 / 0.797 |
| Slab | 0.616 / 0.935 / 1.165 | 0.287 / 0.423 / 0.538 |
| One-block rise | 1.524 / 2.217 / 3.003 | 0.300 / 0.432 / 0.615 |
| Detour outside initial window | 0.732 / 1.401 / 1.645 | 0.573 / 0.800 / 0.917 |
| Longer path | 0.636 / 0.940 / 1.116 | 0.379 / 0.535 / 0.636 |
| Survey 2,048 cells | 0.336 / 0.462 / 0.594 | 0.316 / 0.473 / 0.614 |
| Survey 12,288 cells | 0.450 / 0.672 / 0.865 | 0.366 / 0.502 / 0.589 |
| Survey 65,536 cells | 0.821 / 1.198 / 1.505 | 0.587 / 0.855 / 1.003 |

The window change alone slowed the forced detour. The combined build recovered that cost in this scene. The smallest survey's tail did not improve. A second search still spends part of the shared expansion budget and can hit the limit sooner. The raw comparison includes separate window and column experiments. Set `TICKBRIDGE_QUERY_CONTROL` to another compatible native binary for paired trials. These local development controls are distinct from the versioned 2.0.0 baseline. Movement, chunk delivery and server load require running ticks and are measured separately.

The [release rerun](evidence/routes.json) added 12,800 requests against a later Rust control and the release build. For open and long direct paths the endpoints matched and the returned waypoints changed to a single destination. Other path and survey digests matched. For the long path the median fell from 0.387 to 0.285 ms. For the short open path the median barely changed (0.377 ms in both) and p99 rose from 0.797 to 1.258 ms. The slab median rose from 0.321 to 0.373 ms. The main reason to keep the direct route is the faster confirmed trip. The controls differ in more than one implementation detail.

### Reloading a changing world

In the [two-player stream test](evidence/stream.json), one player observed a block at home while a spectator made 160 round trips to alternating positions 384 blocks away in normal Vanilla 26.4.1 terrain. Every time, the traveller lost coverage, could not see the change remotely and detected exactly one change on returning. The anchor could not see the remote site. The initial reference was rejected for the other player and expired for its owner. No extra survey attempts were needed.

The traveller received 9,928 columns including 55 before sampling. The remaining 9,873 accumulated 149,711 µs inside `World::load` (15.16 µs per column, with integer microsecond truncation). This excludes network time, framing, inflation and unrelated lighting work. The traveller received 61.26 MiB of game traffic over the measured interval. The whole MCP process consumed 3.875 CPU seconds. Its sampled working set peaked at 14.30 MiB. The first and last 40 samples had medians of 13.50 and 14.27 MiB, with 14.27 MiB in the preceding window too. This covers one workload and sampling schedule. It cannot rule out every leak or transient peak.

### Keeping the client clock in step

A [long-run comparison](evidence/clock.json) exposed timer drift missed by short tests. With Tokio's `Delay`, the first 20 command workflows had medians of 407 and 406 ms in two Rust processes. The last 20 took 1,463 and 1,457 ms. Both JS processes stayed near 440 ms. A late timer wake shifted every subsequent tick, so the four-message budget eventually emptied even at 1.25 s between starts.

In a separate Tokio 1.55.0 probe, two tasks on a two-worker runtime each consumed the immediate first tick of a 50 ms interval, then timed 240 ticks. `Delay` took 14.96 s and [`Skip`](https://docs.rs/tokio/1.55.0/tokio/time/enum.MissedTickBehavior.html#variant.Skip) took 12.01 s. The socket now follows the original grid and skips missed slots. It issues no catch-up burst. The same 24 actual client ticks replenish a credit. The client clock does not measure server TPS. In the two final Rust runs, the clock recorded 2,502 and 2,500 ticks over 125.06 and 124.99 s. Neither spent a tick waiting for command credit.

### Studio on Paper

The [Studio comparison](evidence/studio.json) holds the Rust executable, lodge, JDK and Paper 26.3 build 277 fixed. In a separate checkout compare `block.getBlockData().getAsString().equals(data.getAsString())` (A) with `block.getBlockData().equals(data)` (B) in [`same`](../plugins/Studio/Studio.java). Run `node test/native-lodge.mjs 263 --repeat` on eight fresh servers in A B B A B A A B order. Each starts with one dual-player verification, two exports, three previews and 32 independent server samples. Each then applies and undoes the same 1,596-block plan 50 times. All 400 additional cycles verified the expected block count and the final cleared site.

Each cell gives p50 / p95 / p99 in ms over 200 repeats. `serverMicros` measures the plugin's execution and verification. The MCP column includes the wait for dispatch and the result.

| Phase | Server A | Server B | MCP A | MCP B |
|---|---:|---:|---:|---:|
| Apply | 5.409 / 15.194 / 37.005 | 3.159 / 12.870 / 17.086 | 49.062 / 56.457 / 74.458 | 49.975 / 56.735 / 71.204 |
| Undo | 5.918 / 17.495 / 30.321 | 3.172 / 12.392 / 20.325 | 51.012 / 59.611 / 78.875 | 49.830 / 55.948 / 71.360 |

Direct equality saved a median 2.25 ms of server work on apply and 2.75 ms on undo. The median round trip still took roughly one tick. Every first apply or undo on a new JVM exceeded 50 ms (56–153 ms across both variants). Even a warm direct apply reached 48.485 ms once. Reserve large edits for isolated workspaces. These timings do not establish a safe live-server budget.

### Batches and repeatable images

In the [native controls](evidence/measurements.json), each `batch` run checked 512 scenarios of 24 player-side predicates, then 64 replays. The earlier Rust builds took 1.786 and 0.838 ms at the median per scenario. The release took 0.816 and 0.533 ms. Replays overlapped (0.398–0.633 ms control and 0.392–0.647 ms release). The process working set ended at 20.8–24.9 MiB in the control and 10.8 MiB in the release. Both passed cancellation and partial progress checks.

The `render` runs alternated an earlier Rust control with the release in A B B A order. Each process produced 132 views across 12 fixed scenes. Each PNG and probe digest matched across runs. Total handler time was 3.85 and 3.83 s in the control, 1.21 and 1.38 s in the release. These checks cover multiple implementation and build changes together. The paired JS comparison above uses each driver's own renderer.

## How to read the measurements

- The sustained crossover, load per player count and project runs use fresh MCP processes in JS, Rust, Rust, JS order against the same Paper 26.3 build 277. The crossover and load tests share the same Observer build within each comparison. The development test uses each revision's own launcher and Observer. The root npm locks also differ. This compares two complete implementations.
- Measure from process launch through initialization, catalog and status. Join ends at playable spawn. Coverage ends when a 16 × 8 × 16 survey has no unknown cells, polling every 50 ms while incomplete in the sustained runs. Count actual game socket bytes with a loopback relay through 1.2 s after join and separately over the four-block snapshot series. The counts include background packets.
- A pilot issuing 100 surveys without pauses hit the baseline's `OVERLOADED` protection. Both sides now space the start of survey, view and model requests by 60 ms, path and comparison by 15 ms and paired reads by 30 ms. A second pilot sent `/labbalance` after each short walk until Paper disconnected the first JS player for spam. Both arms now leave 1,250 ms between command workflows. Pacing intervals stay outside each latency sample. Neither interrupted run enters the distributions. No server limits are changed. Status bursts and explicit overload tests stay separate.
- The [initial run](evidence/initial.json) used a fixed 50 ms read interval. The repeat sweeps the schedule across the 50 ms tick in 13 cycles over a minute, averaging 20 reads/s. A fixed phase can bias waits. Each load trial records 10 s of connected idle time after warming the preview, then 60 s of scheduled work. Alternate 10 cached and 10 Observer reads per second, plus one status and one 320 px preview. Each player walks for 300 ms once per second with alternating direction. Check displacement on Paper after every move. Scheduled latency includes any positive dispatch delay. Keep signed timer offsets separately. The [Paper tick probe](../fixtures/ticks/) samples tick duration at tick end. Count ticks by wall clock inside each window. Small deviations around 20 TPS can arise from the window boundaries.
- Working set and CPU are external process counters. The MCP and Paper processes are separate. A 5 s memory series can miss short peaks. CPU time has coarse resolution, especially during idle periods. JVM warmup, garbage collection, OS caches and local scheduling vary across runs. Repeated requests within one process are correlated.
- Token counts encode compact JSON with `o200k_base`. Count the tool name and arguments with structured content once. Separate input and output arrays have their own punctuation. The complete SDK result can also contain duplicate text. SDK measurements omit JSON-RPC envelopes. These estimates exclude image tokens, model instructions, retries outside the harness and client-specific context caching. No paid model calls are required.

The first process can be unusually slow. Each cell below shows launch / first join in ms from the two sustained series. The [40-process comparison](evidence/connections.json) above gives a better sense of the spread.

| Series | First JS | First Rust | Second Rust | Last JS |
|---|---:|---:|---:|---:|
| First | 9,332.9 / 12,867.2 | 38.1 / 211.6 | 22.8 / 187.9 | 707.5 / 1,369.0 |
| Repeat | 852.5 / 2,996.9 | 34.2 / 189.0 | 21.2 / 173.3 | 529.9 / 1,063.3 |

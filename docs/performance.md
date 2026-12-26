[Tickbridge](../README.md) / [Documentation](README.md) / Performance

# Performance measurements

For the new paired runs against the original 2.0.0 checkout, see [native performance](native-performance.md). This page preserves the historical measurements.

## 2.0 matched runs

The [numeric results](benchmark-v2.json) cover two runs on the same host. The second used the private workflow with `act` and a fresh source copy. Each run had exclusive use of the managed lab during measurement. The [verification index](verification.json) identifies the source fingerprint, test setup, target builds, raw result hashes and replay commands. Reproduce these historical measurements with `node test/load.mjs` from the 2.0 checkout and its matching lockfile. The [current lab setup](verification.md#api-compatibility) uses a more recent control with the same dependencies as the current JS driver. The shorter `--smoke` run checks instrumentation only.

The A/B harness extracts revision `ff0ca5cb9da2aebdb2917feedb784908d022ec91` with `git archive`. It checks dependency identity, compiles each revision's Observer separately and starts isolated Paper 26.3 build 277 processes. The launcher and tick meter are the same in both arms. One stdio server handles one or four bots. Eight bots use two four-player processes on both revisions to respect the older driver's player limit. The current service can also manage eight configured players in one process. Its admission budget is per MCP process.

Each revision runs twice in A, B, B, A order with 1, 4 and 8 bots per boot. After login and warm-up, each six-second interval schedules 120 reads across all players, half from Mineflayer's loaded chunks and half fresh from Paper. Every response must identify the known grass block. Six 300 ms walks each require a measured displacement on Paper in the expected direction. Each interval also renders six 720-pixel views. Time to effect includes the walk and the following server observation. One bad read, missed displacement reported as success or transport error fails the gate.

Each interval counts 138 measured MCP calls and the UTF-8 bytes of the SDK results, including the image data. Measurement excludes boot, warm-up, JSON-RPC envelope overhead and the separate overload exercise. The latter starts a three-second walk and 40 concurrent waits. It times status and cancellation, verifies cancellation of the walk and requires the new admission budget to reject excess work. With two cancellation samples per bot count per arm, the nearest-rank p95 is their maximum. This small sample should guide local investigation only.

`ServerTickEndEvent` supplies actual tick duration. Memory numbers are the sum of peak sampled MCP resident sets, including workers, and a separate Paper resident-set sample at interval end. These processes can share mapped pages. The table uses pooled p95 for reads and effects. The worker and raw timer columns retain the worst per-interval and per-process p95. See the JSON for repeated byte, tick and memory readings.

<!-- measured:start -->
All values are milliseconds. A is the 1.2 baseline and B is Tickbridge 2.0.

| Run | Bots | Effect p95 | Cache p95 | Fresh p95 | Cancel p95 | Dispatch p95 | Raw timer p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| local A | 1 | 402.44 | 2.00 | 70.67 | 2.26 | 0.85 | 16.04 |
| local A | 4 | 414.26 | 4.52 | 76.84 | 2.53 | 3.06 | 16.05 |
| local A | 8 | 513.22 | 1.64 | 40.36 | 3.33 | 1.34 | 16.05 |
| local B | 1 | 356.46 | 1.61 | 18.09 | 3.68 | 0.78 | 16.03 |
| local B | 4 | 361.92 | 1.76 | 18.31 | 2.56 | 1.15 | 16.02 |
| local B | 8 | 339.57 | 1.79 | 18.80 | 2.51 | 1.23 | 16.02 |
| ci A | 1 | 405.52 | 1.61 | 58.21 | 2.77 | 2.08 | 16.05 |
| ci A | 4 | 413.54 | 4.45 | 80.96 | 2.60 | 2.12 | 16.03 |
| ci A | 8 | 378.51 | 2.99 | 56.22 | 1.95 | 1.38 | 16.05 |
| ci B | 1 | 334.46 | 1.39 | 18.75 | 3.18 | 0.70 | 16.03 |
| ci B | 4 | 359.50 | 1.62 | 19.10 | 3.00 | 1.14 | 16.02 |
| ci B | 8 | 335.39 | 1.83 | 18.84 | 3.19 | 1.30 | 16.03 |
<!-- measured:end -->

### Local results

The matched run covered 1,440 known-block reads and 72 movements across both arms with zero observed false successes or errors. At 1, 4 and 8 bots respectively, time to verified movement changed from 402.44, 414.26, 513.22 ms to 356.46, 361.92, 339.57 ms at p95. Pooling 36 walks per revision across the three bot counts gives 414.26 ms for A and 359.18 ms for B, a 13.3% reduction. Status and cancellation remained responsive under saturation.

In the clean workflow, pooled movement p95 changed from 412.50 to 335.39 ms. The same 1,440 reads and 72 movements passed there. These are repeated measurements on the same host. Zero observed errors in these finite runs cannot prove that the underlying error rate is zero.

Each per-tier p95 is the maximum of only 12 observations. With eight bots, the median changed from 376.27 ms to 320.20 ms. One long observation can change the direction of the p95 comparison. The table retains each tier and both environments.

| Metric across the six local intervals per arm | Baseline | 2.0 |
| --- | ---: | ---: |
| MCP calls per interval | 138 | 138 |
| Mean total SDK reply bytes per interval | 639,642 | 677,097 |
| Mean of sampled peak MCP RSS, MiB | 341.33 | 370.16 |
| Mean of Paper RSS samples, MiB | 912.90 | 831.93 |
| Range of tick time p95, ms | 2.77–5.49 | 2.49–5.68 |
| Range of render request p95, ms | 38.77–52.87 | 61.13–98.84 |

The reply volume changed by 5.9% and the mean of sampled MCP peaks by 28.83 MiB. The rendering p95 figures exclude the first warm-up render. The decision to keep the worker prioritizes request handling while rendering. The effect measurements include concurrent rendering.

### Original short benchmark

For a separate sanity check, `node test/benchmark.mjs 263 final20` repeats the original probe. Its final run overlapped the private CI attach tests. The original measurements appear in [the baseline](../ROADMAP.md#baseline). Fresh consecutive inspections measured 55.44 ms p95 against 53.81 ms originally. Four serial reads measured 202.49 ms against 200.26 ms, and one batch measured 51.25 ms against 51.82 ms. Consecutive requests by the same player still encounter the per-tick admission rule. The matched load comparison above deliberately spaces fresh reads across the interval.

### Interpretation

The Paper Observer can answer a small inspection already on the main thread. A deferred slot per player handles an additional request in the same tick. This avoids an unconditional extra scheduler tick while retaining main-thread access. A bounded worker now owns the renderer and its registry. Copying a grid and maintaining that worker can increase memory use. Source, age, coverage and effect metadata increase reply size. Keeping Node.js, Mineflayer and the stdio boundary allows the same tests and applications to use both versions without an additional service or remote credentials.

An early diagnostic run failed when a render worker inherited Node's preload script and wrote to the main thread’s measurement file. The monitor now runs only on the main thread, writes a temporary file and renames it once complete. The harness requires thread ID zero, a distinct process ID per shard and at least 100 dispatch samples per interval. Only post-fix measurements are used in this comparison.

The raw Node `monitorEventLoopDelay` probe at 1 ms resolution exceeds the 10 ms guideline on this Windows machine. A separate ten-second Node 24.24.0 process with an idle event loop measured p50 15.16 ms and p95 16.63 ms over 885 samples. That timer includes OS wake-up time. The companion probe timestamps messages inside a worker when they are actually posted. The main thread records elapsed time on receipt using the same monotonic clock. It measures the delay in dispatching ready work during rendering. Both series are retained because a fast dispatch p95 cannot establish sub-10 ms timer precision. No timer or power settings were changed.

## Historical measurements

The biggest improvement came from grouping concurrent reads. On the local 26.3 server, four simultaneous inspections of one player completed in a median of **50.79 ms**. The same calls on the [1.0 baseline](https://github.com/Voxelstead/tickbridge/commit/98d0a6be723b9e806dea601868a3406ce0796b92) took **1,170.53 ms**. The result applies to that workload. A single authoritative read still waits for Paper to process a tick.

## Modeling and discovery in 1.2

The 1.2 lab advertised 31 tools. The full catalog measured 56,099 UTF-8 bytes over stdio. Compact mode reduced it to 24,963 bytes. With both Studio and the bundled suite enabled, the 33-tool compact catalog measured 26,397 bytes. The exact validators still run on the server.

The [Studio integration test](../test/studio.mjs) records the Paper time for preflight, placement and readback separately from MCP handler latency. The [material test](../test/palette.mjs) exercises each eligible default. The suite deliberately includes refusal paths and waits for chunks, so its aggregate percentiles mix distinct workloads. Server processing time excludes transport and subsequent Mineflayer synchronization.

## Live comparison of 1.0 and 1.1

The table shows median wall time in milliseconds over stdio on Windows, Node.js 24.24.0, JDK 25.0.1, and local offline Paper. Each column used a fresh flat world and the same client workload. The profiles ran separately. The [raw measurements](benchmarks.json) include every sample, p95, and mean response size.

| Operation | Samples per profile and version | 26.3 on 1.0 | 26.3 on 1.1 | 26.1.2 on 1.0 | 26.1.2 on 1.1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Four simultaneous `mc_inspect` calls | 5 | 1,170.53 | 50.79 | 1,164.71 | 50.53 |
| One `mc_inspect` | 18 | 47.14 | 48.64 | 46.64 | 49.31 |
| Open and close the example shop | 8 | 46.61 | 3.30 | 45.89 | 2.37 |
| Four separate block reads | 6 | 188.72 | 199.61 | 230.79 | 199.21 |
| One `mc_snapshot` for those four blocks | 6 | unavailable | 50.01 | unavailable | 49.07 |
| Read client state | 60 | 0.23 | 0.27 | 0.27 | 0.24 |
| Search item registry | 100 | 0.37 | 0.34 | 0.37 | 0.33 |

**What changed.** The previous observer ignored additional requests arriving in the same tick, and each client retried on its own timer. The new reader groups unsent work for one millisecond, deduplicates coordinates, and sends one batch at a time per player. Each caller gets its own ordered result. New work cannot consume a response from a batch that was already sent. One player can inspect up to 32 loaded cells within eight blocks in one batch.

Menu waits now subscribe to inventory updates before reading state. The previous loop slept for 40 ms between checks. After a container transfer or declined purchase, the managed lab also crosses a Paper observation boundary to let inventory corrections arrive.

Individual reads and state payloads have trade-offs. A single `mc_inspect` now includes an event cursor and generation. Its 26.3 median rose by 1.50 ms, while its p95 fell from 91.67 to 59.95 ms. When a caller needs only client data, `mc_observe` avoids the server round trip.

## Development workflow

- **Discovery.** The full 24-tool catalog was 44,326 UTF-8 bytes. `--compact` reduced it to 18,089 bytes with the same operations and runtime checks. Loading the optional example suite produced 25 tools and 18,710 bytes in compact mode. These are JSON byte counts. Model token counts depend on the tokenizer.
- **Startup.** Five local launches with compact discovery took 895, 871, 929, 936, and 917 ms before deferred driver loading. The final five took 359, 358, 338, 368, and 347 ms. Each measurement includes the MCP connection and first `tools/list`. The driver now loads during Java startup or on first use against an existing server.
- **Compilation.** The initial 26.3 plugin build took 3,071 ms and the unchanged rebuild took 397 ms. The corresponding 26.1.2 times were 3,100 and 383 ms. These are single-run observations. Cache hits verify the library, source, manifest, and output hashes.
- **Reuse.** In one parallel matrix run, checking inventory for two already connected players took 40.06 ms on 26.3 and 43.17 ms on 26.1.2. The persistence cases, which intentionally started Paper again, took 9.35 and 9.66 seconds. Use `reuse` only when sharing state is part of the test.

## Reproduce

Prepare both profiles, stop any running lab for the selected profile, and run these commands from the repository root.

```sh
node test/benchmark.mjs 263 current
node test/benchmark.mjs 261 current
node test/benchmark.mjs 263 compact --compact
node suite.mjs examples/suite.json --profile both --parallel
```

Benchmarks write `runtime/bench-<profile>-<label>.json`. For a baseline comparison, use a separate checkout of the linked commit, copy [the benchmark script](../test/benchmark.mjs) into its `test` directory, install its dependencies, and prepare its own profiles. The script detects whether the snapshot tool is available. Compare the same registry query, shop, and block positions. The local lab cannot predict throughput on a public server or with other plugins and network conditions.

For ongoing diagnostics, `mc_metrics` reports the last 128 handler durations per tool and lifetime counters for the current process. The byte count covers the structured result. The live benchmark additionally measures SDK dispatch, serialization, and transport time.

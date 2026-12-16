# Performance measurements

The biggest improvement came from grouping concurrent reads. On the local 26.3 server, four simultaneous inspections of one player completed in a median of **50.79 ms**. The same calls on the [1.0 baseline](https://github.com/Voxelstead/tickbridge/commit/98d0a6be723b9e806dea601868a3406ce0796b92) took **1,170.53 ms**. The result applies to that workload. A single authoritative read still waits for Paper to process a tick.

## Modeling and discovery in 1.2

The standard lab advertises 31 tools. The full catalog measured 56,099 UTF-8 bytes over stdio. Compact mode reduced it to 24,963 bytes. With both Studio and the bundled suite enabled, the 33-tool compact catalog measured 26,397 bytes. The exact validators still run on the server.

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

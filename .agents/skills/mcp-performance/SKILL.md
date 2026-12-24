---
name: mcp-performance
description: Diagnose Tickbridge end-to-end latency, backpressure, memory growth, caching or transport throughput.
---

# Find the limiting stage

Pick one reproducible workload and a target metric. Split elapsed time into queueing, decode and validation, dispatch, driver or Paper round trip, evidence wait, rendering, encoding and output drain. Correlate monotonic durations within each process. Keep wall time to verified effect separate. Compare idle and saturated runs with the same offered rate.

- **Rising tails with low CPU** — inspect queue depth, pending waits, blocked writers and lock scope across await. Check [Tokio](https://github.com/tokio-rs/tokio) task lifetimes. Use [Console](https://github.com/tokio-rs/console) in an instrumented local build only. Confirm results without instrumentation.
- **CPU or memory** — record allocations per call, retained bytes after drain, RSS and worker peaks. Profile release code with symbols via [flamegraph](https://github.com/flamegraph-rs/flamegraph) where supported or a platform profiler. Inspect repeated JSON trees, copies and base64 buffers before changing ownership. See [Rust Performance Book](https://nnethercote.github.io/perf-book/).
- **I/O** — measure encoded frame size, flush delays and round trips. Batch compatible reads only within freshness deadlines. Bound queued bytes as well as item count. Keep control messages responsive with a slow reader.
- **Repeated reads** — cache only with a measured hit rate and size limit. Key by permissions, profile, world/session generation and query as applicable. Invalidate on changes and retain age and coverage. Keep the write ledger independent.

Trace `native/server.rs` admission, `native/jobs.rs` workers and `native/client.rs` socket activity. Inspect `mc_status` with `metrics:true` and `mc_observe` with `fields:["metrics"]`. Replay overload with `test/scale.mjs`. Verify status and cancellation under load. Track `requestIdsRemaining` separately. Exhausting `native/ledger.rs` rejects every new write, including `mc_cancel`. Check protocol cancellation and normal stdin closure. Verify permits last through actual job completion and settle after failures. Distinguish cancellation requests from committed effects. Compare `src/evidence.mjs` on the JS path.

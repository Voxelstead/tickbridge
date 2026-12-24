---
name: mcp-benchmarking
description: Build reproducible Tickbridge comparisons for latency, throughput, memory, context cost and tool calls per verified task.
---

# Compare matched runs

Define a primary metric and acceptable regressions before measuring. Record revisions, lockfiles, release flags, host, CPU, OS, SDK, client, profile, fixture, seed, concurrency and process count. Keep cold start, warm-up, sustained load and overload separate. Alternate A/B/B/A on an idle host and repeat complete blocks. Retain sanitized raw samples.

1. **Offline** — replay fixed discovery, status, invalid input and large result fixtures. Measure encode/decode separately with [Criterion](https://github.com/bheisler/criterion.rs) if a Rust harness exists. Include end-to-end stdio with a controlled reader. Exclude fixture construction from timed loops.
2. **Agent task** — hold intent, model, tokenizer, client caching and initial state constant. Count discovery, argument corrections, calls, errors, retries and evidence through completion. Track tokens by direction, media, wire bytes and peak context separately. Divide total cost including failures by verified successes and report failures. With zero successes report the ratio undefined.
3. **Authorized live lab** — follow `docs/native-verification.md`. Reproduce 2.0.0 with `tools/baseline-2.mjs`. Match topology, workload and admission. Separate overload. Quick runs check instrumentation only.

Choose a replay under `test/` and check sustained comparisons with `tools/native-measurements.mjs`.

| Question | Replay | Check |
|---|---|---|
| Time through proof | `crossover.mjs --connections` or `--sustained` | Same destination on Paper, distance for timed moves, confirmed effect |
| Scaling | `scale.mjs --sustained` | Idle and simultaneous 1, 4 and 8 players across tick phases |
| World state | `native-queries.mjs`, `native-stream.mjs` | Path and palette digests, detour, evictions, coverage per player |
| Workflow | `development.mjs`, `native-batch.mjs` | Deployed bytes, inventory, sibling cancellation, replay |
| Server or Studio | `native-startup.mjs`, `native-lodge.mjs 263 --repeat` | Block change across restart, edit and undo time inside the server and through client sync |

Report scheduled versus achieved rate, verified tasks/s, CPU time, sampled process RSS and Paper memory separately, p50/p95/p99 with sample counts, timeouts, rejections and time to effect. Include queue delay from scheduled arrival. Report paired run deltas and spread. Flag tails dominated by a handful of samples. Historical SDK bytes exclude envelope overhead. Never mix them with wire bytes.

Reject false confirmations, unauthorized effects or lost cancellation regardless of speed. Report inconclusive results when variation masks the change.

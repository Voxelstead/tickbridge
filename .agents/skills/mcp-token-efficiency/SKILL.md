---
name: mcp-token-efficiency
description: Reduce Tickbridge schema, result and conversation tokens while preserving evidence and task success.
---

# Optimize the whole conversation

Use a fixed intent, client, model tokenizer and starting context. Compare cold discovery and a repeated task with cached definitions. Capture the catalog actually exposed by the host, arguments, descriptions fetched via `mc_describe`, errors, retries, evidence and final result. Separate cached and uncached input, generated tokens, image cost, UTF-8 bytes and round trips. Without a tokenizer report bytes as a proxy with the encoding. Avoid counting a cached catalog as new input unless the host resends it.

- Measure `native/catalog.rs` by mode and grant. Preserve discriminants, guards and bounded alternatives in `mc_scenario`. Run `test/codex.mjs` for actual tool discovery and `test/crossover.mjs` for replay costs. The JS driver alone offers `mc_describe` and `--compact`. Compare both JS catalogs through the same validation in `server.mjs`.
- Inspect what the client renders from `content` and `structuredContent`. Measure duplication at that boundary. Preserve negotiated schema and text-only client support. Return the requested snapshot sections or deltas first. Keep identity, freshness, coverage, effect and actionable errors. Request large media explicitly.
- For long lists bound items and encoded bytes. Scope opaque cursors to query, authorization and snapshot generation. Test empty, exact boundary, last, changed data and expired cursor. Surface truncation and recovery. A trace gap requires resync, never inferred history.

Replay a known action and an unfamiliar one. Compare total tokens per verified success, failure rate and calls. If compact mode saves S tokens up front and each extra lookup costs L, savings end when extra lookups cost at least S. Include repeat mistakes and wall time in the decision.

---
name: mcp-tool-design
description: Design or revise Tickbridge MCP tool boundaries, schemas, retries and multi-step workflows to reduce calls.
---

# Design from a verified outcome

Trace a realistic task from `docs/native.md` through `native/catalog.rs`, `native/server.rs` and the typed operation. For JS use `docs/agent.md`, `server.mjs` and `src/contracts.mjs`. Record the agent's inputs, next decision, grants, side effects and smallest observation proving success. Check whether an existing operation or output removes the extra call.

- Combine operations only when their inputs, authority, failure semantics and expected evidence fit one intent. Keep reads distinct from mutations. Keep status and cancellation independently reachable. Avoid open-ended command strings and arbitrary method dispatch.
- Prefer `mc_wait` with a bounded predicate over polling. Compare a bounded `mc_scenario` with separate calls for a known sequence. Preserve step indexes, completed effects, competing failures and unconfirmed actions. Earlier writes may persist. Split where an observation or user decision changes the next action.
- Specify a verb, precondition, discriminated arguments, units, limits, side effects, result and recovery. Check the granted native catalog and any affected compact and full JS catalogs. Reject unknown operations before side effects. Annotations never grant access.
- Keep the JSON-RPC id separate from the mutation `requestId`. Retry identical arguments with the same application ID only after reconciling uncertainty. For purchases preserve the order ID and receipt. Test duplicate in flight, mismatched reuse, stale session, denied grant and cancellation after dispatch.

Compare first-choice accuracy, calls through verification, retries, result size and completion rate on the same intents. Include an ambiguous request where no write should occur.

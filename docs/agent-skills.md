# Tickbridge development skills

Codex discovers the [repository skills](../.agents/skills/) from the checkout. Open the project in a trusted workspace. Use a matching task or name a skill with `$`. Start a fresh thread if an existing session still has an older list. No global installation, startup hook or project dependency is required. See [Codex discovery](https://developers.openai.com/codex/skills/).

## Local skills

| Skill | Decision | Evidence |
|---|---|---|
| `mcp-tool-design` | Combine or split player operations | Correct first choice, calls through verification, partial failures |
| `mcp-token-efficiency` | Compact discovery, pagination and result shape | Cold and warm conversation costs, including retries |
| `mcp-architecture` | Change a native component boundary | Ownership, lifetime, grants and parity with Node |
| `mcp-compatibility` | Change a transport, SDK or protocol contract | Client by revision matrix, negative cases and cancellation |
| `mcp-benchmarking` | Compare alternatives | Matched runs, latency distribution, memory and verified tasks |
| `mcp-performance` | Diagnose a regression | Queue, CPU, allocation, I/O and evidence timing |

For example, ask `$mcp-token-efficiency` to compare discovery modes for a walk with an unfamiliar predicate. Count schema lookups and evidence calls. Use `$mcp-benchmarking` if collecting comparative measurements.

## External sources and adaptations

The links pin the reviewed revisions. Each installed directory retains its upstream license. Entry points are adapted for Codex and this repository. Read the matching reference only when needed.

- [Ponytail](https://github.com/DietrichGebert/ponytail/tree/c01848810e995f356b91dfcf5d1d24fa8c5dda67/skills/ponytail) — `ponytail` uses full mode for the task. No session tracking, hook scripts or persistent mode changes.
- [Rust Skills](https://github.com/leonardomso/rust-skills/tree/0e94a9e517cb2539bfd30694f5d785f610c27374) — `rust-skills` includes all 268 rules and the Microsoft crosswalk. The large index lives in `INDEX.md`. Use `mem-` for memory, `coll-` for collections and `lint-` for lint policy.
- [Rewrite.rs](https://github.com/rewrite-rs/skills/tree/3401e9684565e101c8da6c196f66c01160f77c9a/skills) — focused Rust workflows below. Narrow descriptions, Codex cross-references and sequential review passes avoid broad activation and automatic delegation.
- [GitLab MCP Creator](https://gitlab.com/gitlab-org/ai/skills/-/tree/85f479ea5516e058ec82b56715ca81edd64ac150/skills/mcp-creator) — `mcp-creator` for rmcp integration. All seven references are included. Examples target an older protocol. Check [version compatibility](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) and the [selected SDK](https://github.com/modelcontextprotocol/rust-sdk) before implementing.
- The [MCP development guide](https://modelcontextprotocol.io/docs/develop/build-with-agent-skills) points to [Anthropic's reference plugin](https://github.com/anthropics/claude-plugins-official/tree/c9308d8f85c0dd11919e9c9620743e5246980241/plugins/mcp-server-dev). `build-mcp-server` is adapted for primitive and deployment choices. It retains five design references and omits the full Claude documentation download, unrelated scaffolds, widgets and bundle packaging.

| Rust skills | Use |
|---|---|
| `rust-performance`, `ownership-not-clone` | Profile hot paths, allocations and ownership transfers |
| `async-rust`, `rust-concurrency` | Futures, cancellation, channels, locks and contention |
| `rust-api-design`, `rust-errors`, `rust-serde` | API contracts, error propagation and typed input validation |
| `rust-testing`, `rust-code-review` | Differential tests, review against requirements and repository lints |
| `rust-observability` | Tracing, metric cardinality and redaction |
| `rust-supply-chain`, `unsafe-rust` | Dependency risk or unsafe invariants when relevant |

The [experimental Codex patterns](https://github.com/pproenca/dot-skills/tree/cf93c57cac89d6fc3e4194686000411567f5caf3/skills/.experimental/openai-codex-rust-patterns) cite a May 2026 Codex snapshot. Their broad Rust trigger, TUI and workspace conventions overlap the focused skills or fall outside this server. The MCP specification repository's SEP drafting and issue search skills serve specification maintainers. Additional general Rust and MCP packs would duplicate existing coverage.

## Checks and maintenance

The skills link to Tokio, Console, Criterion, flamegraph, the Rust Performance Book, Inspector and MCP conformance tooling. These are optional references. Use the [native verification guide](native-verification.md) for formatting, [Clippy](https://github.com/rust-lang/rust-clippy) and tests. Inspect dependency features and build scripts before adding crates. Treat commands in examples as illustrative, particularly package downloads and client registration.

To update, compare pinned sources, review changed text, licenses and files, then reapply the local scope and version adjustments. Keep executable installers and hooks outside the skill tree. Validate each directory with Skill Creator's `quick_validate.py`. In Codex app-server use `skills/list` with the repository cwd and `forceReload`. Compare enabled repository names against the directories and check errors. Discovery does not measure model selection accuracy or runtime performance.

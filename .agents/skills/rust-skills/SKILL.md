---
name: rust-skills
description: Look up idiomatic Rust rules for general implementation, refactoring, collections, memory, lint or Cargo questions outside a narrower skill.
license: MIT
---

# Rust Skills

Choose the closest row. Search [INDEX.md](INDEX.md) for the relevant prefix or identifier. Read only the rule files that affect this decision. Check the actual MSRV, feature set and repository conventions before applying examples. For review findings give the specific risk, location and fix. See [source notes](references/pragmatic-rust-guidelines.md) for Microsoft guidance.

## Task → categories

| Task | Categories |
|------|-----------|
| New function | `own-`, `err-`, `name-`, `pat-` |
| New struct or public API | `api-`, `type-`, `trait-`, `conv-`, `doc-` |
| Error handling | `err-`, `api-`, `pat-` |
| Borrow-checker or lifetime errors | `own-`, `closure-` |
| Async code | `async-`, `own-` |
| Threads, locks, atomics | `conc-`, `own-`, `async-` |
| Unsafe code or FFI | `unsafe-`, `type-`, `test-` |
| Conversions and parsing | `conv-`, `api-` |
| Serialization (serde) | `serde-`, `type-`, `api-` |
| Numeric / arithmetic | `num-`, `type-` |
| Macros / code generation | `macro-` |
| Closures / callbacks | `closure-`, `type-` |
| Collections | `coll-`, `mem-`, `perf-` |
| Logging / observability | `obs-`, `err-` |
| Tests and benchmarks | `test-`, `perf-` |
| Memory use | `mem-`, `own-`, `perf-` |
| Performance tuning | `perf-`, `opt-`, `mem-` |
| Cargo.toml, workspace, CI setup | `proj-`, `lint-`, `opt-`, `perf-release-profile` |
| Code review | every category the code touches, then `anti-` |

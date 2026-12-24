---
name: mcp-creator
description: Implement or integrate native Rust rmcp handlers, routers, transports and tests once the server contract is chosen.
license: MIT
---

# MCP Server Creator

Adapted from GitLab for Codex. Treat the seven references as examples from the 2025-11-25 generation. Follow the [selected specification](https://modelcontextprotocol.io/specification/latest) and [Rust SDK](https://github.com/modelcontextprotocol/rust-sdk) for the version in Cargo.lock. Confirm macro signatures, feature gates and error types against that release. Use `$mcp-compatibility` for wire changes.

1. Infer the tool contract, authorization and evidence from server.mjs and its tests. Reuse local stdio. Consult the design reference only for new capabilities.
2. Select only required rmcp features and dependencies. Keep handler input typed and validate at the boundary. Map business failures to actionable tool errors and protocol faults to the appropriate JSON-RPC errors. Keep diagnostics on stderr.
3. Exercise handlers directly, then through an in-memory transport and the built stdio binary. Check the actual target client when in scope. Use authorized local fixtures and version-matched tools. Example installation, registration and publishing commands require separate task scope.
4. Use hardening and review checklists for release review. Verify assumptions about sessions and capabilities against the target revision.

## Reference files

- [references/protocol-fundamentals.md](references/protocol-fundamentals.md) — architecture, lifecycle, JSON-RPC, primitives, transports
- [references/server-design-patterns.md](references/server-design-patterns.md) — instructions, tool descriptions, naming
- [references/rmcp-implementation.md](references/rmcp-implementation.md) — SDK install, macros, complete examples, error handling
- [references/project-and-integration.md](references/project-and-integration.md) — layout, reference implementations, tool config
- [references/testing-strategies.md](references/testing-strategies.md) — unit, integration, Inspector, conformance
- [references/production-hardening.md](references/production-hardening.md) — security, logging, performance, versioning
- [references/review-checklist.md](references/review-checklist.md) — full quality review criteria

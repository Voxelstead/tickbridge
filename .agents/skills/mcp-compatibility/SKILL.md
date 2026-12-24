---
name: mcp-compatibility
description: Check Tickbridge JSON-RPC, protocol revisions, client capabilities and stdio or Streamable HTTP interoperability.
---

# Verify one client and revision at a time

Record client build, transport, SDK release/features, protocol revision, capabilities, mode and catalog. Use [specification](https://modelcontextprotocol.io/specification/latest), [schemas](https://github.com/modelcontextprotocol/modelcontextprotocol) and [rmcp](https://github.com/modelcontextprotocol/rust-sdk) for the actual versions. Never infer support from the latest SDK README.

- [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) uses initialize, version/capability negotiation and initialized notification.
- [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) carries version and client capabilities per request and supports `server/discover`. Exercise supported, unsupported and absent optional features. Keep draft extensions opt-in. Recheck the latest release when updating.
- For local stdio test newline framing, split and coalesced reads, stderr isolation, cancellation, EOF and child shutdown. For explicitly targeted HTTP verify the revision's required headers, Origin checks, authentication, disconnects, streaming and any supported resumption. Never silently expose local lab controls.

Use `node test/native-stdio.mjs` after a release build for raw framing and both revisions. Add `--schemas` with the locked JS dependencies to check the published response and tool schemas. Check the JS SDK with `node tools/check-mcp.mjs --native --attach examples/native-attach.json`. Exercise a real isolated Codex session with `node test/codex.mjs`. Test negotiated catalogs, `tools/list`, `tools/call`, resources, prompts, invalid params, out-of-order replies and notifications. Separate protocol errors from tool failures and unconfirmed world effects. Bound input without leaking private data.

Run applicable [conformance](https://github.com/modelcontextprotocol/conformance) cases and inspect a local target with [Inspector](https://github.com/modelcontextprotocol/inspector) when supported. Verify in requested clients from `docs/clients.md`. Record passed, failed and untested cells separately. A simulated transcript alone cannot establish real client support.

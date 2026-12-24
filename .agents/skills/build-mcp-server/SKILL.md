---
name: build-mcp-server
description: Choose an MCP deployment model or primitive when requirements change, especially remote access, prompts, resources or elicitation.
---

# Build an MCP Server

Adapted for Tickbridge from Anthropic mcp-server-dev. Determine the consumer, trust boundary, required local access and host capabilities from the request and existing project. Ask only about decisions that remain material. Local player control and managed Paper are host-bound, so retain stdio unless deployment requirements change.

- For remote access evaluate Streamable HTTP, identity, per-request grants and network exposure. See [auth](references/auth.md) and check the target specification before selecting a flow.
- For read-only context or templates inspect [resources and prompts](references/resources-and-prompts.md). For optional mid-call input see [elicitation](references/elicitation.md) and require a fallback for unsupported clients.
- Check [server capabilities](references/server-capabilities.md) against the negotiated revision. Claude examples describe one host. Use the actual target client for verification.
- Route native Rust setup to `$mcp-creator`. For existing Tickbridge tool boundaries prefer `$mcp-tool-design`. The following counts are heuristics. Require task-level evidence before changing the catalog.

## Pick a tool-design pattern

Tickbridge exposes tools. How you carve them matters more than most people expect — tool schemas land directly in Claude's context window.

### Pattern A: One tool per action (small surface)

When the action space is small (< ~15 operations), give each a dedicated tool with a tight description and schema.

```
create_issue    — Create a new issue. Params: title, body, labels[]
update_issue    — Update an existing issue. Params: id, title?, body?, state?
search_issues   — Search issues by query string. Params: query, limit?
add_comment     — Add a comment to an issue. Params: issue_id, body
```

**Why it works:** Claude reads the tool list once and knows exactly what's possible. No discovery round-trips. Each tool's schema validates inputs precisely.

**Especially good when** one or more tools ship an interactive widget (MCP app) — each widget binds naturally to one tool.

### Pattern B: Search + execute (large surface)

When wrapping a large API (dozens to hundreds of endpoints), listing every operation as a tool floods the context window and degrades model performance. Instead, expose **two** tools:

```
search_actions  — Given a natural-language intent, return matching actions
                  with their IDs, descriptions, and parameter schemas.
execute_action  — Run an action by ID with a params object.
```

The server holds the full catalog internally. Claude searches, picks, executes. Context stays lean.

**Hybrid:** Promote the 3–5 most-used actions to dedicated tools, keep the long tail behind search/execute.

→ See `references/tool-design.md` for schema examples and description-writing guidance.

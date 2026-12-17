[Tickbridge](../README.md) / [Documentation](README.md) / MCP clients

# Connect your MCP client

Tickbridge uses **local stdio**. Your client starts a Node process and exchanges MCP messages with it. You do not need an API key, browser port or Tickbridge account. A client that accepts only HTTP or SSE URLs cannot start this server directly.

[Claude Code](#claude-code) · [Claude Desktop](#claude-desktop) · [Codex](#codex) · [Cursor](#cursor) · [Gemini CLI](#gemini-cli) · [GitHub Copilot](#github-copilot-in-vs-code) · [Other clients](#other-mcp-clients)

## Let your agent set it up

If your coding agent can run commands and edit local settings, paste the [two-line setup prompt](../README.md#paste-this-into-your-agent) into its chat. The full prompt authorizes the agent to record your [Minecraft EULA](https://www.minecraft.net/en-us/eula) acceptance for the local test lab and prepare Paper 26.3. Setup ends with a read-only MCP connection check. Choose the MCP-only prompt to skip the EULA and Paper. The instructions below are for manual setup.

## Before you paste

1. [Install the driver](getting-started.md#install-the-drivers). For a managed lab set `JAVA_HOME` to JDK 25. Run the command for your client **inside the Tickbridge checkout**, on the machine that runs the client.
2. Copy the printed configuration. The [helper](../tools/mcp-config.mjs) only writes to stdout. It resolves your current Node executable, the absolute path to `server.mjs` and `JAVA_HOME` if set. The default arguments select Paper 26.3 and compact tool descriptions.
3. For an empty settings file, paste the complete output. For an existing file, merge the `tickbridge` entry under its existing parent. Preserve the other servers. Keep absolute paths and local settings out of version control.
4. Save, reload the client, review its trust prompt and [test the connection](#check-the-connection). You can inspect `mc_status` before preparing Paper. For the shop, [prepare the lab](getting-started.md#prepare-both-paper-profiles) first.

For Paper 26.1.2 append `--profile 261` to the generator command. Run `node tools/mcp-config.mjs --help` to list the supported output formats.

## Claude Code

```sh
node tools/mcp-config.mjs claude
```

Merge the generated `mcpServers.tickbridge` entry into `.mcp.json` in the project where you use Claude Code. Review the project server when Claude asks, then open `/mcp` to check its status. The repository's [CLAUDE.md](../CLAUDE.md) imports the shared [agent instructions](../AGENTS.md).

For a local registration that avoids a shared project file, use the Claude CLI from the project directory instead. Substitute the absolute paths printed by the helper. [Claude Code MCP reference](https://code.claude.com/docs/en/mcp).

```sh
claude mcp add --env "JAVA_HOME=C:/Program Files/Java/jdk-25" --transport stdio --scope local tickbridge -- node "C:/dev/tickbridge/server.mjs" --profile 263 --compact
```

## Claude Desktop

```sh
node tools/mcp-config.mjs claude
```

Open the desktop app's developer settings and edit `claude_desktop_config.json`. Merge the `tickbridge` entry under `mcpServers`, fully quit the app and reopen it. The [MCP local server guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers) shows the configuration editor and platform-specific file locations.

If you only have a chat window and no terminal access, a local operator needs to do this installation. A chat prompt alone cannot register the server.

## Codex

```sh
node tools/mcp-config.mjs codex
```

Paste the TOML into `~/.codex/config.toml` or the trusted project's `.codex/config.toml`. If a `[mcp_servers.tickbridge]` section exists, update it in place. Reload Codex. With the CLI, `codex mcp get tickbridge` shows the parsed configuration. [Codex MCP reference](https://developers.openai.com/codex/mcp/).

<details>
<summary>Example TOML with sample Windows paths</summary>

```toml
[mcp_servers.tickbridge]
command = "node"
args = ["C:/dev/tickbridge/server.mjs", "--profile", "263", "--compact"]
tool_timeout_sec = 180

[mcp_servers.tickbridge.env]
JAVA_HOME = "C:/Program Files/Java/jdk-25"
```

</details>

## Cursor

```sh
node tools/mcp-config.mjs cursor
```

Use `.cursor/mcp.json` in the project or `~/.cursor/mcp.json` for your account. Merge `mcpServers.tickbridge` and enable the server in the editor. [Cursor MCP configuration](https://cursor.com/docs/context/mcp).

## Gemini CLI

```sh
node tools/mcp-config.mjs gemini
```

Merge `mcpServers.tickbridge` into your Gemini CLI `settings.json`. Use `~/.gemini/settings.json` for user settings or `.gemini/settings.json` for the project. Restart the CLI and inspect the available MCP tools. [Gemini CLI MCP reference](https://geminicli.com/docs/tools/mcp-server/).

## GitHub Copilot in VS Code

Use the generator that matches the parent key in your settings. The files are different. [VS Code configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration).

| Destination | Parent key | Command |
| --- | --- | --- |
| Copilot user `~/.copilot/mcp-config.json` or workspace `.mcp.json` | `mcpServers` | `node tools/mcp-config.mjs copilot` |
| Editor-managed `.vscode/mcp.json` or profile `mcp.json` | `servers` | `node tools/mcp-config.mjs vscode` |

If `COPILOT_HOME` is set, the user file lives there. Configure one destination to avoid duplicate registrations. Start the server and enable its tools for the agent session.

## Other MCP clients

```sh
node tools/mcp-config.mjs stdio
```

Use the printed `command`, `args` and `env` as the local process definition. Name it `tickbridge` and choose `stdio`. If your client expects an `mcpServers` object, use `node tools/mcp-config.mjs json`. The [sample JSON](../examples/mcp.json) shows that shape with example paths. Allow 180 seconds for server startup calls if the client exposes a tool timeout.

For a plugin-free server replace the arguments after `server.mjs` with `"--attach", "/absolute/path/to/attach.json", "--compact"`. [Choose the allowed actions](getting-started.md#join-an-existing-server) before connecting. For the building lab add `"--studio", "--static-plot"` to a managed profile.

## Check the connection

Paste this into your agent's chat. This check is read-only.

```text
Find the Tickbridge MCP tools and call mc_status with {}.
Report the mode, profile, protocol, player names, grants and readiness.
Tell me if Paper is prepared. Do not start a world or join a server.
```

To check the generated launch settings separately from the app, run `node tools/check-mcp.mjs 263` in the checkout. This read-only test starts a temporary MCP process and closes it after discovery. A passing result verifies the launch settings. The chat check above confirms the app loaded them.

A fresh default installation should report `mode: lab`, `profile: "263"`, protocol `777` and the players `LabAlice` and `LabBob`. A stopped Paper process is normal. Once the client can call `mc_status`, setup is complete.

| Symptom | Check |
| --- | --- |
| The client asks for a URL | Look for a local command or stdio option. Do not enter a Minecraft game port. |
| No tools after reload | Check the parent key, absolute paths and trust prompt. The client must be able to run Node on the machine containing the checkout. |
| `mc_status` works but Paper will not start | Run `node cli.mjs doctor --profile 263`. Check the JDK, preparation status and [startup errors](troubleshooting.md). |
| Tools have a prefix | Match the tool name by its `mc_` suffix. Some clients include the server name in the displayed tool ID. |

The examples were checked with the MCP SDK against a real stdio server. The Codex CLI also parsed the generated TOML. The individual desktop applications and their permission dialogs were not part of this test.

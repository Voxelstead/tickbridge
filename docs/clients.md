[Tickbridge](../README.md) / [Documentation](README.md) / MCP clients

# Connect your MCP client

Tickbridge uses **local stdio**. Your MCP client starts the executable and exchanges messages through standard input and output. A client that accepts only HTTP or SSE URLs requires a separate bridge.

## Native setup

Start with the [setup prompt](../README.md#paste-this-into-your-agent) or use the [manual instructions](../README.md#native-quick-start). Check `mc_status` before joining a game. No Paper setup or EULA decision is needed for an offline preview.

If you have Node.js 24, print the native entry from the repository root. Set `CLIENT` to the name in the table. Use `--lab FILE` for a prepared Paper run or `--target FILE` for an Observer target in place of `--attach attach.local.json`.

```sh
node tools/mcp-config.mjs CLIENT --native --attach attach.local.json
```

| Client | `CLIENT` | Destination |
| --- | --- | --- |
| [Codex](#codex) | `codex` | `~/.codex/config.toml` or trusted project settings |
| [Claude Code](#claude-code) | `claude` | Project `.mcp.json` |
| [Claude Desktop](#claude-desktop) | `claude` | `claude_desktop_config.json` |
| [Cursor](#cursor) | `cursor` | `.cursor/mcp.json` |
| [Gemini CLI](#gemini-cli) | `gemini` | `.gemini/settings.json` |
| [VS Code](#github-copilot-in-vs-code) | `vscode` | `.vscode/mcp.json` |
| [Other clients](#other-mcp-clients) | `stdio` | Client's local command and arguments |

Merge only the native entry, reload and [check the connection](#check-the-connection). For a [managed Paper lab](../README.md#optional-paper-lab), read the Minecraft EULA before authorizing preparation.

## JavaScript setup

The commands below start the JS driver with Node.js. Use this path for features such as Microsoft login or Mineflayer-specific actions. The examples default to a managed Paper profile. For an existing server, follow [the JS attach guide](getting-started.md#join-an-existing-server) and use those arguments instead.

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
Report the driver, mode, version, player names, grants and connection state.
If a lab is configured, include its readiness. Do not start a world or join a server.
```

With the [native example](../examples/native-attach.json) expect `driver: native`, `mode: attach`, version `26.4.1` and two disconnected players. With the default JS lab expect `mode: lab`, profile `263` and protocol `777`. A stopped lab is normal.

To check the launch settings separately from the app, install the locked SDK with `npm ci --ignore-scripts`. For native attach run `node tools/check-mcp.mjs --native --attach attach.local.json`. For the default JS lab run `node tools/check-mcp.mjs 263`. Each probe starts a temporary MCP process and closes it after discovery. The chat check above confirms the app loaded the entry.

| Symptom | Check |
| --- | --- |
| The client asks for a URL | Look for a local command or stdio option. Do not enter a Minecraft game port. |
| No tools after reload | Check the parent key, absolute paths and trust prompt. The client must be able to run the selected executable on this machine. |
| `mc_status` works but Paper will not start | Run `node cli.mjs doctor --profile 263`. Check the JDK, preparation status and [startup errors](troubleshooting.md). |
| Tools have a prefix | Match the tool name by its `mc_` suffix. Some clients include the server name in the displayed tool ID. |

See the [verification record](native-verification.md) for the tested SDKs, Codex and Inspector. Generating settings for an editor does not exercise its permission dialogs.

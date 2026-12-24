<h1 align="center">
  <img src="docs/assets/tickbridge.svg" width="100%" alt="Tickbridge by Voxelstead — Minecraft Java MCP server">
</h1>

<p align="center">
  <a href="#paste-this-into-your-agent"><strong>Quick setup</strong></a> ·
  <a href="#native-quick-start">Manual setup</a> ·
  <a href="#connect-to-a-world">Join a server</a> ·
  <a href="#example-requests">Examples</a> ·
  <a href="#compatibility">Compatibility</a> ·
  <a href="docs/README.md">Docs</a>
</p>

**Give your AI agent a player in Minecraft Java Edition.** Ask it to map a cave, plan a build, navigate a world or test a multiplayer interaction. Tickbridge connects a [Model Context Protocol](https://modelcontextprotocol.io/) client to Minecraft and returns what the players actually observed.

Your MCP client starts Tickbridge on your machine. One native Rust process can run up to eight players, each with its own view of the world. **You can try it without a game server.** Joining a compatible local server needs no Tickbridge plugin.

## Paste this into your agent

Use a coding agent with terminal access on the machine that runs your MCP client.

```text
Clone https://github.com/Voxelstead/tickbridge or reuse my checkout.
Follow AGENTS.md to install the native MCP server in this client.
Copy examples/native-attach.json to attach.local.json unless it already exists.
Use that private copy. Check mc_status without joining a game.
Leave my other MCP servers and Minecraft settings unchanged.
```

Reload the MCP client if prompted. Then try this first task, even if you don't have Minecraft installed.

```text
Use Tickbridge to make a hollow 3×3×3 stone cube for LabAlice with mc_model.
Show an isometric preview with mc_view and tell me how many blocks it needs.
Stay offline.
```

Expect **26 stone blocks** and one empty cell in the center. A client with image support can display the preview. If this works, [connect to a world](#connect-to-a-world) when you're ready.

## Choose a setup

| I want to… | Start here | What I need |
| --- | --- | --- |
| Preview a design or explore block states | [Native quick start](#native-quick-start) | The Rust executable and a local MCP client |
| Play or test on a server I already run | [Connect to a world](#connect-to-a-world) | An authorized local Java server in offline mode |
| Use Microsoft login, older releases or Mineflayer actions | [JavaScript driver](docs/getting-started.md#install-the-drivers) | Node.js 24 and a compatible driver |
| Build models in Blockbench or check resource packs | [Modeling](docs/modeling.md) · [Client checks](docs/verification.md#resource-packs-and-client-evidence) | The JS tools. Real client captures require a licensed installation |
| Launch an isolated plugin test server | [Optional Paper lab](#optional-paper-lab) | Node.js 24 for preparation, JDK 25 and EULA acceptance |

## Native quick start

For manual setup, install [Rust](https://www.rust-lang.org/tools/install) 1.88 or later and a linker for your platform. Building from source needs no Node.js or JDK. If you already have the executable and the example settings, skip the build and use the executable's path below.

```sh
git clone https://github.com/Voxelstead/tickbridge.git
cd tickbridge
cargo build --release --locked
```

Copy the example into a private file and check it. Keep an existing `attach.local.json` if you've already configured one.

**Windows PowerShell**

```powershell
if (!(Test-Path attach.local.json)) { Copy-Item examples/native-attach.json attach.local.json }
.\target\release\tickbridge.exe --check attach.local.json
```

**Linux or macOS**

```sh
[ -e attach.local.json ] || cp examples/native-attach.json attach.local.json
./target/release/tickbridge --check attach.local.json
```

Look for `"ok":true`, `"mode":"attach"` and two disconnected players. This checks local settings. It makes no connection to Minecraft.

## Client setup

Use a client that can launch a **local stdio** MCP server, such as Codex, Claude Code, Claude Desktop, Cursor, Gemini CLI or VS Code. Set the command to the executable's absolute path. Pass `--attach` and the absolute path to the copied JSON file as two separate arguments.

**With Node.js 24** you can print a ready-to-paste entry from the checkout. This helper needs no npm install.

```sh
node tools/mcp-config.mjs codex --native --attach attach.local.json
```

Replace `codex` with `claude`, `cursor`, `gemini`, `copilot`, `vscode` or `stdio`. Add `--binary FILE` if you moved the executable. Merge only the `tickbridge` entry into your [client settings](docs/clients.md).

<details>
<summary>Without Node.js · Codex TOML and MCP JSON examples</summary>

Replace both sample paths. For Codex use `~/.codex/config.toml` or the trusted project's `.codex/config.toml`. On Windows include `.exe`.

```toml
[mcp_servers.tickbridge]
command = "C:/dev/tickbridge/target/release/tickbridge.exe"
args = ["--attach", "C:/dev/tickbridge/attach.local.json"]
tool_timeout_sec = 180
```

For clients using `mcpServers`, such as Claude Desktop or Cursor, use this structure.

```json
{
  "mcpServers": {
    "tickbridge": {
      "command": "/home/alex/tickbridge/target/release/tickbridge",
      "args": ["--attach", "/home/alex/tickbridge/attach.local.json"]
    }
  }
}
```

</details>

Reload your client and ask it to call `mc_status`. If a terminal appears idle when you run `--attach` by hand, Tickbridge is waiting for MCP messages. Use `--check` for a standalone check.

## Connect to a world

1. Start a Java Edition test server you control. The native driver requires offline authentication and a literal loopback address. **Keep offline servers bound to loopback.** For a remote server or Microsoft login, use the [JS connection guide](docs/getting-started.md#join-an-existing-server).
2. Edit your private copy of [the example](examples/native-attach.json), `attach.local.json`, to match the server's port, game version and test player names. Run the executable with `--versions` to see supported client releases.
3. Restart Tickbridge through your MCP client. Ask for `mc_status` to confirm the version and permissions, then try the request below.

This example connects to a 26.4.1 test server on the default port.

```json
{
  "host": "127.0.0.1",
  "port": 25565,
  "auth": "offline",
  "version": "26.4.1",
  "players": ["LabAlice", "LabBob"],
  "allow": [],
  "commands": []
}
```

```text
Join as LabAlice. Report the dimension, position and inventory.
Map the loaded area around me, mark any unknown blocks and disconnect.
Do not move, use items or issue commands.
```

Empty grants allow joining, observing and leaving. To let a player move, set `"allow": ["move"]` and reload. Grant other actions individually and list commands by exact text. Only the operator can change [permissions](docs/native.md#pick-the-authority-boundary). Keep local settings and credentials out of Git.

## Example requests

| Goal | Ask your agent |
| --- | --- |
| Scout a site | “Survey a 16 × 8 × 16 area around LabAlice. Show a height map and flag unloaded cells before recommending a building site.” |
| Plan a route | “Find a path to the entrance using loaded terrain. Show the waypoints and stop before moving.” |
| Test multiplayer | “Join LabAlice and LabBob together. Check that both reached the Overworld, compare what they see at spawn and disconnect both.” |
| Check a build | “Compare this wall with the previous survey. List missing or changed blocks and distinguish them from unknown cells.” |
| Inspect a menu | “Show the open menu and identify the slot by title, item and description. Do not click anything.” |

The agent can group steps with `mc_scenario`, wait for a specific condition with `mc_wait` and compare snapshots with `mc_compare`. Ask for the source of each observation. A sent command alone cannot prove a change. See [verified workflows](docs/native.md#work-in-verified-steps) for retries, cancellation and partial results.

### Inspect a build

<p align="center">
  <img src="docs/assets/native-iso.png" width="41%" alt="Isometric view of the example lodge with a pitched roof and tower">
  <img src="docs/assets/native-slice.png" width="55%" alt="Section through the same lodge showing the interior block layout">
</p>

Both are schematic previews of the same [1,596-block lodge](examples/lodge.json). Use `mc_model` to plan, `mc_view` to inspect a slice or a camera angle, then compare the plan with a live survey. A preview makes no world edits.

[Import or export schematics](docs/native.md#plan-inspect-and-build) · [Build and undo the lodge](docs/native.md#build-the-example-lodge) · [Check resource packs in a real client](docs/verification.md#resource-packs-and-client-evidence)

## Compatibility

**Tickbridge 3.0.0 is a development build.** The [test matrix](docs/native-verification.md) lists the exact versions, checks and limitations. A successful login covers less than a full gameplay test.

| Target | Verified scope |
| --- | --- |
| Vanilla Java Edition | 21 native releases from 1.20.5 through 26.4.1. The JS driver also covers selected older releases back to 1.8.8. |
| Paper, Spigot, Purpur | Player connections and restart tests. Optional Paper integrations add independent observations and managed worlds. |
| Fabric, Forge, NeoForge, Minestom | Connections on 1.21.11. Loader tests use a server mod. Required client mods need a compatible game client. |
| Folia and Pumpkin | Native gameplay on Folia 1.21.11 and Pumpkin 26.4. Paper-only plugins stay off Folia. |
| Velocity, BungeeCord, ViaVersion | Backend changes through both proxies and a separate translated connection from 26.1.2 to 1.21.11. |

### Optional Paper lab

Choose this when you need to deploy a plugin, check server-side inventory or edit and undo a build in an isolated world. The lab adds lifecycle controls, logs and independent server observations. It uses a full JDK 25 and Node.js 24 for preparation.

<details>
<summary>Prepare a test world with an agent</summary>

First read the [Minecraft EULA](https://www.minecraft.net/en-us/eula). Only paste the following if you accept it and authorize recording that acceptance for this lab.

```text
Use AGENTS.md to prepare the local Tickbridge Paper 26.3 lab with the native driver.
I accept the Minecraft EULA for this isolated lab and authorize recording it locally.
Keep my other MCP entries. Check mc_status and leave Paper stopped.
```

Preparation briefly starts Paper. Use a separate MCP entry if you also have an existing `--attach` setup. The [manual lab guide](docs/native.md#run-a-paper-development-cycle) covers profiles, configuration and startup.

</details>

[Deploy your own plugin](docs/getting-started.md#test-your-own-plugin) · [Test a purchase](docs/native.md#verify-related-facts-together) · [Run the same suite on two versions](docs/suites.md)

## Troubleshooting

| Symptom | First check |
| --- | --- |
| No Tickbridge tools appear | Check both absolute paths, run `--check` and reload your MCP client. The client must support local stdio. |
| Status works but a player cannot join | Check that the game server is ready, the port and release match, and the authentication mode fits the chosen driver. |
| An action is missing or denied | Inspect `mc_status` for the active mode and grants. Enable only the capability you need in the private settings. |
| A survey has gaps | Move closer if authorized or wait for coverage with `waitMs`. Unknown cells are different from air. |

## Development

In [40 local process launches](docs/native-performance.md#startup-and-one-complete-trip), median time through tool discovery and status was 23 ms with Rust and 535 ms with Tickbridge 2.0.0. An independent Paper snapshot still took about one server tick. The report includes workloads, hardware and tradeoffs.

[Documentation](docs/README.md) · [Architecture](docs/redesign.md) · [Benchmarks](docs/native-performance.md) · [Test commands](docs/native-verification.md) · [Agent skills](docs/agent-skills.md) · [Security](SECURITY.md) · [Dependencies and credits](THIRD_PARTY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

---

Tickbridge is an independent Voxelstead project. It is not affiliated with Mojang or Microsoft.

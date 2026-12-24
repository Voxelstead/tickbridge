<p align="center">
  <img src="docs/assets/readme/tickbridge.webp" width="100%" alt="Tickbridge — a lantern-lit bridge across a river in a moonlit block world">
</p>

<h3 align="center">Give your AI agent a player in Minecraft Java Edition.</h3>

<p align="center">
  Explore worlds, plan builds and test multiplayer interactions through a local
  <a href="https://modelcontextprotocol.io/">MCP</a> server.<br>
  One Rust process runs up to eight players. Each sees the world from its own position.
</p>

<p align="center">
  <a href="#quick-start"><img src="docs/assets/readme/start.svg" alt="Quick start" width="124"></a>&nbsp;
  <a href="docs/README.md"><img src="docs/assets/readme/docs.svg" alt="Documentation" width="154"></a>
</p>

<p align="center">
  <a href="#connect-to-a-world">Servers</a> ·
  <a href="#example-requests">Examples</a> ·
  <a href="#native-quick-start">Setup</a> ·
  <a href="#compatibility">Versions</a>
</p>

## <a name="paste-this-into-your-agent"></a><img src="docs/assets/readme/lantern.svg" width="35" height="28" alt="" align="absmiddle">Quick start

**1. Connect your agent.** Paste this into a coding agent with terminal access. No Minecraft install required.

```text
Clone or reuse the GitHub repo
Voxelstead/tickbridge. Follow
AGENTS.md for native MCP setup.
Copy examples/native-attach.json
to attach.local.json if missing.
Use the copy. Keep other settings.
Call mc_status without joining.
```

**2. Preview a build.** Reload the client if needed. Open the repo and try the [Lantern Bridge](docs/examples/lantern-bridge.json).

```text
Pass the contents of
docs/examples/lantern-bridge.json
to mc_model. Show its ref with
mc_view in iso mode and as a
slice at z=10. Count the blocks.
Stay offline.
```

<table>
  <tr>
    <td width="52%" align="center"><img src="docs/assets/readme/bridge-iso.png" width="100%" alt="Isometric view of a stone bridge with teal railings, four lights and a cottage"></td>
    <td width="48%" align="center"><img src="docs/assets/readme/bridge-camera.png" width="100%" alt="Camera view of the three stone arches across the model river"><br><img src="docs/assets/readme/bridge-slice.png" width="100%" alt="Block grid through the front railing and arches at z=10"></td>
  </tr>
</table>

<p align="center">
  <strong>Lantern Bridge</strong> &nbsp;·&nbsp; 2,903 blocks &nbsp;·&nbsp; 33 × 18 × 17<br>
  <sub>Isometric view, camera view and cross section from <code>mc_view</code>. All three use the same offline model.</sub>
</p>

<details>
<summary><strong>Match the camera angle</strong> · use the same model</summary>

```text
Use mc_view on the same ref.
Set mode to camera, width to 512,
eye to [30, 17, 45], focus to
[17.45, 7, 8.5] and fov to 57.
```

</details>

<details>
<summary><strong>Prefer a smaller test?</strong> Try a hollow cube with no file access.</summary>

```text
Use mc_model for LabAlice.
Make a hollow 3×3×3 stone cube.
Show it with mc_view in iso mode.
Stay offline.
```

Expect **26 stone blocks** around one empty cell. Use an MCP client with image support to see the preview.

</details>

## <img src="docs/assets/readme/compass.svg" width="35" height="28" alt="" align="absmiddle">Connect to a world

You can join a compatible Java server without installing a Tickbridge plugin.

| Your goal | Start here |
| --- | --- |
| Join an existing local Java server in offline mode | [Native attach](#join-with-the-native-client) · Rust executable |
| Use Microsoft login, a remote server or an older release | [JS driver](docs/getting-started.md#install-the-drivers) · [Connection guide](docs/getting-started.md#join-an-existing-server) |
| Deploy a plugin or verify a change from the server side | [Optional Paper lab](#optional-paper-lab) · JDK 25 and Node.js 24 |

### Join with the native client

1. Start a test server you control. Keep offline servers bound to loopback.
2. Match the port, release and test player names in `attach.local.json`. Run the executable with `--versions` to see supported releases.
3. Restart Tickbridge in your MCP client and ask for `mc_status` to confirm the version and grants.

<details>
<summary><strong>View the connection file</strong> · local server on port 25565</summary>

Use a private copy of [the example](examples/native-attach.json). The native driver requires offline authentication and a literal loopback address.

```json
{
  "host": "127.0.0.1",
  "port": 25565,
  "auth": "offline",
  "version": "26.4.1",
  "players": [
    "LabAlice", "LabBob"
  ],
  "allow": [],
  "commands": []
}
```

</details>

```text
Join as LabAlice. Report the
dimension, position and inventory.
Map the loaded area. Flag unknown
blocks, then disconnect. Do not
move, use items or run commands.
```

> [!TIP]
> Empty grants allow joining, observing and leaving. To enable movement, set `"allow": ["move"]` and reload. Grant [other actions](docs/native.md#pick-the-authority-boundary) individually and allow commands by exact text. Keep private settings out of Git.

## <img src="docs/assets/readme/cube.svg" width="35" height="28" alt="" align="absmiddle">Example requests

| Task | Ask your agent |
| --- | --- |
| **Scout** | Survey a 16 × 8 × 16 area around LabAlice. Show a height map and flag unloaded cells before recommending a building site. |
| **Navigate** | Find a route to the entrance using loaded terrain. Show the waypoints and wait before moving. |
| **Multiplayer** | Join LabAlice and LabBob together. Check that both reached the Overworld, compare what they see at spawn and disconnect both. |
| **Compare** | Compare this wall with the previous survey. Separate missing blocks, changed blocks and unknown cells. |
| **Menus** | Show the open menu. Find the buy button by item and description. Report the slot without clicking. |

For a repeatable test, group steps with `mc_scenario`, wait for a condition with `mc_wait` and compare captures with `mc_compare`. Ask for the observation that proves each change. [See verified workflows →](docs/native.md#work-in-verified-steps)

<details>
<summary><strong>Explore a larger build</strong> · the 1,596-block alpine lodge</summary>

<p align="center">
  <img src="docs/assets/native-iso.png" width="41%" alt="Isometric view of the alpine lodge">
  <img src="docs/assets/native-slice.png" width="55%" alt="A vertical section through the lodge">
</p>

These previews use the same [lodge design](examples/lodge.json). You can inspect a slice or a camera angle before making a change.

[Import or export schematics](docs/native.md#plan-inspect-and-build) · [Build and undo the lodge](docs/native.md#build-the-example-lodge) · [Model with Blockbench](docs/modeling.md) · [Check resource packs](docs/verification.md#resource-packs-and-client-evidence)

</details>

## <img src="docs/assets/readme/pick.svg" width="35" height="28" alt="" align="absmiddle">Native quick start

For a manual install, build the executable with [Rust](https://www.rust-lang.org/tools/install) 1.88 or later and a platform linker. The native runtime needs neither Node.js nor Java.

```sh
git clone https://github.com/Voxelstead/tickbridge.git
cd tickbridge
cargo build --release --locked
```

Copy the example into a private file and check it. If you already have the executable, substitute its path below.

<details>
<summary><strong>Windows</strong> · PowerShell</summary>

```powershell
if (!(Test-Path attach.local.json)) {
    Copy-Item examples/native-attach.json attach.local.json
}
.\target\release\tickbridge.exe --check attach.local.json
```

</details>

<details>
<summary><strong>Linux and macOS</strong> · Terminal</summary>

```sh
[ -e attach.local.json ] || cp examples/native-attach.json attach.local.json
./target/release/tickbridge --check attach.local.json
```

</details>

With the example settings, expect `"ok":true`, `"mode":"attach"` and two disconnected players. This check stays offline.

### Client setup

Your MCP client launches Tickbridge over **local stdio**. Use the absolute path to the executable as the command. For arguments, pass `--attach` followed by the absolute path to the copied JSON file.

With Node.js 24 you can print a ready-to-paste entry. This helper needs no npm install.

```sh
node tools/mcp-config.mjs codex --native --attach attach.local.json
```

Replace `codex` with `claude`, `cursor`, `gemini`, `copilot`, `vscode` or `stdio`. Add `--binary FILE` if you moved the executable. Merge only the `tickbridge` entry into your [client settings](docs/clients.md#native-setup).

<details>
<summary><strong>Set up without Node.js</strong> · Codex TOML and MCP JSON</summary>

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

Reload your client and ask it to call `mc_status`. Then [preview the bridge](#quick-start) or [connect to a world](#connect-to-a-world).

## <img src="docs/assets/readme/book.svg" width="35" height="28" alt="" align="absmiddle">Compatibility

**Tickbridge 3.0.0** is a development build. The [verification matrix](docs/native-verification.md) lists the exact releases and the checks each passed.

| Platform | Tested scope |
| --- | --- |
| Vanilla Java Edition | 21 native releases from 1.20.5 through 26.4.1. The JS driver also covers selected older releases back to 1.8.8. |
| Paper, Spigot, Purpur | Player connections and server restarts. Paper also supports optional server-side observations and managed worlds. |
| Fabric, Forge, NeoForge, Minestom | Connections on 1.21.11. Loader tests use a server mod. Required client mods need a compatible game client. |
| Folia and Pumpkin | Native gameplay on Folia 1.21.11 and Pumpkin 26.4. Keep Paper-only plugins off Folia. |
| Velocity, BungeeCord, ViaVersion | Backend changes through both proxies and a separate translated connection from 26.1.2 to 1.21.11. |

### Optional Paper lab

Use an isolated world to deploy plugins, inspect server inventory or test building and undo. Preparation uses a full JDK 25 and Node.js 24.

<details>
<summary><strong>Prepare a test world with an agent</strong> · requires EULA acceptance</summary>

First read the [Minecraft EULA](https://www.minecraft.net/en-us/eula). Only paste this if you accept it and authorize recording that acceptance for this lab.

```text
Follow AGENTS.md to prepare the
local Tickbridge Paper 26.3 lab
with the native driver. I accept
the Minecraft EULA for this lab
and authorize saving that consent
locally. Keep other MCP entries.
Check mc_status and leave the
server stopped.
```

Preparation briefly starts Paper. Use a separate MCP entry if you also have an existing `--attach` setup. The [manual lab guide](docs/native.md#run-a-paper-development-cycle) covers profiles, configuration and startup.

</details>

[Deploy your own plugin](docs/getting-started.md#test-your-own-plugin) · [Test a purchase](docs/native.md#verify-related-facts-together) · [Run a regression suite](docs/suites.md)

### Troubleshooting

<details>
<summary><strong>No tools appear, or the terminal seems stuck</strong></summary>

Check both absolute paths, run `--check` and reload your MCP client. The client must support local stdio. Running `--attach` by hand waits for MCP messages on standard input.

</details>

<details>
<summary><strong>Status works, but a player cannot join or act</strong></summary>

Check that the server is ready and the port, version and authentication mode match. Inspect `mc_status` for the active grants. Enable only the capability you need in the private settings.

</details>

<details>
<summary><strong>A survey has gaps</strong></summary>

Wait for coverage with `waitMs` or move closer if authorized. Unknown cells are different from air. See [world queries](docs/native.md#plan-inspect-and-build).

</details>

### Development

In [40 local process launches](docs/native-performance.md#startup-and-one-complete-trip), median time through tool discovery and status was **23 ms** with Rust and **535 ms** with Tickbridge 2.0.0. An independent Paper snapshot still took about one server tick. The report includes workloads, hardware and tradeoffs.

[Architecture](docs/redesign.md) · [Benchmarks](docs/native-performance.md) · [Test commands](docs/native-verification.md) · [Agent skills](docs/agent-skills.md) · [Security](SECURITY.md) · [Credits](THIRD_PARTY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

---

<p align="center">
  <strong>Tickbridge</strong> by <a href="https://github.com/Voxelstead">Voxelstead</a> &nbsp;·&nbsp; <a href="#quick-start">Back to quick start ↑</a><br>
  <sub>Independent project. No affiliation with Mojang or Microsoft.</sub>
</p>

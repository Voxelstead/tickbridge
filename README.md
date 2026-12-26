<p align="center">
  <img src="docs/assets/readme/tickbridge.webp" width="100%" alt="Tickbridge — a lantern-lit bridge across a river in a moonlit block world">
</p>

<h3 align="center">Design Minecraft worlds and playtest them with AI agents.</h3>

<p align="center">
  Tickbridge is a local <a href="https://modelcontextprotocol.io/">MCP</a> server for Minecraft Java Edition.<br>
  Build offline, check sight lines at player height and run up to eight players in one Rust process.
</p>

<p align="center">
  <a href="#quick-start"><img src="docs/assets/readme/start.svg" alt="Quick start" width="124"></a>&nbsp;
  <a href="docs/README.md"><img src="docs/assets/readme/docs.svg" alt="Documentation" width="154"></a>
</p>

<p align="center">
  <a href="#design-an-island-offline">Map building</a> ·
  <a href="#connect-to-a-world">Servers</a> ·
  <a href="#example-requests">Prompts</a> ·
  <a href="#native-quick-start">Setup</a> ·
  <a href="#compatibility">Versions</a> ·
  <a href="#field-tests">Field tests</a>
</p>

## <a name="paste-this-into-your-agent"></a><img src="docs/assets/readme/lantern.svg" width="35" height="28" alt="" align="absmiddle">Quick start

**1. Connect your agent.** Paste this into a coding agent with terminal access. The first preview needs no Minecraft installation, account or running game server. For manual setup, [build the Rust executable](#native-quick-start).

```text
Clone https://github.com/Voxelstead/tickbridge or reuse my checkout.
Follow AGENTS.md to set up the native MCP server in this client.
Use a private copy of examples/native-attach.json. Keep existing settings.
Call mc_status and confirm that both players are disconnected.
```

**2. Preview a build.** Reload the client if needed. Open the repo and try the [Lantern Bridge](docs/examples/lantern-bridge.json).

```text
Stay offline. Pass docs/examples/lantern-bridge.json to mc_model as JSON.
Use the returned ref with mc_view for an isometric view and a slice at z=10.
Show both images and tell me how many blocks the bridge contains.
```

<table>
  <tr>
    <td width="52%" align="center"><img src="docs/assets/readme/bridge-iso.png" width="100%" alt="Isometric view of a stone bridge with teal railings, four lights and a cottage"></td>
    <td width="48%" align="center"><img src="docs/assets/readme/bridge-camera.png" width="100%" alt="Camera view of the three stone arches across the model river"><br><img src="docs/assets/readme/bridge-slice.png" width="100%" alt="Block grid through the front railing and arches at z=10"></td>
  </tr>
</table>

<p align="center">
  <strong>Lantern Bridge</strong> &nbsp;·&nbsp; 2,903 blocks &nbsp;·&nbsp; 33 × 18 × 17<br>
  <sub>Isometric view, camera view and cross section from <code>mc_view</code>. These are schematic previews of one offline model.</sub>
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

**3. Pick your next task.** [Design an island](#design-an-island-offline) offline, [join a server](#connect-to-a-world) you control or [test a plugin](#optional-paper-lab) in an isolated lab.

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
| **Navigate** | Compare routes to all four gates in one request. Flag blocked stairs and low ceilings. Show the shortest reachable route without moving. |
| **Multiplayer** | Join LabAlice and LabBob. Check that both reached the Overworld, compare what they see at spawn and disconnect both. |
| **Compare** | Compare this wall with the previous survey. Separate missing blocks, changed blocks and unknown cells. |
| **Menus** | Show the open menu. Find the buy button by item and description. Report the slot without clicking. |

For a repeatable test, group steps with `mc_scenario`, wait for a condition with `mc_wait` and compare captures with `mc_compare`. Ask for the observation that proves each change. [See verified workflows →](docs/native.md#work-in-verified-steps)

### Design an island offline

<p align="center">
  <a href="docs/building.md"><img src="docs/assets/studio/silkport-day-hd.png" width="92%" alt="Tickbridge isometric preview of a domed market with four airships and four bridges"></a><br>
  <strong>Silkport</strong> &nbsp;·&nbsp; 56,507 blocks &nbsp;·&nbsp; 30 placements &nbsp;·&nbsp; 29 named features
</p>

Start with [one reusable airship](examples/silkport.mjs). Rotate it around its anchor, change its colours and place it at four docks. Named landmarks keep the cameras in the same positions as the model changes.

**Render it yourself.** From the repository root, use the [release build](#native-quick-start) and Node.js 24. Choose a new output filename. The preview client starts Tickbridge in design mode and stays offline.

```sh
npm ci --ignore-scripts
node examples/preview.mjs silkport port.png
```

<table>
  <tr>
    <td width="38%" align="center"><a href="examples/headland.mjs"><img src="docs/assets/studio/headland-day-hd.png" width="100%" alt="A lighthouse above terraced cliffs with a stairway to a jetty"></a></td>
    <td width="62%" align="center"><a href="examples/whale.mjs"><img src="docs/assets/studio/whale-day-hd.png" width="100%" alt="A curved blue whale with swept flippers and a raised tail"></a><br><a href="examples/compass.mjs"><img src="docs/assets/studio/compass-day-hd.png" width="100%" alt="Front and side views of a compass rose projected onto a curved shield"></a></td>
  </tr>
</table>

Swap `silkport` for `headland`, `whale` or `compass`. Select an image to open its source. For a night view, try `node examples/preview.mjs headland beacon.png night`.

### Edit a build from a player's view

> Turn the red balloon panels gold where both approaches can see them. Keep the rear view unchanged. Show me the selected blocks before applying the edit.

![Gold panels visible on approach and the unchanged red panels from the rear](docs/assets/studio/silkport-after.png)

In the [airship test](docs/building.md#choose-an-edit-from-the-view), the camera selected **91 blocks**. It excluded 30 visible from behind and left three uncertain blocks alone. A second player verified the edit and its reversal. To preserve the view as a player walks across the deck, protect the whole viewing area.

Offline edits change the model. Replacing existing world blocks requires a separate [Studio lab with revisions enabled](docs/building.md#edit-and-recover) on an isolated, static plot. Tickbridge checks the original blocks and can resume an interrupted edit.

[Reuse parts](docs/building.md#build-a-library) · [Project an emblem](docs/building.md#project-a-motif-onto-a-curved-wall) · [Change an existing structure](docs/building.md#change-an-existing-build) · [Test the route](docs/building.md#test-the-route)

<details>
<summary><strong>Build a smaller example on Paper</strong> · the 1,596-block alpine lodge</summary>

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

Reload your client and call `mc_status`. The default tool list covers all permitted tasks. For a smaller list, append [`--focus design` or `--focus play`](docs/native.md#tune-the-session) to the arguments. Design mode omits joining and game actions. Play mode keeps gameplay tools and omits model editing.

**Upgrading an existing checkout?** Rebuild the executable and restart your MCP client. For new Studio and Observer features, [stage a fresh lab](docs/native.md#run-a-paper-development-cycle). Keep existing worlds with their original manifests.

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

## Field tests

[Asterfall](experiments/asterfall/README.md) is a four-team arena built to test Tickbridge. Eight players had to buy equipment, build bridges, fight, reconnect and reset the arena. All eight scripted matches restored the same **2,588,119 cells**, including air.

| Same task, different workflow | Individual calls | Combined calls |
| --- | ---: | ---: |
| Apply a 225-block emblem to a curved surface | 43 | **2** |
| Find routes to 16 destinations | 16 | **1** |
| Run a full eight-player match with checks | 318 | **139** |

These are MCP tool calls in the same Rust build. The match used about **52% fewer estimated tokens** with compact scenarios and reusable player markers. The estimate counts arguments and one structured result per call. It excludes the tool list, images and model billing.

Recheck the [measurements](docs/evidence/field-trials.json) with Node.js 24 from the repository root. No server or npm install required.

```sh
node experiments/validation/check.mjs
```

[Test matrix across 21 Java releases](docs/native-verification.md) · [Repeat the experiments](experiments/validation/README.md) · [Summary (DE)](docs/field-summary.md) · [Full study (DE)](docs/field-study.md)

### Development

[Architecture](docs/redesign.md) · [Benchmarks](docs/native-performance.md) · [Test commands](docs/native-verification.md) · [Agent skills](docs/agent-skills.md) · [Security](SECURITY.md) · [Credits](THIRD_PARTY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

---

<p align="center">
  <strong>Tickbridge</strong> by <a href="https://github.com/Voxelstead">Voxelstead</a> &nbsp;·&nbsp; <a href="#quick-start">Back to quick start ↑</a><br>
  <sub>Independent project. No affiliation with Mojang or Microsoft.</sub>
</p>

<h1 align="center">
  <img src="docs/assets/tickbridge.svg" width="100%" alt="Tickbridge by Voxelstead — Minecraft Java MCP server">
</h1>

<p align="center">
  <a href="#paste-this-into-your-agent"><strong>Setup prompt</strong></a> &nbsp;·&nbsp;
  <a href="#first-game-test">First test</a> &nbsp;·&nbsp;
  <a href="#client-setup">Clients</a> &nbsp;·&nbsp;
  <a href="docs/compatibility.md">Matrix</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">v2.0</a>
</p>

**Tickbridge lets your AI agent play Minecraft Java, test plugins and verify what changed on the server.** It controls Mineflayer players and can compare their observations with live Paper data.

Use it with [Claude Code](docs/clients.md#claude-code), [Claude Desktop](docs/clients.md#claude-desktop), [Codex](docs/clients.md#codex), [Cursor](docs/clients.md#cursor), [Gemini CLI](docs/clients.md#gemini-cli), [GitHub Copilot in VS Code](docs/clients.md#github-copilot-in-vs-code) or **any MCP client that can launch a local stdio server**. Clients that only accept a remote URL need a separate bridge.

## Paste this into your agent

**New setup?** Copy the entire block into a coding agent with terminal access. It can find the paths and generate the right client settings. For a chat app without terminal access, use [manual setup](#client-setup).

```text
Set up Tickbridge as a local MCP server.
https://github.com/Voxelstead/tickbridge

Reuse a checkout or clone it separately.
Read AGENTS.md. Use Paper 26.3 (263).
Check Node.js 24, JDK 25 and JAVA_HOME.
In the repo, run npm ci --ignore-scripts
and node cli.mjs doctor --profile 263.

Use tools/mcp-config.mjs to generate
settings for this client. Merge only
the tickbridge entry or show me exactly
where to paste it. Keep my other servers.

Leave EULA acceptance and trust to me.
Guide me through preparation and reload.
Then list the tools, call mc_status and
report the profile and readiness.
```

Read the [Minecraft EULA](https://www.minecraft.net/eula). If you accept it for this local lab, run `node cli.mjs prepare --profile 263 --accept-eula` once in the Tickbridge folder. Reload your MCP client and enable the server.

## First game test

**Already connected?** Paste this into the chat. The default lab includes a shop and two test players.

```text
Use Tickbridge to test a shop retry.
Call mc_status. Only proceed in an idle,
prepared lab with LabShop enabled.
Start a fresh world with mc_lab. Join
LabAlice and LabBob using mc_session.
Record Alice's balance and inventory
and Bob's event marker.

As Alice, buy four planks with mc_purchase.
Reconnect Alice. Retry mc_purchase
with the same player and requestId.
Use mc_inspect to compare inventories
and mc_events to count sales Bob saw.
Check both balances. Show me the proof.
Stop the lab you started on success or
failure. Leave other servers alone.
```

| Evidence | Expected on Paper 26.3 |
| --- | --- |
| LabAlice | 100 → 80 coins and four poplar planks |
| LabBob | One sale message and all 100 coins |
| Repeated order | `reconciled: true` and `debits: 1` |

The [automated version](test/shop.mjs) also drops the first MCP reply and restarts the server to check persistence. Run `node test/shop.mjs mcp 263` after preparing the lab.

<details>
<summary><strong>Using a running server?</strong> Copy this read-only prompt instead.</summary>

```text
Call Tickbridge mc_status. Report mode,
version, player names and grants.
For an already connected test player,
use mc_observe to report position and
inventory. If nobody is connected,
stop after status. Do not join, move,
send messages or manage the server.
```

</details>

**For agents** · [Operating instructions](AGENTS.md) · [Exact tool calls and arguments](docs/getting-started.md#connect-over-mcp) · [All MCP tools](docs/agent.md#tools)

## Client setup

For manual installation, install **Node.js 24** and **JDK 25**, set `JAVA_HOME` to the JDK directory and run these commands in a terminal.

```sh
git clone https://github.com/Voxelstead/tickbridge.git
cd tickbridge
npm ci --ignore-scripts
node cli.mjs doctor --profile 263
```

Run **one** command below from the Tickbridge folder. Paste its output into your client's MCP settings. The helper uses your actual paths and writes nothing to your settings files. If you already have servers, merge just the `tickbridge` entry.

| Client | Print the configuration to copy |
| --- | --- |
| [Claude Code](docs/clients.md#claude-code) or [Claude Desktop](docs/clients.md#claude-desktop) | `node tools/mcp-config.mjs claude` |
| [Codex](docs/clients.md#codex) | `node tools/mcp-config.mjs codex` |
| [Cursor](docs/clients.md#cursor) | `node tools/mcp-config.mjs cursor` |
| [Gemini CLI](docs/clients.md#gemini-cli) | `node tools/mcp-config.mjs gemini` |
| [GitHub Copilot](docs/clients.md#github-copilot-in-vs-code) | `node tools/mcp-config.mjs copilot` |
| [VS Code editor settings](docs/clients.md#github-copilot-in-vs-code) | `node tools/mcp-config.mjs vscode` |
| [Other stdio clients](docs/clients.md#other-mcp-clients) | `node tools/mcp-config.mjs stdio` |

A new checkout reports `prepared: false`. Complete the [one-time preparation](#paste-this-into-your-agent) before running the [first game test](#first-game-test). To use your own server, see [plugin-free attach](docs/getting-started.md#join-an-existing-server) or [testing your own plugin](docs/getting-started.md#test-your-own-plugin).

## Inspect a build

<p align="center">
  <img src="docs/lodge.png" width="45%" alt="The completed lodge with a copper roof, timber frame and stone tower">
  <img src="docs/assets/lodge-cutaway.png" width="54%" alt="A cutaway of the same lodge showing the staircase, entrance and tower floor">
</p>

The [example lodge](examples/lodge.json) uses **1,596 blocks and 51 materials**. Both views come from the same Paper 26.3 build. Mineflayer read the blocks back from the world, then `mc_view` rendered them with schematic colors.

You can preview the design offline after installing the root dependencies. Use a new output filename each time.

```sh
node preview.mjs examples/lodge.json lodge.png 263
```

[Build the lodge step by step](docs/modeling.md#try-a-complete-build) · [Export a schematic](docs/modeling.md#inspect-and-exchange-geometry) · [Check resource packs on real clients](docs/verification.md#resource-packs-and-client-evidence)

## Run the same suite on two versions

[Prepare both profiles](docs/getting-started.md#prepare-both-paper-profiles), then run the [four example cases](examples/suite.json) in isolated worlds.

```sh
node suite.mjs examples/suite.json --profile both --parallel
```

| Profile | Paper | Protocol | Local port |
| --- | --- | ---: | ---: |
| `263` · default | 26.3 build 277 | 777 | 45263 |
| `261` | 26.1.2 build 74 | 775 | 45261 |

The runner writes combined JSON and JUnit results under `runtime/suites/`. The [compatibility matrix](docs/compatibility.md) covers 15 direct Vanilla versions, plugin-free Paper sessions, modded servers, proxies and region tests. Coverage varies by operation. **26.4** currently supports local offline observation and movement. **Pumpkin** was checked for startup and status only.

## Documentation

| I want to… | Start here |
| --- | --- |
| Give the agent the right permissions | [Connection modes](docs/getting-started.md#choose-a-mode) · [Security](SECURITY.md) |
| Write a multiplayer regression test | [Suite guide](docs/suites.md) · [Example scenarios](examples/) |
| Reproduce a failure on one target | [Compatibility](docs/compatibility.md) · [Lab setup and replay](docs/verification.md) |
| Review the measurements | [Performance](docs/performance.md) · [Verification index](docs/verification.json) · [Acceptance plan](ROADMAP.md) |

[All documentation](docs/README.md) · [Dependencies and credits](THIRD_PARTY.md) · [Contributing](CONTRIBUTING.md)

---

Tickbridge is an independent Voxelstead project. It is not affiliated with Mojang or Microsoft.

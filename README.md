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

## Paste this into your agent

Your coding agent can install Node.js and Java, configure MCP and test Paper for you. **Read the [Minecraft EULA](https://www.minecraft.net/en-us/eula) first.** If you accept it, paste both lines into an agent with terminal access.

```text
Install Tickbridge MCP using https://github.com/Voxelstead/tickbridge/blob/main/AGENTS.md
I accept the Minecraft EULA for this local lab. Record my acceptance and run the shop test.
```

<details>
<summary>Connect MCP only, without accepting the EULA or starting Paper</summary>

```text
Install Tickbridge MCP using https://github.com/Voxelstead/tickbridge/blob/main/AGENTS.md
Verify mc_status only. Skip Paper setup and leave the EULA unchanged.
```

</details>

Your client may ask you to approve the local server or reload the session. [Manual setup](docs/clients.md) is available for apps without terminal access.

## First game test

To repeat the shop test through your agent’s own tools, paste this in chat.

```text
In an idle Tickbridge lab, have Alice buy four planks and retry the same order after reconnecting.
Verify one debit and one sale witnessed by Bob. Stop the lab you started.
```

| Evidence | Expected on Paper 26.3 |
| --- | --- |
| LabAlice | 100 → 80 coins and four poplar planks |
| LabBob | One sale message and all 100 coins |
| Repeated order | `reconciled: true` and `debits: 1` |

The [automated test](test/shop.mjs) also drops the first reply and checks that the purchase survives a server restart.

<details>
<summary><strong>Using a running server?</strong> Try a read-only check.</summary>

```text
Use Tickbridge to report the server version, permissions and connected players.
Read their positions and inventories without joining, moving or changing anything.
```

</details>

## Client setup

Use it with [Claude Code](docs/clients.md#claude-code), [Claude Desktop](docs/clients.md#claude-desktop), [Codex](docs/clients.md#codex), [Cursor](docs/clients.md#cursor), [Gemini CLI](docs/clients.md#gemini-cli), [GitHub Copilot in VS Code](docs/clients.md#github-copilot-in-vs-code) or **any MCP client that can launch a local stdio server**. Clients that only accept a remote URL need a separate bridge.

For a client without terminal access, follow the [manual setup guide](docs/clients.md). You can also [attach to a running server](docs/getting-started.md#join-an-existing-server) or [test your own plugin](docs/getting-started.md#test-your-own-plugin).

**For agents** · [Setup and verification](AGENTS.md) · [Exact MCP calls](docs/getting-started.md#connect-over-mcp) · [Tool reference](docs/agent.md#tools)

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

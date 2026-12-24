[Tickbridge](../README.md) / [Documentation](README.md) / Getting started

# Getting started

Use [the native quick start](native.md) for a standalone executable. This guide covers the JS driver, shared Paper preparation and project configuration.

For automatic setup, paste the [native setup prompt](../README.md#paste-this-into-your-agent) into your coding agent. It checks MCP without joining a server. The [optional Paper lab](../README.md#optional-paper-lab) has its own instructions and requires explicit EULA acceptance.

Choose the world your agent can access. For a first plugin test, use the local Paper lab. For an existing server, start with read-only access and a dedicated test player.

## Choose a mode

| Launch option | Who runs the server? | What the agent can do |
| --- | --- | --- |
| `--profile 263` or `--profile 261` | Tickbridge | Start and stop Paper, join with two players, inspect server state and use the bundled shop |
| `--profile 263 --project <file>` | Tickbridge | Load reviewed plugin JARs and run commands listed in the project file |
| `--attach <file>` | The operator | Join a specific Java version, observe and use only granted player actions |
| `--profile 263 --target <file>` | The operator | Use a configured player on the selected profile, with optional [Observer access](../SECURITY.md#use-the-observer-on-an-existing-paper-server) |

The two managed modes use disposable worlds on loopback. Studio is opt-in. Attach has no server management, Studio, Observer, LabShop, pack compiler or saved suite tools. See the [security model](../SECURITY.md) for the trust boundaries.

## Install the drivers

Install Node.js 24 and Git. For a managed lab, also install JDK 25 and set `JAVA_HOME` to its root. The JDK must contain `java`, `javac` and `jar`. Run the following in a terminal. In Windows PowerShell, `npm.cmd` works wherever this guide uses `npm`.

```sh
git clone https://github.com/Voxelstead/tickbridge.git
cd tickbridge
npm ci --ignore-scripts
npm ci --prefix drivers/261 --ignore-scripts
npm test
```

The root install provides the 26.3 driver and the 26.4 adapter. The second install adds the older protocol stack and is required for the full unit suite. The optional [Blockbench integration](verification.md#resource-packs-and-client-evidence) has its own lockfile in `drivers/blockbench`.

**Try it without a server.** Run either preview command from the repository root. The exporter creates a new file and refuses to replace an existing one.

```sh
node preview.mjs examples/lodge.json lodge.png 263
node preview.mjs examples/lodge.json lodge.schem 263
```

## Prepare both Paper profiles

```sh
node cli.mjs doctor --profile 263
node cli.mjs doctor --profile 261
```

Check for protocols `777` and `775` respectively. Profile `261` uses the 26.1 client for Paper 26.1.2. A new install initially reports `prepared: false`.

Read the [Minecraft EULA](https://www.minecraft.net/eula). Each command below records the operator's acceptance for one local profile. **Only run a command if you accept those terms for that server.** Skip the profile you do not plan to use.

```sh
node cli.mjs prepare --profile 263 --accept-eula
node cli.mjs prepare --profile 261 --accept-eula
```

Preparation verifies the pinned downloads, starts Paper once to fetch libraries and compiles the bundled plugins. It needs internet access on first use. Check `doctor` again for `prepared: true`. The lab listens on `127.0.0.1`. Port `45263` belongs to 263 and `45261` to 261.

**Optional test suite.** The first command runs four related cases on Paper 26.3. The second runs the same cases across both prepared versions. Drop `--parallel` to reduce peak memory.

```sh
node suite.mjs examples/suite.json --profile 263
node suite.mjs examples/suite.json --profile both --parallel
```

Open the reported directory under `runtime/suites/` for JSON and JUnit results. Read the [suite guide](suites.md) for case order, checkpoints and failure reports. The separate [full verification workflow](verification.md#prepare-a-private-lab) requires additional server builds, Java runtimes and a licensed client installation.

## Connect over MCP

Generate the settings for [your client](clients.md) or adapt the [sample JSON](../examples/mcp.json) or [Codex TOML](clients.md#codex) with your own paths. Launch `server.mjs` with Node directly. The process waits for JSON-RPC on stdio. List the tools and call `mc_status` with `{}`. Confirm the mode, version and permissions match the intended target. For a prepared local lab, check `paper.prepared`. This completes setup without joining players or starting a gameplay session.

### Optional shop example

Run this example only when you want to test purchases and retries. Use a stopped, prepared lab with the bundled LabShop plugin. You can paste this request into your agent.

```text
In an idle Tickbridge lab, have Alice buy four planks and retry the same order after reconnecting.
Verify one debit and one sale witnessed by Bob. Stop the lab you started.
```

For the exact MCP calls, keep the same process open throughout the example. `fresh` starts a new world and disconnects any players in the current lab.

| Tool | Arguments |
| --- | --- |
| `mc_status` | `{}` |
| `mc_lab` | `{"op":"fresh","requestId":"world-1"}` |
| `mc_session` | `{"player":"LabAlice","op":"join","requestId":"alice-1"}` |
| `mc_session` | `{"player":"LabBob","op":"join","requestId":"bob-1"}` |
| `mc_observe` | `{"player":"LabAlice"}` |
| `mc_act` | `{"player":"LabAlice","action":{"op":"balance"},"requestId":"balance-1"}` |
| `mc_purchase` | `{"player":"LabAlice","requestId":"order-1"}` |
| `mc_session` | `{"player":"LabAlice","op":"leave","requestId":"leave-1"}` |
| `mc_session` | `{"player":"LabAlice","op":"join","requestId":"alice-2"}` |
| `mc_purchase` | `{"player":"LabAlice","requestId":"order-1"}` |
| `mc_inspect` | `{"player":"LabAlice"}` |
| `mc_act` | `{"player":"LabBob","action":{"op":"balance"},"requestId":"balance-2"}` |
| `mc_events` | Use Bob’s join marker as described below. |

Save Bob's join `marker` before the purchase. Read `mc_events` with `player: "LabBob"`, the marker's `session` and `after` fields, and `limit: 64`. Follow the cursor if there are more events. Expect one matching `LAB SALE` message, Alice's balance of 80, Bob's balance of 100, four planks, one debit, `reconciled: true` on retry and no inventory differences in `mc_inspect`. A history gap leaves the message count unverified.

When the task ends or a check fails, call `mc_lab` with `{"op":"stop","requestId":"stop-1"}` only for the test lab you started. For a third-party plugin, use its own commands and postconditions. The LabShop order ledger applies only to LabShop in the same world.

The item is `poplar_planks` on 263 and `oak_planks` on 261. Keep the same order ID when you lose the reply. A new order ID authorizes another purchase.

For menu clicks and preconditions, see the [26.3 purchase scenario](../examples/purchase.json). The [shop test](../test/shop.mjs) also checks Bob's sale message, both balances and persistence across a normal server restart.

### Keep agent requests small

- Start with `--compact` and ask `mc_describe` for an operation's schema as needed.
- Use `mc_act` with `brief: true`. Request `mc_observe` when you need the full inventory.
- Read multiple nearby blocks in one `mc_snapshot`. Use `mc_events` or `mc_logs` with `waitMs` to wait for a change.
- Use `mc_metrics` to check latency, reply size and Observer traffic.

## Test your own plugin

1. Build your plugin in its own Maven or Gradle project. Copy the reviewed JAR to `local/Example.jar`. Use `Get-FileHash -Algorithm SHA256 .\local\Example.jar` in PowerShell or `sha256sum local/Example.jar` on Linux.
2. Copy [examples/project.json](../examples/project.json) to `examples/project.local.json`. Enter the plugin name from its manifest, the JAR path relative to the configuration file, its lowercase SHA-256 hash and the exact in-game commands to allow. The sample disables LabShop.
3. Add `"--project", "C:/dev/tickbridge/examples/project.local.json"` to the MCP arguments, using your own absolute path. Restart the MCP process and call `mc_lab` with `fresh`.
4. Check the `plugins` field in `mc_inspect` and review startup messages with `mc_logs`. Execute the allowed command as a player. Wait for the expected menu or game effect. The [project test](../test/project.mjs) demonstrates a complete interaction.
5. After a change, rebuild the JAR, review the checksum and start a new MCP process with a fresh run. The `restart` operation reopens the existing world with its previously staged JARs.

The coding agent edits and compiles your plugin in its usual workspace. Tickbridge exposes no general shell or console command through MCP. A plugin still runs with the operating system permissions of the Paper process.

## Join an existing server

Use only a server you are authorized to test. For a local offline Vanilla 26.3 server, save this as `local/attach.json`. No action grants are needed to join, observe and leave.

```json
{
  "host": "127.0.0.1",
  "port": 25565,
  "auth": "offline",
  "version": "26.3",
  "players": ["LabAlice"],
  "allow": []
}
```

```sh
node server.mjs --attach local/attach.json
```

Use these arguments in your MCP client with an absolute configuration path. Call `mc_status` to inspect grants and readiness, `mc_session` to join and `mc_observe` to check position and inventory. Set `allow` to `["move"]` only if that test player should move.

Offline sessions require a literal loopback address. Remote targets require Microsoft authentication on a compatible driver. The [26.4 adapter](compatibility.md#direct-vanilla-connections) is limited to local offline sessions. For an existing 26.3 server with optional Observer integration, use `node server.mjs --profile 263 --target examples/target.json` as a starting point. The [sample](../examples/target.json) has no action grants.

## Upgrade from 1.x

Refresh the two locked Node installations. Stop each prepared Paper profile and rebuild the bundled plugins. The build reuses verified JARs when the source, manifest, compiler, profile and library hashes match.

```sh
node cli.mjs build --profile 263
node cli.mjs build --profile 261
```

Use only the command for each installed profile. Check [the 2.0 changes](../CHANGELOG.md) and [troubleshooting](troubleshooting.md) if a driver, port or plugin fails a readiness check.

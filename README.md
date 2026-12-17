# Tickbridge

**voxelstead · Minecraft Java, Mineflayer, and the Model Context Protocol**

Tickbridge lets an AI agent play Minecraft and test Paper plugins. Mineflayer reports what the player sees, and a small Paper plugin reports what the server recorded. An agent can open a shop, click an item, compare the two inventories, and check whether the purchase survives a restart.

The default 2.0 lab exposes **32 MCP tools** and **26 player actions**. A suite adds `mc_case`, Studio adds `mc_construct`, and the optional Blockbench integration adds `mc_pack`. The agent can inspect up to 32 nearby blocks in one Paper tick, capture a volume of 65,536 client cells, design a building, inspect it from street level and verify the completed work.

| Profile | Paper | Mineflayer | Protocol | Local port |
| --- | --- | --- | --- | --- |
| `263` · default | 26.3 build 277 | 26.3 via pinned community forks | 777 | 45263 |
| `261` | 26.1.2 build 74 | 4.39.1 with the 26.1 client | 775 | 45261 |

Both profiles connect directly to Paper. See [profiles.json](profiles.json) for download URLs and SHA-256 checksums. The [dependency notes](THIRD_PARTY.md) explain which forks power the 26.3 port.

## Verify a change

Run `node verify.mjs` on a [prepared private lab](docs/verification.md) to build the plugins and exercise every required target. Use `node verify.mjs --changed ff0ca5c --plan` to see which targets a change affects. Omit `--plan` to run them. The runner reports the failing step, replay command, hashes and local evidence paths.

```sh
node matrix.mjs --group attach --jobs 2
node matrix.mjs --group versions
node matrix.mjs --group versions --target vanilla-26.4 --case movement
node test/shop.mjs cli 263
node test/shop.mjs mcp 263
```

[Compatibility and evidence](docs/verification.md) covers the direct protocol matrix, ViaVersion, modded servers, proxy transfers, Folia regions and native Pumpkin startup. The [acceptance plan](ROADMAP.md) tracks required tests and the baseline. Pack testing uses the real Java client and a swapped-item control. [Local pack testing](docs/verification.md#resource-packs-and-client-evidence) explains the supported Blockbench subset and client setup.

The [verification index](docs/verification.json) lists the exact checked builds, protocol routes, artifact hashes and any failed attempts. The [matched comparison](docs/performance.md) covers latency, evidence quality and memory. After exporting the two reports, open `runtime/verification.html` to filter the results and compare the original client images locally. The 26.4 adapter currently supports offline loopback observation and movement. Pumpkin coverage is limited to startup and status.

## Run locally

Install Node.js 24 with npm and JDK 25 with `java`, `javac`, and `jar`. Set `JAVA_HOME` to the JDK directory. Run these commands from the repository root. On Windows, you can use `npm.cmd` in place of `npm`.

```sh
npm ci --ignore-scripts --no-audit --no-fund
cd drivers/261
npm ci --ignore-scripts --no-audit --no-fund
cd ../..
npm test
node cli.mjs doctor --profile 263
```

The test suite checks both drivers. If you only want to run the 26.3 server, the first `npm ci` command installs everything you need for that profile. Before you prepare the server, `doctor` reports `prepared: false`.

Read the [Minecraft EULA](https://www.minecraft.net/eula). Use `--accept-eula` only if you agree to it for your local server. The `prepare` command downloads and verifies the pinned JARs, starts Paper once to fetch its libraries, stops the server, and compiles the bundled plugins. The first run requires internet access.

```sh
node cli.mjs prepare --profile 263 --accept-eula
node test/live.mjs 263
node test/project.mjs 263
node test/features.mjs 263
```

For the second profile, repeat those four commands with `261`. If you edit the bundled Java plugins, stop Paper and run `node cli.mjs build --profile 263` for the default profile. The build reuses verified JARs when the source, manifest, compiler version, Paper profile, and library hashes match. The lab binds to `127.0.0.1`. Keep the port private and use isolated test data.

**Upgrading from 1.x** — Refresh the locked Node installations and run `node cli.mjs build --profile 263` and its `261` equivalent for prepared labs. Keep Studio inside the local lab. An existing remote Observer only needs an update if it predates batch reads and event markers.

## Design and verify a build

![An isometric view of the completed lodge with copper roofs, a stone tower, timber walls and a small garden](docs/lodge.png)

*Tickbridge rendered this view from the blocks Mineflayer read back on Paper 26.3.*

The [modeling guide](docs/modeling.md) walks through a complete example. Use `mc_survey` to find level ground, `mc_palette` for colors and block states, then `mc_model` for a placement preview. Ask `mc_view` for a cutaway or eye-level PNG and use `mc_compare` to find missing or conflicting blocks. Copy a surveyed structure, rotate it and reuse it in a new design.

The [example lodge](examples/lodge.json) uses 51 materials across 1,596 cells. Preview it offline, export a Sponge v3 schematic or launch the building lab with these commands.

```sh
node preview.mjs examples/lodge.json lodge.png 263
node preview.mjs examples/lodge.json lodge.schem 263
node server.mjs --profile 263 --studio --static-plot --compact
```

Studio places reviewed geometry in air in the managed lab, verifies each change on Paper and supports one undo per player. The optional static plot setting pauses random block ticks. Existing server connections keep their player-level permissions. Run `node test/studio.mjs 263` and `node test/palette.mjs 263` for live modeling and material checks. Repeat with `261` for the other profile.

## Run a test suite

After preparing both profiles, run the [example suite](examples/suite.json) on both versions.

```sh
node suite.mjs examples/suite.json --profile both --parallel
```

The suite buys an item, checks two balances concurrently, verifies both inventories on the running server, then restarts Paper to check persistence. Each profile gets a separate process, port, and world. Omit `--parallel` to reduce peak memory. The runner writes JSON and JUnit XML under `runtime/suites/`. See the [suite guide](docs/suites.md) for custom projects.

## Connect an AI agent

Configure your MCP client to launch `server.mjs` over stdio. Replace the sample paths in [examples/mcp.json](examples/mcp.json) with absolute paths on your machine. For a client that uses TOML, adapt this configuration.

```toml
[mcp_servers.tickbridge]
command = "node"
args = ["C:/dev/tickbridge/server.mjs", "--profile", "263"]
tool_timeout_sec = 180

[mcp_servers.tickbridge.env]
JAVA_HOME = "C:/Program Files/Java/jdk-25"
```

Ask the agent to call `mc_status` first. Then try this prompt.

> Start a fresh local test world using `mc_lab` with `fresh`. Join as LabAlice and record the starting inventory. Buy four planks in a single transaction at the test shop. Check the player inventory and compare it with Paper’s inventory. Restart the same run, reconnect LabAlice, and verify the balance and item count. If anything differs, show me the relevant events. Stop the local server when you finish.

### Reproduce a purchase

| Step | Tool | Arguments |
| --- | --- | --- |
| 1 | `mc_lab` | `{"op":"fresh","requestId":"run-1"}` |
| 2 | `mc_session` | `{"player":"LabAlice","op":"join","requestId":"join-1"}` |
| 3 | `mc_scenario` | [Full 26.3 purchase scenario](examples/purchase.json) |
| 4 | `mc_inspect` | `{"player":"LabAlice"}` |
| 5 | `mc_lab` | `{"op":"stop","requestId":"stop-1"}` |

On a fresh 26.3 run, LabAlice should receive four `poplar_planks` and her balance should drop from 100 to 80. For profile `261`, replace `poplar_planks` with `oak_planks` throughout the scenario. If a response gets lost, retry the same request with the same `requestId`. Use a new ID for each new operation.

## Develop your own plugins

1. Build your plugin with Maven or Gradle in its own project. Copy the JAR you reviewed to `local/`. Compute its checksum with `Get-FileHash -Algorithm SHA256 .\local\Example.jar` or `sha256sum local/Example.jar`.
2. Copy [examples/project.json](examples/project.json) to `examples/project.local.json`. Enter the plugin name from its manifest, the JAR path relative to the configuration file, the lowercase SHA-256 hash, and the exact in-game commands you want to allow.
3. Append `"--project", "C:/dev/tickbridge/examples/project.local.json"` to the server arguments, adjusting the path for your machine. Reconnect your MCP client and call `mc_lab` with `fresh`.
4. Check the `plugins` field in `mc_inspect` and review the startup messages with `mc_logs`. Run a command as the player, wait for the menu, and verify the result with `mc_scenario`. See [the plugin integration test](test/project.mjs) for a working example.
5. After each change, rebuild the JAR, update the checksum, and start a new MCP process. Use `restart` to reopen the same test world with the JARs already staged for that run.

The coding agent edits and builds your plugin in its usual workspace. Tickbridge runs the in-game tests and reports what happened. Its MCP tools expose no shell, arbitrary file access, or server console.

## Keep agent requests small

- Add `--compact` to the MCP arguments to load short tool descriptions. Call `mc_describe` for the exact fields of an operation.
- Use `mc_act` with `brief: true` for a position, menu reference, and event marker. Request `mc_observe` when you need the full inventory.
- Use `mc_snapshot` to read several blocks or compare selected client and server fields in one call. Use `mc_events` or `mc_logs` with `waitMs` to receive changes without repeatedly polling.
- Add `--suite` and an absolute JSON path to expose preconfigured tests through `mc_case`. Use `mc_metrics` to check latency, reply size, and Observer traffic.

## Connect to a running server

For a plugin-free, version-specific connection, use `node server.mjs --attach local/attach.json` with an [operator-selected target](docs/verification.md#attach). Attach exposes player controls within the granted permissions. Server management, Studio, pack generation, lab purchases and Observer tools are absent.

Run `node server.mjs --profile 263 --target examples/target.json` to connect to a server you already operate. The [sample target](examples/target.json) lets a test player join, observe, and leave at `127.0.0.1:25565`. Grant further permissions individually. Remote connections require Microsoft authentication. The automated tests cover local offline sessions.

## Further reading

- [Tools, events, and limits](docs/agent.md)
- [Feature proposal for agent screenshots](docs/screenshot-plan.md)
- [Reusable scenarios and test reports](docs/suites.md)
- [Benchmarks and measurement method](docs/performance.md)
- [Source review and implementation decisions](docs/research.md)
- [Security model and operating modes](SECURITY.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Dependencies and sources](THIRD_PARTY.md)

Tickbridge stores local worlds and plugins under `runtime/`. Each run gets its own world directory. The pull request workflow runs offline contracts. A separate manual workflow targets a trusted Windows lab with a pre-existing, operator-approved EULA file. Neither workflow publishes results.

Tickbridge is an independent voxelstead project with no affiliation to Mojang or Microsoft.

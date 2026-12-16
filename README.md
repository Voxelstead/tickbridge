# Tickbridge

**voxelstead · Minecraft Java, Mineflayer, and the Model Context Protocol**

Tickbridge lets an AI agent play Minecraft and test Paper plugins. Mineflayer reports what the player sees, and a small Paper plugin reports what the server recorded. An agent can open a shop, click an item, compare the two inventories, and check whether the purchase survives a restart.

| Profile | Paper | Mineflayer | Protocol | Local port |
| --- | --- | --- | --- | --- |
| `263` · default | 26.3 build 277 | 26.3 via pinned community forks | 777 | 45263 |
| `261` | 26.1.2 build 74 | 4.39.1 with the 26.1 client | 775 | 45261 |

Both profiles connect directly to Paper. See [profiles.json](profiles.json) for download URLs and SHA-256 checksums. The [dependency notes](THIRD_PARTY.md) explain which forks power the 26.3 port.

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
```

For the second profile, repeat those three commands with `261`. If you edit the bundled Java plugins, stop Paper and run `node cli.mjs build --profile 263` for the default profile. The lab binds to `127.0.0.1`. Keep the port private and use isolated test data.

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

## Connect to a running server

Run `node server.mjs --profile 263 --target examples/target.json` to connect to a server you already operate. The [sample target](examples/target.json) lets a test player join, observe, and leave at `127.0.0.1:25565`. Grant further permissions individually. Remote connections require Microsoft authentication. The automated tests cover local offline sessions.

## Further reading

- [Tools, events, and limits](docs/agent.md)
- [Security model and operating modes](SECURITY.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Dependencies and sources](THIRD_PARTY.md)

Tickbridge stores local worlds and plugins under `runtime/`. Each run gets its own world directory. The GitHub workflow runs on pull requests or on demand and requires no EULA acceptance. Live Paper tests run locally.

Tickbridge is an independent voxelstead project with no affiliation to Mojang or Microsoft.

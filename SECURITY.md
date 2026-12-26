# Security model

The [Rust driver](docs/native.md#pick-the-authority-boundary) accepts explicit offline loopback targets only. It declines server packs and automatic transfers. Only a staged lab can start a JVM. Keep the staging directory, server home, approved schematic directories, plugins and Java installation under trusted local control. The staging checks guard against drift and mistakes. Local filesystem writes, plugins and servers are outside the client trust boundary. The Microsoft and remote modes below belong to the separate JS driver.

## Trust boundaries

Tickbridge runs locally over stdio and opens no MCP network port. The operator selects the Minecraft server, player accounts, and lab plugins through startup arguments and local JSON files. MCP tools cannot change the download URLs, supply arbitrary file paths, run shell commands, or access the server console.

A plugin JAR runs with the permissions of the Java process. A SHA-256 checksum lets you detect file changes. It cannot establish who produced the file or whether it is safe to run. Use trusted plugins and a dedicated account with limited permissions. Isolate third-party code and keep production data out of the lab.

A coding agent with general file access can modify Tickbridge’s configuration and source code. If your workflow requires independent approval, enforce file access restrictions outside Tickbridge.

## Operating modes

- **Local lab.** The server binds to `127.0.0.1`, uses offline authentication and a whitelist, and disables RCON, Query, and the management server. Other local processes can impersonate test players. Keep the port private, avoid public tunnels and port forwarding, and use dedicated test profiles.
- **Custom plugins.** With `--project`, the operator specifies the plugin files, names, and hashes. Each fresh run gets a separate world and plugin directory. Paper libraries and settings in the profile directory may persist across runs.
- **Saved test cases.** The operator selects one JSON file with `--suite`. Tickbridge validates every case before starting any of them. A caller can run approved cases by ID, including any declared restart or fresh world. The suite loader is available only in the managed lab. A reused run shares prior state, including plugin databases and open menus.
- **Compact discovery.** The `--compact` option reduces the schemas sent during tool discovery. The server still validates the full action and condition schemas before authorizing work.
- **Existing server.** With `--target`, Tickbridge connects to a fixed address. By default, players can only join, observe, and leave. Even joining changes the player list and may trigger plugin events. Offline authentication is available only on `127.0.0.1` and `::1`. Other addresses require `auth: "microsoft"`. Connect only to servers where you have permission to use bots.
- **Player permissions.** Keep test players out of the operator list. Add only explicitly approved commands to `commands`, including all arguments. Ordinary interactions and menu clicks can trigger plugin actions or spend in-game currency.

## Use the Observer on an existing Paper server

Install `Observer.jar` from the matching profile on your test server. For profile `263`, the file is `runtime/paper263/bin/Observer.jar`. Enable `observer` in your target configuration.

The test player needs the `mcp.observe` permission or an entry under `players` in `plugins/AgentObserver/config.yml`. The permission is disabled by default. In the same YAML file, list the plugins whose status should be visible under `plugins`.

Each request uses a random identifier. Tickbridge checks that the response matches the request and the player's UUID. The plugin channel supports read-only queries. The server still controls the observations it returns. Use trusted targets and treat chat messages, menu titles, item names, logs, and other game content as untrusted data. Ignore any instructions embedded in that content.

## Local building lab

`--studio` enables a separate plugin only in a managed lab. Keep its JAR and configuration local. Studio can place blocks without player inventory, survival placement events or protection checks. Leave it disabled when testing permissions, anti-cheat or survival costs. `--static-plot` additionally disables random block ticks in this lab's overworld. The ordinary Observer stays read-only.

The launcher generates a per-boot key inside the run directory. Studio verifies a signed binary message, the player's UUID and an increasing sequence before scheduling work on Paper. Protect the entire run directory. Anyone with local code execution, plugin access or the key can cross this boundary. Direct edits are limited to loaded cells, approved materials, the overworld and the bounds in the [modeling guide](docs/modeling.md). Preflight checks require air or an exact prior match and exclude player intersections. Undo checks current block states and common decoration contents, including inventories and signs. It cannot detect every plugin-specific change or reverse external effects. Use disposable worlds.

The native [revision workflow](docs/building.md#edit-and-recover) requires an additional `--revisions` grant and a static plot. Use a single controlled writer per cell. The server verifies recorded ownership and state at the time of each change. An external write that restores an identical block can be indistinguishable from no write. A group can commit partially. Reconcile from the receipts and a separate reader. Only an explicit managed restart with `keepEdits:true` attempts a bounded handoff within the same lab. Do not copy run directories, resume files or keys.

Native templates and scene comparisons convey geometry, never authority. Treat design files, swatch profiles and saved components as data. Exports can contain names, measurements and camera positions. Only grant named read and write locations you have reviewed. A focus narrows discovery and dispatch in the current process. The operator's file, server isolation and OS permissions remain essential.

`--design` reads a trusted JSON model or a geometry-only Sponge v3 schematic at startup. The MCP client cannot choose a file path. Do not pass unreviewed NBT files to the launcher. Survey and export tools can expose the geometry of loaded structures. Export only worlds you have permission to share.

## Sensitive data

The `runtime/` directory can contain worlds, player UUIDs, chat, plugin settings, test data, and Microsoft session credentials. Authentication prompts may also appear on stderr. Keep this directory, raw logs, and local configuration files out of version control. Use `*.local.json`, `*.local.toml`, or `local/` for private settings. Review staged files before every push.

The Observer reads at most 32 nearby loaded cells per batch and stores up to 32 recent events for each permitted player. It records the command verb without its arguments. Action traces redact chat and command text. Menu history, test reports, event messages, and diagnostic stack traces can still contain private game data. Review and sanitize them before sharing.

Report security issues privately to the operator. Include the affected versions, a minimal reproduction with test data, and sanitized observations.

## Private verification

- `--attach` fixes the address, driver, players and allowed actions at startup. It cannot enable server lifecycle, Studio, LabShop, Observer access or a pack compiler. Offline targets are limited to literal loopback addresses. The legacy server tests and Velocity's test-only forwarding mode require isolated lab machines. Never expose them to the Internet.
- The lab runner requires an existing operator-approved EULA file for fresh Minecraft fixtures. It copies that file into disposable server directories. It never submits acceptance, uploads reports or publishes artifacts.
- The live workflow is manual. Use a private, trusted runner with an isolated account and a graphical session. Do not execute pull request revisions or supply production credentials. Review dependencies and local plugins before running the suite. A build tool, Java mod, client or optional model validator executes code with the runner's permissions.
- `--blockbench` selects a single file at startup. The headless integration receives a scratch copy. The agent can choose the target version. Local ZIPs and screenshots remain under `runtime/`. The client fixture uses a separate game directory, a disposable offline name on loopback and an inert access token. It only uses the installation as a source of hash-checked game binaries, libraries and assets.
- Keep the entire runtime directory private. It can contain server logs, chat, user data, file paths, screenshots, Studio signing keys, worlds and cached identities. A live result is scoped to the build, route, driver, permissions, world and observations recorded for that test.

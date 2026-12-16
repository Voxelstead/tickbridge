# Security model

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

## Sensitive data

The `runtime/` directory can contain worlds, player UUIDs, chat, plugin settings, test data, and Microsoft session credentials. Authentication prompts may also appear on stderr. Keep this directory, raw logs, and local configuration files out of version control. Use `*.local.json`, `*.local.toml`, or `local/` for private settings. Review staged files before every push.

The Observer reads at most 32 nearby loaded cells per batch and stores up to 32 recent events for each permitted player. It records the command verb without its arguments. Action traces redact chat and command text. Menu history, test reports, event messages, and diagnostic stack traces can still contain private game data. Review and sanitize them before sharing.

Report security issues privately to the operator. Include the affected versions, a minimal reproduction with test data, and sanitized observations.

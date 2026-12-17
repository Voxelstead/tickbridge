[Tickbridge](../README.md) / [Documentation](README.md) / Troubleshooting

# Troubleshooting

If the agent cannot find any Tickbridge tools, start with the [MCP connection check](clients.md#check-the-connection). If it can call `mc_status`, compare the reported profile, mode and grants with the intended target before restarting a server.

## Installation and startup

| Message | What to check |
| --- | --- |
| `JDK_25_REQUIRED` or `ENOENT` for `javac` | Set `JAVA_HOME` to a JDK 25 installation. Make sure the process launched by your MCP client receives the same environment variable. |
| `MISSING_DRIVER` or `DRIVER_MISMATCH` | Run `npm ci --ignore-scripts` in both the repository root and `drivers/261`. Check the second installation with `node cli.mjs doctor --profile 261`. |
| `NOT_PREPARED` | If you accept the Minecraft EULA, run `prepare` for the selected profile. Run `build` after editing the Java source of the bundled plugins. |
| `PROFILE_BUSY` | Stop the server through `mc_lab` with `stop` or press Enter in the CLI window. Check the process ID in `runtime/paper<ID>/owner.lock`. Rename a stale lock file only after confirming that both the launcher and its Java process have stopped. |
| `HASH_MISMATCH` | Verify the source and checksum of the named file. For an intentional plugin update, review the new build, update the local configuration, and restart the MCP process. |
| `START_FAILED` or `START_TIMEOUT` | Check port availability, free memory, internet access on first launch, and `runtime/paper<ID>/logs/latest.log`. |
| `PLUGIN_NOT_ENABLED` | Search `mc_logs` for `Inactive plugins`, `ERROR`, and the plugin name. Check the name in the manifest, the API version, and any dependencies. |
| `WRONG_PROTOCOL` or `WRONG_TEST_SERVER` | Check the target address and version profile. Another process or a proxy may be answering on that port. |
| `OBSERVER_UNAVAILABLE` | Check the Observer version, the permitted player name, the player's permission, and whether the plugin messaging channel is available. |
| `OBSERVER_UPGRADE_REQUIRED` | Rebuild the bundled plugins for the selected profile and restart Paper. For an existing server, deploy the matching Observer JAR. |
| `STALE_CURSOR` or `TRACE_GAP` | Capture a new client or Paper marker. Reconnecting, restarting, and overflowing the bounded history invalidate old markers. |
| `AMBIGUOUS_ITEM` | Inspect the candidate slots. Add the expected title, display text, lore, count, slot, or a zero-based `nth`. |
| `INVALID_BLUEPRINT` | Read `detail.errors` and `detail.materials`. Clear conflicting cells manually or adjust the plan, then preview again. |
| `BUILD_INTERRUPTED` or `TRANSFER_MISMATCH` | Compare the current world and inventory with Paper. Prior placements or transfers may already have succeeded. |
| `DUPLICATE_LANE` or `NONCONTIGUOUS_GROUP` | Keep each `together` group contiguous and give each step in it a distinct player. |
| `INVALID_SUITE` or `MISSING_CHECKPOINT` | Review the [suite format](suites.md). Capture a checkpoint for the same player before checking a relative Paper event or elapsed ticks. |

The default lab ports are 45263 for profile `263` and 45261 for profile `261`. The first launch can take longer while Paper downloads additional files. Allow at least 180 seconds for MCP calls that start the server. Increase the timeout for scenarios that combine several long-running actions.

## During a test

Start with `mc_diagnose` for the latest boot. Review the deepest reported cause, application frame, and plugin hashes. Use `mc_logs` with the message text to examine the surrounding events. A version-check error on a development server without internet access can coexist with a successful startup. Verify readiness, enabled plugins, and the actual in-game result independently.

- If you receive `STALE_VIEW`, call `mc_observe` again. Verify the slot and item in the current menu before using the new reference.
- For `CONDITION_TIMEOUT`, check `detail.actual` for the last observed value. Compare it with `mc_inspect` and the events recorded after the original marker.
- If a call returns `NOT_ALLOWED`, review the permissions and commands listed by `mc_status`.

For an interactive terminal, you can use `npm start`. In your MCP client configuration, launch `server.mjs` directly with `node` to keep stdout reserved for JSON-RPC. A quiet server may simply be waiting for the client to initialize the connection.

## Reproduce a test

After a successful run, `node test/live.mjs 263` writes a report to `runtime/proof-263.json`, and `node test/project.mjs 263` writes one to `runtime/project-263.json`. For Paper 26.1.2, replace `263` with `261` in the commands and paths. The project test loads the example JAR through the standard project configuration, opens the shop with an approved command, and interacts with the menu using generic actions.

Each new run uses disk space under `runtime/paper<ID>/runs/`. Back up any worlds you need and stop the server before removing your completed test runs. If a process ends unexpectedly, check whether its Java process is still running first.

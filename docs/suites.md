[Tickbridge](../README.md) / [Documentation](README.md) / Suites

# Reusable plugin tests

## Choose how to run a test

| Goal | Entry point |
| --- | --- |
| Explore a running session | Call `mc_observe`, `mc_snapshot`, and `mc_act`. |
| Execute an ordered test on connected players | Send a `steps` array and a new `requestId` to `mc_scenario`. |
| Let an agent run a saved regression case | Start the MCP server with `--suite` and call `mc_case` by ID. |
| Test a packaged plugin across both versions | Run the suite CLI. It starts a separate MCP client and lab for each selected profile. |

## Run the sample

Prepare the selected profiles first, following the [setup guide](getting-started.md#prepare-both-paper-profiles). Run from the repository root.

```sh
node suite.mjs examples/suite.json --profile 263
node suite.mjs examples/suite.json --profile both --parallel
```

The [sample suite](../examples/suite.json) contains four related cases. The first creates a world and makes a purchase. The next two reuse the server and verify each player's state. The final case restarts the server and checks persistence. Run them in order.

To expose the same cases to an MCP client, start `node server.mjs --profile 263 --compact --suite examples/suite.json`. Use an absolute suite path if the client's working directory differs. Call `mc_status` to inspect `cases` and `suiteDigest`. To run the first case, call `mc_case` with this input.

```json
{"id":"shop-purchase","requestId":"check-001"}
```

The MCP process keeps the lab running between cases. When finished, call `mc_lab` with `stop`. The suite CLI handles shutdown automatically.

## Start modes

| Mode | Effect |
| --- | --- |
| `fresh` | Default. Disconnects the lab players, stops Paper, and creates a new run with its own world and plugin directory. |
| `reuse` | Keeps a ready server, connected players, and existing state. Starts the current run if necessary. |
| `restart` | Disconnects players and restarts the current run with its existing world and staged plugin files. |

Only the managed lab accepts suites. Each file may contain up to 40 uniquely named cases and must fit within 512 KiB. Each case takes 1–24 steps. The operator supplies the file at launch. Tickbridge validates all cases against configured players, commands, and permissions before running any case. It expands `"$product"` only in `item` and `expected` fields using the current profile's example material.

When testing a custom plugin, copy the [project template](../examples/project.json) to a local configuration and provide your own suite. The example shop actions require `shop: true`. The general menu, event, inventory, and command operations also work with the shop disabled.

```sh
node suite.mjs local/my-suite.json --profile 263 --project examples/project.local.json
```

## Design a case

Supply a `player` and one of `action`, `expect`, or `checkpoint: true` on every step.

- Capture a checkpoint immediately before the action whose Paper events you want to inspect. Use `since_checkpoint` with the event `action` and optionally `target` or `cancelled`. Use `elapsed_ticks` with a positive `count` to wait for the real server tick. Set `timeoutMs` high enough for slow ticks.
- Use `response` with `contains` to check messages received since the most recent action by the same player. This includes messages that arrived before the action returned.
- Use `locator` to wait for a unique matching item. Click with `select` and the captured `"$menu"` reference. `nth` indexes the matching items from zero. The server rejects stale references before a click.
- Give consecutive steps the same `together` value to start them concurrently. Use distinct players within a group. All started steps settle before the next group. A failure stops subsequent groups and reports completed and failed lanes.
- A case that depends on a previous purchase must start with `reuse` or `restart` and run in the same MCP process. Use `fresh` when the case needs an independent world.

## Inspect failures

The CLI creates `runtime/suites/<run-id>/results.json` and `junit.xml`. The JSON includes the profile, Paper build, suite digest, plugin hashes, case durations, and per-step results. A failed step includes its zero-based index, the player's last observed state where available, and the original error. Inspect `mc_trace`, `mc_events`, `mc_diagnose`, and `mc_logs` while a lab is running for more context.

The CLI stops each profile at its first failed case and exits with a nonzero status on failure or interruption. An already started change may have completed. Verify the state before retrying. Keep reports private if they contain user data or plugin messages.

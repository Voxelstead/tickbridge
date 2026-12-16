# Using Tickbridge

## Architecture

One stdio process manages a version profile, its players, and optionally a local Paper instance. Mineflayer keeps each player connected between tool calls. An agent can record a baseline, perform an action, wait for a change, and check the result against Paper’s view of the world.

| Component | Responsibility |
| --- | --- |
| [server.mjs](../server.mjs) | MCP tools, the `tickbridge://status` resource, and the `verify-plugin` prompt |
| [config.mjs](../src/config.mjs) | Driver selection, server targets, player accounts, plugins, and permissions |
| [paper.mjs](../src/paper.mjs) | Checksums, local startup options, isolated worlds, readiness checks, and shutdown |
| [player.mjs](../src/player.mjs) | Player sessions, state, menu references, events, and comparisons with Paper |
| [actions.mjs](../src/actions.mjs) | Interactions, movement, pathfinding, crafting, and condition checks |
| [scenario.mjs](../src/scenario.mjs) | Ordered multiplayer tests and step-by-step failure reports |
| [AgentObserver](../plugins/Observer/Observer.java) | Observations collected on Paper’s main thread and returned over `agentlab:inspect` |
| [LabShop](../plugins/LabShop/LabShop.java) | Sample shop with menu-based purchases, inventory changes, and persistent balances |

## Tools

Call `tools/list` for the full input schemas. Every tool that changes state requires a `requestId`. Match player names exactly as they appear in `mc_status.players`, including capitalization.

| Tool | What it does |
| --- | --- |
| `mc_status` | Lists the profile, permissions, commands, players, lab status, and remaining request capacity. |
| `mc_lab` | Controls local Paper. `start` opens the current run, `stop` shuts it down, `restart` preserves the world and plugin data, and `fresh` creates a new run. |
| `mc_logs` | Returns up to 64 local Paper log lines. Filter with `level` or `contains` and optionally pass a `cursor`. |
| `mc_session` | Connects a player with `join` or disconnects them with `leave`. |
| `mc_observe` | Reads position, health, inventory, the item on the cursor, the open menu, the sidebar, and the event marker. |
| `mc_inspect` | Asks Paper for player state, plugin versions, ticks per second (TPS), milliseconds per tick (MSPT), recent events, and optionally a nearby block. |
| `mc_scan` | Scans loaded chunks. Choose `surroundings`, `entities`, `block` with `at`, or `blocks` with `match`. |
| `mc_registry` | Searches `items`, `blocks`, or `entities` by name using `query`. |
| `mc_act` | Performs one action and returns the resulting state and the event marker captured before the action. |
| `mc_wait` | Waits for a condition or a timeout. A mismatch includes the expected and observed values. |
| `mc_events` | Reads events using `session` and `after`. For the next page, set `after` to the returned `cursor`. |
| `mc_trace` | Lists recent actions, error codes, and the corresponding event sequence numbers. |
| `mc_cancel` | Interrupts an action or scenario. You may need to reconnect the player afterward. |
| `mc_scenario` | Runs 1–24 steps in order. Checks all permissions before the first action and stops at the first failure. |

With `--target`, the tool list omits `mc_lab` and `mc_logs`. The `mc_inspect` tool requires the Observer and uses the existing player connection.

## Actions and limits

Pass `player`, `requestId`, and an `action` object to `mc_act`. Omit the `minecraft:` prefix from registry names in inputs. Supply absolute integer coordinates in `[x,y,z]` order.

| Permission | Actions | Details |
| --- | --- | --- |
| `move` | `look`, `jump`, `walk`, `goto` | Walk for 50–3,000 ms. Pathfinding targets must be within 48 blocks. A radius of 0 requires the exact target block. The pathfinder cannot dig or place scaffolding. |
| `inventory` | `equip`, `click`, `close` | A click needs the latest menu `ref`, a `slot`, and the `expected` item. Supported buttons are `left`, `right`, and `shift_left`. |
| `build` | `place`, `dig` | Place a block in an empty space next to a supporting block or dig the expected block within reach. `against` specifies the direction of the supporting block and defaults to `down`. |
| `craft` | `craft` | Specify the `item` and 1–8 crafting operations. Use `table` for the coordinates of a crafting table within reach. |
| `interact` | `activate`, `interact` | Use `at` to select a block or `entityId` to select an entity. Supply the expected type in `expected`. Interactions can open menus. |
| `chat` | `chat` | Send a single line of text without a leading slash. |
| `commands` | `command` | Send an exact command from the operator configuration, including all arguments. |
| Test shop | `home`, `shop`, `buy`, `balance` | Available when the lab shop is enabled. Choose `regular` or `last` for `offer`. The limited offer can be purchased only once per world. |

After sending a command, check whether the plugin accepted it and whether the intended change occurred. See [test/project.mjs](../test/project.mjs) for an example using generic menu actions.

## Write reliable tests

1. Read `mc_status` and decide what starting state the test needs. Each new MCP process starts its first lab run with a new run ID.
2. Save `mc_observe.marker` as the starting point for later event checks. You can also use `mc_act.before` for the marker taken immediately before an action.
3. Call `mc_wait` with a condition of type `position`, `block`, `inventory`, `menu`, `closed`, `message`, or `event`. The last two require `session` and `after` so that older events cannot satisfy the check.
4. Use `paper_block` or `paper_inventory` to verify a condition on the server. The `mc_inspect` tool also compares positions, item counts, and an optional block. Network latency can cause a brief discrepancy after a click. Read both sides again if they disagree.
5. If a step fails, the `detail` object in `STEP_FAILED` includes the zero-based step index, player, cause, and completed steps. Earlier changes remain in effect.

### Menu references

A menu reference contains the session and revision. Opening or closing a menu or updating a slot can invalidate the reference. In a scenario, `"$menu"` refers to the latest menu captured for that player. After a custom command opens a menu, add an explicit `menu` condition before clicking.

### Multiple players

The lab allows one change at a time per player. A scenario reserves all participating players. To test simultaneous actions, send separate `mc_act` requests for different players, as in the [concurrent purchase test](../test/live.mjs). Paper processes the purchases one at a time on its main thread.

## Retries and observation limits

- Each MCP process remembers the results or errors of up to 1,024 write requests. Reusing an ID with the same validated arguments returns the original result. Changing the arguments produces `REQUEST_CONFLICT`. Starting a new MCP process clears this history.
- The event log holds 256 entries per connection, the Paper log holds 600 lines, and the action trace holds 100 entries per player. After `TRACE_GAP` or `STALE_CURSOR`, take a new snapshot.
- The Observer reports up to 16 recent player events, totals items in the main inventory, and checks loaded blocks within eight blocks of the player. The totals exclude equipped armor, the offhand slot, and items on the cursor.
- A `cancelled` inventory click means Paper suppressed the default Minecraft behavior. A shop plugin can still complete the transaction. Check the resulting inventory and balance.
- After `TIMEOUT_UNKNOWN_OUTCOME` or `CANCELLED`, reconnect if necessary and check what happened before trying again. Disconnecting cannot undo a click the server already processed.

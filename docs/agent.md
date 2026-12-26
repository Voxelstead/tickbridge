[Tickbridge](../README.md) / [Documentation](README.md) / MCP tools

# Using Tickbridge

For the Rust server, use [the native workflow](native.md#work-in-verified-steps) and [building guide](building.md). The catalog below applies to the JS driver.

[First agent session](../AGENTS.md) · [Client setup](clients.md) · [Tools](#tools) · [Actions](#actions-and-limits) · [Recovery](#when-a-request-fails)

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
| [suite.mjs](../src/suite.mjs) | Preflight checks, case lifecycle, and JUnit reports |
| [observer.mjs](../src/observer.mjs) | Read batching, cancellation, and Paper event cursors |
| [planning.mjs](../src/planning.mjs) | Map slices, route previews, recipes, and construction plans |
| [terrain.mjs](../src/terrain.mjs) | Loaded volumes, site selection, saved references, cross sections and block-state comparisons |
| [model.mjs](../src/model.mjs) and [materials.mjs](../src/materials.mjs) | Procedural shapes, repeatable palettes, transforms and building details |
| [render.mjs](../src/render.mjs) and [camera.mjs](../src/camera.mjs) | Orthographic and perspective previews with depth testing |
| [schematic.mjs](../src/schematic.mjs) | Sponge v3 imports and exports |
| [studio.mjs](../src/studio.mjs) and [Studio](../plugins/Studio/Studio.java) | Opt-in signed lab edits, preflight checks, verification and undo |
| [menu.mjs](../src/menu.mjs) | Visible item labels, menu history, and strict selectors |
| [AgentObserver](../plugins/Observer/Observer.java) | Observations collected on Paper’s main thread and returned over `agentlab:inspect` |
| [LabShop](../plugins/LabShop/LabShop.java) | Sample shop with menu-based purchases, inventory changes, and persistent balances |
| [evidence.mjs](../src/evidence.mjs) | Shared request limits, stale response checks and event recovery |
| [orders.mjs](../src/orders.mjs) | Resolves a lost response against the LabShop ledger before a purchase can be repeated |
| [renderer.mjs](../src/renderer.mjs) | Runs a single bounded render worker per MCP process |
| [blockbench.mjs](../src/blockbench.mjs) | Validates the configured model through optional Blockbench MCP and compiles local ZIP files |
| [conformance.mjs](../src/conformance.mjs) | Runs the same player assertions on each attach target |

## Evidence and recovery

Read `mc_status` before connecting. `capabilities` describes available integrations, `grants` contains player permissions and exact commands, `readiness` describes the current connections and lab phase, and `testStatus` records live observations for this session. A registry entry alone gives no support guarantee. Cross-version results live in the separate [matrix report](verification.md).

A successful RPC acknowledges completion of the tool call. Use `effect.status` for the action outcome. `confirmed` requires server evidence. `observed` identifies bot observations. Treat `unconfirmed` as pending until the intended postcondition is observed. A denial or a sold-out receipt means `rejected`. A scenario lists completed steps and counts assertions. Its `unconfirmed` indices identify actions whose own responses need a separate check. For parallel failures inspect `detail.index`, `done` and `otherFailures`. Earlier changes remain in the world.

An evidence record identifies the source, coverage, observation time and age at response construction. Bot reads use the local world cache. Age measures the time since reading or capturing that data. Use a fresh Paper tick for independent verification. An unloaded cell remains unknown. Preview pixels come from a model or survey. Only a client framebuffer can verify the final texture selection. A reconnect, respawn, dimension change or backend transfer invalidates old observations and region references. Refresh the session marker before retrying.

Use `mc_purchase` for the fixed LabShop offer. Pass just the player and a stable, unique `requestId`. A response loss, cancellation or reconnect requires reconciliation with that same ID. The server stores each order in the player's persistent data. Retrying queries the ledger first. One paid order remains paid across a normal restart of the same world. A fresh world has independent state. Check the buyer inventory, debit count and witness observation. Generic commands and third-party shops need their own reconciliation protocol.

### When a request fails

| Signal | How to continue |
| --- | --- |
| `OVERLOADED` | The handler rejected the call before starting it. Reduce concurrency, check `mc_status.load` and retry a read after a short delay. |
| `RENDER_BUSY` | Wait for the current frame to finish. A second grid will not be queued. |
| `STALE_OBSERVATION` | Record a new marker in the current world, reacquire any region references and inspect the intended effect before deciding whether to repeat an action. |
| `gap: true` or `TRACE_GAP` | Use the resynchronized state and the new cursor. A missing historical event cannot be inferred from this snapshot. |
| `UNRESOLVED_ORDER` | Keep the order ID and check the ledger and inventory. Issuing a new ID could authorize another debit. |

The default budget allows 32 active requests and replenishes 80 credits a second up to 192 credits. A scenario, view, model, construction or survey costs four credits. Other ordinary calls cost one. Status, metrics and cancellation stay available independently. When managing multiple processes, split the intended workload across them.

## Tools

Call `tools/list` for the input schemas. With `--compact`, use `mc_describe` for operation details. Every tool that changes state requires a `requestId`. Match player names exactly as they appear in `mc_status.players`, including capitalization.

| Tool | What it does |
| --- | --- |
| `mc_status` | Lists the profile, permissions, commands, players, lab status, and remaining request capacity. |
| `mc_describe` | Lists operations for `kind` equal to `action`, `expect`, `model` or `scenario`. Supply `op` to get one detailed input schema. |
| `mc_metrics` | Reports per-tool latency, output sizes, cache hits, failures, and Observer packets. |
| `mc_case` | Runs one [operator-defined test](suites.md) by `id` when `--suite` is configured. Check `mc_status.cases` for the start mode first. |
| `mc_diagnose` | Groups recent errors by message in the current lab boot. Returns causes, stack frames, and the staged plugin hashes. |
| `mc_lab` | Controls local Paper. `start` opens the current run, `stop` shuts it down, `restart` preserves the world and plugin data, and `fresh` creates a new run. |
| `mc_logs` | Returns up to 64 local Paper log lines. Filter with `level` or `contains` and optionally pass a `cursor`. |
| `mc_session` | Connects a player with `join` or disconnects them with `leave`. |
| `mc_observe` | Reads position, health, inventory, the item on the cursor, the open menu, the sidebar, and the event marker. |
| `mc_locate` | Waits for an item by title, item, slot, count, display name, or lore. Strict matching is the default. |
| `mc_screens` | Reads the last 1–12 menus in the current player session. Closed views are historical. |
| `mc_snapshot` | Reads selected client and server fields together and compares up to 32 blocks in a single Paper tick. |
| `mc_inspect` | Asks Paper for player state, plugin versions, ticks per second (TPS), milliseconds per tick (MSPT), recent events, and optionally a nearby block. |
| `mc_scan` | Scans loaded chunks. Choose `surroundings`, `entities`, `block` with `at`, or `blocks` with `match`. |
| `mc_map` | Reads a horizontal block layer of radius 1–20 as rows with a legend. `origin` is the northwest corner. `?` marks unloaded cells. |
| `mc_survey` | Saves a [3D region](modeling.md) and returns heights, surfaces, footing, hazards, biomes and a suggested site. |
| `mc_section` | Decodes a saved horizontal layer or vertical section with exact states. |
| `mc_palette` | Filters version-specific blocks and generates gradient brushes by shape, texture variation and color. |
| `mc_model` | Compiles a procedural model, an operator-selected design or a copy of a saved region. Reports placement conflicts and materials. |
| `mc_view` | Renders a PNG in perspective, from above or from a corner. An optional ceiling reveals interiors. |
| `mc_schematic` | Returns an embedded Sponge v3 file with geometry and an anchor offset. |
| `mc_compare` | Compares a saved reference to live Mineflayer states and pages through mismatches. |
| `mc_construct` | Applies or undoes a reviewed model in a local lab launched with `--studio`. |
| `mc_path` | Previews a path to `at` without moving. A partial or timed-out search does not establish reachability. |
| `mc_recipes` | Ranks recipes by missing ingredients for a requested `item` and `times`. Reports nearby table coordinates if needed. |
| `mc_blueprint` | Plans nearby placements, checks supplies and supports, and lists conflicts without changing the world. |
| `mc_registry` | Searches `items`, `blocks`, or `entities` by name using `query`. |
| `mc_purchase` | Buys four planks for 20 coins in LabShop. Repeating an order checks the same player's durable ledger. |
| `mc_pack` | Builds a local ZIP for one supported Minecraft version from the operator-selected Blockbench file. Requires `--blockbench`. |
| `mc_act` | Performs one action and returns the resulting state and the event marker captured before the action. |
| `mc_wait` | Waits for a condition or a timeout. A mismatch includes the expected and observed values. |
| `mc_events` | Reads events using `session` and `after`. For the next page, set `after` to the returned `cursor`. |
| `mc_trace` | Lists recent actions, error codes, and the corresponding event sequence numbers. |
| `mc_cancel` | Interrupts an action or scenario. You may need to reconnect the player afterward. |
| `mc_scenario` | Runs 1–24 steps in order. Checks all permissions before the first action and stops at the first failure. |

With `--target`, the tool list omits `mc_lab`, `mc_case`, `mc_diagnose`, and `mc_logs`. The `mc_inspect` and `mc_snapshot` tools require the Observer and use the existing player connection.

## Actions and limits

Pass `player`, `requestId`, and an `action` object to `mc_act`. Omit the `minecraft:` prefix from registry names in inputs. Supply absolute integer coordinates in `[x,y,z]` order.

| Permission | Actions | Details |
| --- | --- | --- |
| `move` | `look`, `jump`, `walk`, `goto` | Walk for 50–3,000 ms. Pathfinding targets must be within 48 blocks. A radius of 0 requires the exact target block. The pathfinder cannot dig or place scaffolding. |
| `inventory` | `equip`, `unequip`, `hotbar`, `consume` | Equip an item, free an equipment slot, select a hotbar slot from 0 to 8, or eat the expected held food. |
| `inventory` | `click`, `select`, `close` | Use the latest menu `ref`. A click needs a `slot` and the `expected` item. A selection needs a strict `selector`. Supported buttons are `left`, `right`, and `shift_left`. |
| `inventory` and `interact` | `open_container`, `transfer` | Open a storage block by `at` and `expected`. Use the resulting `ref` to `deposit` or `withdraw` 1–64 items. |
| `build` | `place`, `dig`, `build` | Place a block against a neighboring support, dig an expected block, or build up to 16 cells. `against` points toward the support and defaults to `down`. |
| `craft` | `craft` | Specify the `item` and 1–8 crafting operations. Use `table` for the coordinates of a crafting table within reach. |
| `interact` | `activate`, `interact`, `use` | Use `at` to select a block or `entityId` to select an entity. Supply the expected type in `expected`. Use the expected held item for 50–3,000 ms with `use`. |
| `chat` | `chat` | Send a single line of text without a leading slash. |
| `commands` | `command` | Send an exact command from the operator configuration, including all arguments. |
| Test shop | `home`, `shop`, `buy`, `balance` | Available when the lab shop is enabled. Choose `regular` or `last` for `offer`. The limited offer can be purchased only once per world. |

After sending a command, check whether the plugin accepted it and whether the intended change occurred. See [test/project.mjs](../test/project.mjs) for an example using generic menu actions.

## Write reliable tests

1. Read `mc_status` and decide what starting state the test needs. Each new MCP process starts its first lab run with a new run ID.
2. Save `mc_observe.marker` as the starting point for later event checks. You can also use `mc_act.before` for the marker taken immediately before an action.
3. Call `mc_wait` with `position`, `block`, `inventory`, `held`, `health`, `dimension`, `entity`, `menu`, `locator`, `closed`, `message`, or `event`. The last two require `session` and `after` so that older events cannot satisfy the check.
4. Use `paper_block`, `paper_inventory`, `paper_plugin`, `paper_tick`, or `paper_event` to check server state. Pass `mc_inspect.paperMarker` as `since` for an event. A tick check takes the marker's `generation` and an absolute `atLeast` value. Network latency can cause a brief discrepancy after a click. Read both sides again if they disagree.
5. If a step fails, the `detail` object in `STEP_FAILED` includes the zero-based step index, player, cause, and completed steps. Earlier changes remain in effect.

### Menu references

A menu reference contains the session and revision. Opening or closing a menu or updating a slot can invalidate the reference. In a scenario, `"$menu"` refers to the latest menu captured for that player. After a custom command opens a menu, add an explicit `menu` condition before clicking.

### Multiple players

The lab allows one change at a time per player. A scenario reserves all participating players. Give consecutive steps the same `together` value to start them as a group. Use a different player for each step in that group. The next group waits until all started steps have finished. You can also send independent `mc_act` requests, as in the [concurrent purchase test](../test/live.mjs). Paper processes purchases on its main thread.

## Retries and observation limits

- Each MCP process remembers the results or errors of up to 1,024 write requests. Reusing an ID with the same validated arguments returns the original result in the current context. An expired context yields `STALE_RESULT`. Cancellations have an independent pool of 8,192 IDs. LabShop purchases use the server ledger. Changing the arguments produces `REQUEST_CONFLICT`. Starting a new MCP process clears this history.
- The event log holds 256 entries per connection, the Paper log holds 600 lines, and the action trace holds 100 entries per player. After a wrap, `mc_events` returns `gap`, `historyComplete: false` and a fresh `resynchronized` player state. A Paper event assertion reports `TRACE_GAP` with a current snapshot. Resume from its marker. Historical outcomes in the gap remain unknown. After `STALE_CURSOR`, read the current state again.
- The Observer reports up to 32 recent player events, totals items in the main inventory, and checks loaded blocks within eight blocks of the player. The totals exclude equipped armor, the offhand slot, and items on the cursor.
- The per-process budget covers all players. At most 32 ordinary operations run concurrently. The token bucket refills at 80 units per second up to 192 units. Surveys, models, renders, construction and scenarios cost four units each. Other ordinary calls cost one. `OVERLOADED` rejects work before it starts. Status, metrics and cancellation stay available.
- Both `mc_events` and `mc_logs` accept `waitMs` up to 30,000. For events, `kinds` can filter the returned entries. Pass the new cursor even after an empty result. For logs, capture a cursor from `mc_status.paper.log` before the triggering action. If you request a wait without a log cursor, it starts at the end of the current log.
- A `cancelled` inventory click means Paper suppressed the default Minecraft behavior. A shop plugin can still complete the transaction. Check the resulting inventory and balance.
- After `TIMEOUT_UNKNOWN_OUTCOME` or `CANCELLED`, reconnect if necessary and check what happened before trying again. Disconnecting cannot undo a click the server already processed.

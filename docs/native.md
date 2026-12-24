# Tickbridge native

This is the Rust stdio server. Use it for local Java Edition development with one to eight independent players. Use [the JS driver](getting-started.md) for Microsoft authentication, older wires, Mineflayer-specific physics, the file suite runner or the Blockbench pipeline. Both can run directly. Each managed profile has a single owner.

## Start without Minecraft

A Rust 1.88+ toolchain and its platform linker are sufficient to build the executable. It contains the version tables. The example grants observation and session management only. Discovery, status and offline model previews do not connect to a game.

```sh
cargo build --release --locked
target/release/tickbridge --version
target/release/tickbridge --versions
target/release/tickbridge --check examples/native-attach.json
```

Use `target\release\tickbridge.exe` on Windows. Set the client's stdio command to the **absolute** executable path and its arguments to `["--attach","/absolute/path/to/attach.local.json"]`. Copy [the example](../examples/native-attach.json) to that local file first. The client owns stdin and stdout. Running the command by hand without a client waits for JSON-RPC.

Optional Node 24 helpers print settings or exercise a real client connection. Use `npm ci --ignore-scripts` for the JS SDK probe. The Codex check uses an isolated home, creates an ephemeral thread and sends no model turn.

```sh
node tools/mcp-config.mjs codex --native --attach examples/native-attach.json
node tools/check-mcp.mjs --native --attach examples/native-attach.json
node test/codex.mjs
```

The settings helper also supports `claude`, `cursor`, `gemini`, `copilot`, `vscode` and `stdio`. Add `--binary FILE` for a relocated executable. Merge only the generated entry. Preserve existing settings and reload MCP in the client. Check `mc_status` before joining. The optional checks leave the user's configuration alone.

## Pick the authority boundary

| Mode | Operator input | What becomes possible |
|---|---|---|
| `--attach FILE` | Explicit version, loopback IP, offline auth, players | Player-side protocol observations, granted actions and simulations |
| `--target FILE` | Same plus `observer: true` and a trusted matching Paper Observer | Independent snapshots and Paper conditions |
| `--lab FILE` | Generated `native.json` for a prepared isolated run | Start, stop, restart, logs, project plugins and optional Studio or LabShop |
| `--check FILE` | Any of the above settings | Validate configuration and print status. Lab artifact checks happen at start. |

A private attach file can look like this. Change the name, version and port to match the authorized test server.

```json
{
  "version": "26.4.1", "host": "127.0.0.1", "port": 25565,
  "auth": "offline", "players": ["LabAlice", "LabBob"],
  "allow": ["move", "inventory", "interact", "craft"],
  "commands": ["/list"]
}
```

- Bind offline servers to loopback. Tickbridge refuses remote destinations, encrypted login, automatic server transfer, required client mods and automatic terms acceptance. It declines server resource packs. No MCP argument can grant a command, change the target, run a shell, supply a path or accept the EULA.
- `marker` optionally requires a marker in the visible status description. It guards against mistakes. Only use trusted servers. For explicitly tested translation set `route: "via"` and `backend` to the real server release, keeping `version` at the client release. Translation and direct support are distinct.
- For `--target` also set `observerBuild` to pin a Paper build. Check the observer channel and permissions in [the plugin](../plugins/Observer/Observer.java). Do not use a Paper plugin on Folia. A nonce, player identity, build, world and generation bind the observation to the session. A malicious server still controls the answers.
- Explicit grants are `move`, `inventory`, `interact`, `craft`, `build`, `combat` and `chat`. Commands require exact entries with the leading slash. Chat cannot issue commands. Server text, item names, book contents and logs are untrusted data.
- The [verification record](native-verification.md) separates login, gameplay, proxy, mod and lifecycle tests. Untested combinations and future releases are unknown.

## Run a Paper development cycle

Set `JAVA_HOME` to a full JDK 25. Install Node 24 and run `npm ci --ignore-scripts` once in this checkout. Only prepare an isolated server after the operator has read and accepted the [Minecraft EULA](https://www.minecraft.net/en-us/eula) for it. Never ship a consent file.

| Profile | Pinned Paper | Use |
|---|---|---|
| `263` | 26.3 build 277 | Default for both drivers and the 2.0 comparison |
| `261` | 26.1.2 build 74 | Both drivers. Also install `npm ci --prefix drivers/261 --ignore-scripts` for JS |
| `264` | 26.4.1 build 88, [beta](https://fill.papermc.io/v3/projects/paper/versions/26.4.1/builds/88) | Opt-in managed server for Rust. JS 26.4.x remains restricted to attach |

For the default profile run the commands below. For `261` change the profile throughout. For `264` use `node fixtures/prepare.mjs 264` with the absolute path of your existing acceptance file in `TICKBRIDGE_EULA_FILE`, then `node tools/native-prepare.mjs --profile 264 --studio --static-plot`. The JS `cli.mjs` managed modes stay on `261` and `263`.

```sh
node cli.mjs doctor --profile 263
# Only with explicit acceptance and permission to record it
node cli.mjs prepare --profile 263 --accept-eula
node tools/native-prepare.mjs --profile 263 --studio --static-plot
```

The last command checks the prepared files, builds or reuses the Java plugins and prints the absolute path to a fresh run's `native.json`. Omit the last two flags to disable Studio. To stage a reviewed plugin instead, build it in its own repository and pass `--project project.local.json` as in [the project guide](getting-started.md#test-your-own-plugin). Pin the exact JAR hash and any necessary commands. A plugin runs with the operator's OS permissions. A hash identifies its bytes and does not sandbox it.

Use `node tools/mcp-config.mjs codex --native --lab FILE` and `node tools/check-mcp.mjs --native --lab FILE` with that manifest. The runtime starts the JVM itself on demand. A run contains private data including the Studio key when enabled. Keep the entire run under the ignored `runtime` tree. Use an idle profile and a new stage after changing a JAR. Point the client at that new file. A restart of the **same** stage preserves the world, checks pinned artifacts again and clears old player sessions.

1. Call `mc_lab` with `{"op":"start","requestId":"boot-1"}`. Wait for readiness. Inspect `mc_logs` with `{"diagnose":true}` for current-boot failures, the last nested cause, a candidate application frame and pinned JAR hashes. Use `contains` to filter. Raw logs have an exclusive `after` cursor, `level` and `limit`. The 600-line buffer can have gaps. Treat every log as private even after redaction.
2. Run the workflow below. For an independent check select `mc_snapshot` fields from `pose`, `vitals`, `inventory`, `menu`, `plugins`, `performance`, `events` and `blocks`. Pass up to 32 block coordinates within eight blocks. Missing observations give `null`. A read may take a server tick.
3. For the bundled shop, `mc_purchase` accepts `player`, `order` and `requestId`. A successful order buys four profile planks for 20 coins. Keep `order` and `player` fixed for the same purchase across disconnects or restarts of this run. For an exact retry keep `requestId`. If the result is uncertain, reconcile that same order with a fresh request ID. `reconciled: true` means the order was already paid. `units` is the current storage total, `debits` the total number of purchases. Arbitrary plugin menus have no such guarantee.
4. Stop with `mc_lab` and `{"op":"stop","requestId":"stop-1"}`. A normal stdin close also requests shutdown. If an OS kill left an owner file, verify the recorded PID, child JVM and profile are idle before manual recovery.

For a design session, pass `--design FILE` when staging. A JSON design or matching Sponge v3 file becomes a private geometry snapshot with the read alias `design`. Only a new stage picks up source file edits. An optional `--export ALIAS=FILE.schem` grants creation of one named file. Repeat it with distinct aliases and new destinations if needed. Omit it for read-only file access.

```sh
node tools/native-prepare.mjs --profile 263 --studio --static-plot --design examples/lodge.json --export built=runtime/lodge-built.schem
```

### Build the example lodge

Start the prepared example lab with `mc_lab`. Follow [the two-player example](#work-in-verified-steps) to join. Use a fresh `requestId` for each write.

1. For both players, issue the allowed command `/labhome` with the response condition `LAB HOME`. Floor the builder's `mc_snapshot` server pose to get `x, y, z`. This avoids starting from a random spawn point.
2. With each player, call `mc_survey` on `origin: [x+3, y, z-10]`, `size: [27,20,21]` and `waitMs: 9500`. Require 11,340 known air cells. Pick a different site if the plot is occupied.
3. Call `mc_schematic` with `op: "load"`, `name: "design"` and the builder's survey `ref`. Review the simulated model with `mc_view`. Check that the plan has 1,596 missing cells and no unsupported materials. Use the **plan** reference for `mc_construct`.
4. After the approved `apply`, check `verified`, `synced` and `mc_compare` against the plan. Compare the second player's original capture against live state. Use its `against` reference with `mc_schematic`, `op: "save"` and `name: "built"` to save that player's observation. To preserve the design anchor pass `offset: [-13,0,-9]`.
5. Undo with the builder's plan reference and compare both original captures with live state again. Stop the lab. Only the server can confirm the edit and undo. The [automated version](../test/native-lodge.mjs) also checks server materials and reads back both exports.

## Work in verified steps

Call `mc_scenario` with this input on the bundled LabShop run to verify plugin readiness for two players in one call.

```json
{
  "requestId": "ready-1", "join": true,
  "steps": [
    {"player":"LabAlice","together":"check","expect":{"op":"paper_plugin","plugin":"LabShop"}},
    {"player":"LabBob","together":"check","expect":{"op":"paper_plugin","plugin":"LabShop"}}
  ]
}
```

For the attach example use `{"op":"dimension","name":"overworld"}` as each predicate. Scenarios validate up to 24 steps ahead. Adjacent steps with the same `together` label run on distinct players. Add `details: true` for individual evidence. A failed step stops subsequent work. Check `step` and `completed`. There is no implicit rollback.

| Operation | Usage |
|---|---|
| `mc_session` | `op` is `join` or `leave`. Supply a player and request ID. Login has 20 s. Only an accepted profile may wait up to 35 s total for spawn. On `JOIN_TIMEOUT` check readiness and the server load. A new attempt needs a new request ID. |
| `mc_observe` | Select `position`, `health`, `world`, `inventory`, `menu`, `entities`, `hud` or `metrics`. Ask for up to eight `slots` to inspect details. Nested contents are bounded and summarized. Entity pages are nearest first and can move between requests. |
| `mc_events` | Use the returned session and exclusive cursor. Filter `kinds`. Resync on `gap`. Only 256 events per player are retained. |
| `mc_path` | Return waypoints on loaded terrain, up to 48 blocks horizontally and four vertically. An exact level goal with a clear segment can return only the destination and zero expansions. Otherwise A* has up to 4,096 expansions. Integer XYZ selects the feet cell. A fractional Y pins the surface in sixteenths. Reuse a returned waypoint as `goto.at` with `radius: 0`. |
| `mc_act` | Supply `action`, optional `marker` and optional `expect`. Use the same keys inside a scenario. `mc_wait` takes the same predicates without an action. `timeoutMs` is 50–10,000, default 3,500. |
| `mc_cancel` | Give the exact active `target` request ID, a participant and a fresh `requestId`. In a group this cancels the scenario. An already launched jump may finish landing. Check what actually changed. |

- Walk on level ground with `forward`, `back`, `left` or `right`. `ms` (50–3,000) selects `ceil(ms / 50)` steps of 0.212 blocks. The first can run immediately. Elapsed time depends on tick phase. Use `goto` for a specific destination or height changes. It supports one-block jumps, dry slabs, ordinary dyed carpets and reviewed passable vegetation. It avoids pressure plates, fluids, tripwire and hazardous plants. No swimming, flight, vehicles or general stair physics. A `position` check uses the center of the XZ column and the given Y. Local movement is predicted until a server packet or independent observation proves the position.
- For placement use `place` with `at`, `item` and the direction of the support block in `against`. `dig` needs the expected material and a duration in survival. Use `activate` for a block, `use` for the selected item. `interact` and `attack` require a type and either a unique nearby match or an explicit `entityId`. Include `uuid` to guard against ID reuse.
- Use `menu` with an exact title, slot, display name, model or lore to disambiguate. A later `click` in the same lane may use `ref: "$menu"` and omit the slot after a unique match. Supply `expected`. `button` is `left`, `right` or `shift_left`. A shift-click can perform multiple trades. `trade` selects an offer. `recipe` prefills a recipe from `mc_registry` with `kind: "recipe"` and a player. Verify the proposed result before clicking it, then check actual storage.
- Inspect `effect.status` and `condition.source`. A send alone is `unconfirmed`. A condition true before the action stays `alreadyMatched`. `observed` records a client observation, `serverObserved` a server condition. Neither alone proves causality. For stronger evidence check a fresh `paper_event` after a `paperMarker` and an independent resulting state. `next_world` waits for a new playable world on the same connection. Renew references after death, reconfiguration or reconnect.
- For a tick delay use `{"op":"ticks","count":3}` on the client or add `"source":"paper"` for two or more actual server clock observations. Counts are 1–180. Allow for the server tick rate in `timeoutMs`. Neither clock confirms an action.
- Commands and chat share a per-player budget of four messages, with one credit restored every 24 client ticks. Additional messages wait in the current action. `mc_observe` with `fields: ["metrics"]` shows `messageWaitTicks`. Use `mc_cancel` with the active request ID to interrupt the wait. Custom servers may have stricter limits.
- Give every write a fresh `requestId` of 1–80 letters, digits or `_.:-`. Retry identical arguments with the same ID. The process remembers 16,384 IDs, retaining at most 128 recent replies up to 32 KiB. Writes accept up to 16 KiB. An expired ID cannot run again.
- Check `metrics.requestIdsRemaining` via `mc_status` with `{"metrics":true}`. Leave enough IDs for cancellation, disconnect and lab shutdown. Finish the current task and restart the MCP process before reaching zero. At `REQUEST_HISTORY_FULL`, new writes including `mc_cancel` and `mc_lab` are refused. Status, exact cached retries and MCP cancellation notifications remain independent of new IDs. Close stdin normally to request shutdown and wait for exit. Process restart clears the history. Reconcile uncertain effects before issuing another write.
- Up to 32 ordinary calls and two image or file jobs can run concurrently. Status and cancellation bypass the ordinary call limit.

### Verify related facts together

Use `paper_all` to test two to eight Paper conditions in **one Observer response per sample**. Each response has a single tick. An event in its history can have an earlier tick. Separate waits may match at different times. Here LabShop cancels the normal inventory click and implements its own purchase. This example assumes the first purchase on an empty profile 263 inventory. Check `grants.orderItem` in `mc_status`. Profile 261 uses `oak_planks`.

```json
{
  "requestId": "shop-1", "join": true, "details": true,
  "steps": [
    {"player":"LabAlice","action":{"op":"command","text":"/labshop"},
     "expect":{"op":"menu","title":"Lab Shop","slot":4,"item":"poplar_planks","count":4}},
    {"player":"LabAlice","action":{"op":"click","ref":"$menu","expected":"poplar_planks"},
     "expect":{"op":"paper_all","checks":[
       {"op":"paper_event","action":"click","target":"4:LEFT","cancelled":true},
       {"op":"paper_inventory","item":"poplar_planks","count":4}
     ]}}
  ]
}
```

Read `steps[1].condition.observed` in input order. Without `since` the event cursor starts at the pre-action observation or the first sample of a standalone wait. For history pass the previous `paperMarker` as `since`. Refresh after `EVENT_GAP` or a stale marker. A matching historical event alongside an unmet condition blocks a new write with `EVENT_ALREADY_MATCHED`. Keep the same request ID on a retry. Use `mc_purchase` for the shop's durable order guarantee.

One player has one Observer request in flight. A caller waiting three seconds for that slot receives `OBSERVER_BUSY`. Reduce concurrent reads, combine related conditions or use a selective snapshot. On `OBSERVER_UNAVAILABLE` check the configured server, plugin and player permissions. Client evidence stays separate.

## Plan, inspect and build

1. `mc_survey` accepts up to 128 `points` or a box with minimum `origin` and `size` in XYZ order. Use `waitMs` to wait for intersecting chunks. Page a frozen `ref` with `offset` set to `next`. Choose `palette`, `heights` or `runs` (X fastest, then Z, then Y). Only known cells count as evidence. Each player keeps the eight most recently used immutable captures, each at most 65,536 cells and 128 per axis. Reusing a reference preserves its place in the cache. It still expires five minutes after capture.
2. `mc_registry` finds blocks, states, items, sounds and more. For measured full-cube colors try `{"kind":"palette","color":[30,40,45],"toColor":[215,219,226],"steps":5,"limit":3}`. Use the returned `gradient` as a piece's `block`. The swatches and Oklab distances guide material choice. Lighting, textures and local resource packs can change the appearance.
3. Call `mc_model` on a survey `ref`, or supply `size` for a blank offline box. `live: true` with `origin`, `size` and optional `waitMs` captures and compares the site in the same call. Up to 128 pieces use inclusive local `from` and `to`, a state such as `oak_log[axis=x]` or a gradient array with `axis`. Shapes are `box`, `shell`, `line`, `cylinder` and `ellipsoid`.
4. Use `mc_view` with `ref` and `mode` equal to `map`, `height`, `slice`, `iso` or `camera`. Choose a single absolute X, Y or Z slice. Camera accepts world-space `eye` and `focus` and a field of view. Normalized `pick` coordinates start at the top left. Read `render.probe.hit` for the first visible or unknown voxel, or the exact cell on a slice. A null state is unknown. A null hit means no surface along that ray. PNGs are schematic. For real client evidence use the licensed [pack fixture](verification.md#resource-packs-and-client-evidence). [Blockbench and richer modeling](modeling.md) remain available separately.
5. `mc_schematic` is present only with operator-approved `schematics.read` or `schematics.write` maps from short aliases to absolute `.schem` paths. Supply `name`, `player` and `requestId`. `load` imports Sponge v3 geometry and optionally overlays non-air cells on a same-size survey. `save` needs a complete `ref` and a new destination. Require the exact data version. No automatic data fixing, entity import or file replacement.
6. Review a proposed edit before `mc_construct`. Studio accepts survey-based plans in the isolated lab only, at most 4,096 targeted cells, 64 per axis and 96 states. It checks prior blocks and player collisions. Apply into air with `op: "apply"`. Verify via `mc_compare` and sampled `mc_snapshot`. Use `op: "undo"` with the same plan reference and a new ID while still valid. Reconcile conflicts or late replies before proceeding.

### Pick a block in a preview

These are native schematic previews of [the lodge](../examples/lodge.json) imported by the [26.3 file test](../test/native-schematic.mjs). Both views use the same 27 × 20 × 21 volume. Isometric and camera rays intersect approximate boxes for stairs, slabs, panes and other details. A ray can pass above a half slab and select the surface behind it. Unsupported shapes use cubes. Maps and sections show the block cell. No game client or texture pack was involved.

<p align="center">
  <img src="assets/native-iso.png" width="43%" alt="Isometric view of the lodge with timber frames, a copper roof, a tower and trees">
  <img src="assets/native-slice.png" width="53%" alt="Vertical section through the lodge at Z 3 showing the roof pitch, loft floor, windows and open interior">
</p>

Use the imported `ref` with `mc_view`, `width: 512` and `pick: [0.5, 0.5]`. With `mode: "iso"` the center hits west-facing oxidized copper stairs at `[1,10,2]`. With `mode: "slice", z: 3` it selects air at `[0,9,3]`. Use the returned state for exact properties.

### Inspect a live menu or entity

For these two `mc_view` modes omit `ref`. Both support `pick` in normalized image coordinates and return the selected details in `render.probe`. Labels are schematic. Game text is untrusted.

- `{"player":"LabAlice","mode":"slots","pick":[0.5,0.07]}` draws the active server slots in groups of nine with a legend, counts and a break before player storage. The default width is 432, minimum 288. A blank margin has no hit. A numbered empty slot reports count zero. Use the returned window `ref` and expected item for a guarded click. A changed window requires a new inspection.
- `{"player":"LabAlice","mode":"entities","origin":[-5,-62,-5],"size":[11,7,11],"pick":[0.68,0.5]}` captures terrain and actors together. The nearest 16 tracked entities in the box get letter labels. The cross shows the player. A hit returns either the player, an entity ID with type and UUID, or null. Use the UUID when interacting. Check `truncated` before drawing conclusions about absent entities.

![Schematic of the Lab Shop with matching four-item stacks in slots 4 and 6. Slot 4 is outlined.](assets/native-menu.png)

The [Codex lab test](../test/codex.mjs) returned this diagram from a live Paper window. Both stacks look identical. In [LabShop](../plugins/LabShop/LabShop.java), slot 6 has limited stock and only slot 4 accepts a durable order. The preview highlights the probed cell. Confirm the title, slot, item and window revision before clicking. The image alone proves neither a purchase nor the client's appearance.

See [verification](native-verification.md), [measurements](native-performance.md), [design decisions](redesign.md), [dependency review](dependencies.md) and [Codex skills](agent-skills.md).

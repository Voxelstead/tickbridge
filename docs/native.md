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

### Tune the session

The full catalog adapts to grants. Pass these optional flags to the executable or the native setup helpers.

| Option | Choose it when |
| --- | --- |
| `--focus design` | Working on detached models, palettes, scenes or approved files. This omits player sessions, game actions and lab control. |
| `--focus play` | Playing, observing or testing a plugin. Omits model authoring, Studio, file exports and advanced camera review. Preserves authorized game actions. |
| `--structured-only` | Your MCP client consumes `structuredContent` for both results and errors. The default also mirrors JSON in text for older clients. Images remain separate. |
| `--swatches FILE` | Calibrating the [material palette](building.md#materials-and-light) with a version-matched numeric colour profile. |

`tickbridge://status` and the short resources under `tickbridge://guide/` are available through MCP. Read the one you need. [Design](guides/design.md) covers shapes and pivots, [view](guides/view.md) covers cameras, [refit](guides/refit.md) covers selection, [play](guides/play.md) covers interaction and [revisions](guides/revisions.md) covers edits. Discovery and dispatch honour the same focus. Client-side tool caches may need a reload.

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

For [owned revisions and multi-packet edits](building.md#edit-and-recover) add `--revisions` to `--studio --static-plot` at staging. Use a disposable plot with no external writers. Pin any project plugins and review what they can change. Player and server checks cannot see every edit that another plugin can perform. For ordinary additive placement leave revisions disabled. After updating the executable and plugin sources, stage a fresh run for new features. Keep an existing world and its manifest together.

1. Call `mc_lab` with `{"op":"start","requestId":"boot-1"}`. Wait for readiness. Inspect `mc_logs` with `{"diagnose":true}` for current-boot failures, the last nested cause, a candidate application frame and pinned JAR hashes. Use `contains` to filter. On raw reads, combine `after` with `waitMs` up to 30,000 to wait for matching lines. Raw logs have an exclusive `after` cursor, `level` and `limit`. The 600-line buffer can have gaps. Treat every log as private even after redaction.
2. Run the workflow below. For an independent check select `mc_snapshot` fields from `pose`, `vitals`, `inventory`, `menu`, `plugins`, `performance`, `events`, `blocks`, `states`, `light` and `motion`. Pass up to 32 block coordinates within eight blocks. Missing observations give `null`. A read may take a server tick.
3. For the bundled shop, `mc_purchase` accepts `player`, `order` and `requestId`. A successful order buys four profile planks for 20 coins. Keep `order` and `player` fixed for the same purchase across disconnects or restarts of this run. For an exact retry keep `requestId`. If the result is uncertain, reconcile that same order with a fresh request ID. `reconciled: true` means the order was already paid. `units` is the current storage total, `debits` the total number of purchases. Arbitrary plugin menus have no such guarantee.
4. Stop with `mc_lab` and `{"op":"stop","requestId":"stop-1"}`. A normal stdin close also requests shutdown. If an OS kill left an owner file, verify the recorded PID, child JVM and profile are idle before manual recovery.

For a design session, pass `--design FILE` when staging. To stage additional named Sponge v3 inputs use `--scene ALIAS=FILE.schem`. A JSON design or matching Sponge v3 file becomes a private geometry snapshot with the read alias `design`. Only a new stage picks up source file edits. An optional `--export ALIAS=FILE.schem` grants creation of one named file. Repeat it with distinct aliases and new destinations if needed. Omit it for read-only file access.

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

For the attach example use `{"op":"dimension","name":"overworld"}` as each predicate. Scenarios accept 1–24 input steps. Adjacent steps with the same `together` label run on distinct players. A step can instead give an array of 2–8 players for identical parallel work. Routes and player lists expand before validation, up to 96 steps, or 24 with `details:true`. Groups of routes use one barrier per expanded step. The total deadline is 60 seconds.

Use `summary:true` for counts and uncertain indices or `details:true` for individual evidence. Keep the original result markers. To guard a later scenario with those markers, pass the earlier successful scenario's `requestId` in `markersFrom`. Use a fresh ID for the new scenario. No joining or reference chains. On failure check `step`, `completed`, `unconfirmed` and `reconcile` before proceeding. Other lanes may have sent packets. There is no implicit rollback.

The [play guide](guides/play.md) shows `route`, `sample` and `capture`. For multiple players in `mc_observe` or `mc_snapshot`, use `common:true` to share equal fields. Start each row with `common` and overlay `players[name]`. Readers can report different ticks and world coverage.

| Operation | Usage |
|---|---|
| `mc_session` | `op` is `join` or `leave`. Supply a player and request ID. Login has 20 s. Only an accepted profile may wait up to 35 s total for spawn. On `JOIN_TIMEOUT` check readiness and the server load. A new attempt needs a new request ID. |
| `mc_observe` | Select `position`, `health`, `world`, `inventory`, `menu`, `entities`, `hud`, `motion`, `sync`, `aim`, `metrics` or, in revision labs, `edits`. Up to eight fields. Use `items` for storage totals or `slots` for details. Page entities and edit receipts separately. |
| `mc_events` | Use the returned session and exclusive cursor. Filter `kinds`. Resync on `gap`. Only 256 events per player are retained. |
| `mc_path` | Live goals are within 48 blocks per axis. Taller searches trade horizontal radius for height. A clear level segment can return only the destination with zero expansions. Otherwise live A* has up to 4,096 expansions. XYZ selects a feet cell. Fractional Y pins the surface in sixteenths. Use `radius:0` for an exact `goto`. Plan on a frozen `ref` with `from` to compare up to 16 goals. |
| `mc_act` | Supply `action`, optional `marker` and optional `expect`. Use the same keys inside a scenario. `mc_wait` takes the same predicates without an action. `timeoutMs` is 50–10,000, default 3,500. |
| `mc_cancel` | Give the exact active `target` request ID, a participant and a fresh `requestId`. In a group this cancels the scenario. An already launched jump may finish landing. Check what actually changed. |

- Walk on level ground with `forward`, `back`, `left` or `right`. `ms` (50–3,000) selects `ceil(ms / 50)` ticks. The maximum stride is 0.212 blocks. Slow effects can reduce it. Use `goto` for precise destinations. The conservative planner checks dry steps, stair geometry, one-block jumps, slabs, carpets and selected passable vegetation. It rejects missing support, unsafe headroom and unknown terrain. On `NO_KNOWN_PATH` inspect the reported obstacle when available. Swimming, vehicles, flight and arbitrary modded physics are outside this model.
- For a short trajectory use `mc_snapshot {player,include:["motion"],motionSamples:8}`. Compare `motion.positions` (Paper) with `clientMotion.sent` (client writes). Both use `[x,y,z,tick]` with **independent clocks**. With `sampling:"clientTickEnd"`, Paper samples its own position for each received client tick. Several samples can share a server tick. `polls` lists zero-based sample indices taken by the scheduler to cover gaps or a changed position. Compare paths in order. Never pair rows by index or infer a shared impulse from timing alone. Without Paper, `mc_observe {player,motionSamples:8}` returns just the client side.
- The latest impulse replaces the previous trace. Paper stops at rest or at 160 samples (`end:"limit"`). The client sends at most 128 steps per impulse. Use `motionSamples:160` for all retained points. A smaller budget (2–160) keeps measured endpoints and splits at the worst time-interpolated position. `captured` and `maxDeviation` in blocks appear on a reduced path. For the Paper frame stream, interpolate by original sample index (`indices` in reduced results). For client writes use the client ticks. With no budget the client exposes only its summary and Paper returns up to 64 points. For `OBSERVER_LIMIT` select fewer fields or blocks. A small display budget alone cannot shrink the underlying Paper packet.
- `motion.firstMismatch` gives the first non-cancelled [move event](https://jd.papermc.io/paper/26.3/org/bukkit/event/player/PlayerMoveEvent.html) target that differs by more than 0.000001 block from Paper's position at the next client tick boundary. Its index refers to the raw samples. `moveMismatches` counts these cases. `ambiguousFrames` counts multiple or overdue proposals with no reliable pairing. A plugin can change a target and tiny moves may emit no event. A correct endpoint or absent mismatch count cannot prove an entire path.
- Before disconnecting after a predicted walk, call `mc_session` with `op:"leave"`. Keep the MCP connection open for its reply. If motion is still active the client allows up to one second for it to settle. Optional `drain:"observer"` reuses a subsequent same-world Paper response. Otherwise `drain:"stats"` means the client saw a statistics reply within 750 ms of a normal request. It discards the contents. `motionPending`, `motionChanged` or `noReply` indicate missing or obsolete evidence. The server may send other replies or handle requests differently. **None of these values proves a pose or a save.** Verify on Paper or rejoin to check persistence.
- Local positions are predictions until server evidence arrives. Knockback and explosion responses require the move grant. Use client `motion`, `sync` and Observer `motion` alongside pose and damage evidence. Check for interruption, corrections and unsupported geometry. On paired attack and damage events, `followUp:true` requests a later victim sample. Overlapping damage or healing can make attribution ambiguous.
- For placement use `place` with `at`, `item` and the direction of the support block in `against`. `dig` needs the expected material and a duration in survival. Use `aim:"auto"` with move access for an exposed hit or `aim:"current"` for the crosshair. Check `aimAt` and `aimFace` through `mc_observe`. For `dig` and `activate` guard the prior state with `expected`, then check the new state with `paper_block` and `sync:true`. Use `activate` for a block, `use` for the selected item. `interact` and `attack` require a type and either a unique nearby match or an explicit `entityId`. Include `uuid` to guard against ID reuse.
- Use `menu` with an exact title, slot, display name, model or lore to disambiguate. A later `click` in the same lane may use `ref: "$menu"` and omit the slot after a unique match. Supply `expected`. `button` is `left`, `right` or `shift_left`. A shift-click can perform multiple trades. `trade` selects an offer. `recipe` prefills a recipe from `mc_registry` with `kind: "recipe"` and a player. Verify the proposed result before clicking it, then check actual storage.
- Storage totals cover slots 9–44. Use `atLeast:true` for surplus and omit it for exact counts. For armour and offhand, use `paper_slot` or `mc_snapshot` with `slots`. A pending pickup must reconcile the cursor. An unrelated refresh cannot complete it. If `mc_observe` reports `evidence.menu` as `unknown`, the client lost the active window. A refill of the player slots alone cannot confirm a close.
- The carried stack belongs to its window. A container close can put it into storage or drop it. With `evidence.cursor:"unknown"` the client withholds `cursorItem` and the click `ref`. Check the credited items separately. On Paper, wait for `paper_inventory` with `closed:true` and `sync:true`, then read the current view again. On a client-only connection a silent close can stay unconfirmed. Reopen a known menu to obtain a fresh view. To avoid this state, deposit the stack and verify the empty cursor before closing.
- On Paper with AgentObserver 2.4 or newer, add `"cursor"` to `mc_snapshot` slots or use it as the slot in `paper_slot`. Ask for `{"op":"paper_all","checks":[{"op":"paper_slot","slot":"cursor","item":"empty"},{"op":"paper_slot","slot":36,"item":"emerald","count":2}]}` to check both in one sample. Numbered slots always refer to the player inventory. The cursor belongs to the active view. Earlier observers can still handle their supported numbered slots. Check a fresh `mc_snapshot` of the menu when available or wait for a new valid screen before using its reference.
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

Start with [the native building guide](building.md) for a complete example and [the visual editing workflow](building.md#choose-an-edit-from-the-view) for targeted changes.

1. `mc_survey` accepts up to 128 points or a box with minimum `origin` and `size` in XYZ order. Use `waitMs` for intersecting chunks. Page a frozen `ref` with `offset` set to `next`. Start with `format:"brief"`, then select `palette`, `heights`, `runs` (X fastest, then Z, then Y), `support`, `orientation`, `marks`, `light`, `materials` or `components`. Ordinary captures have an eight-entry cache per player, a five-minute lifetime, 65,536 cells and 128 per axis. `scene:true` gives a separate large read-only scene with up to 4,194,304 cells. Unknown space never proves air.
2. `mc_registry` finds blocks, states, items, sounds and more. For measured full-cube colors try `{"kind":"palette","color":[30,40,45],"toColor":[215,219,226],"steps":5,"limit":3}`. Use the returned `gradient` as a piece's `block`. The swatches and Oklab distances guide material choice. Lighting, textures and local resource packs can change the appearance.
3. Call `mc_model` on a survey `ref`, or supply `size` for a blank offline box. `live: true` with `origin`, `size` and optional `waitMs` captures and compares the site in the same call. Up to 128 pieces use inclusive local `from` and `to`, a state such as `oak_log[axis=x]` or a gradient array with `axis`. Use `box`, `shell`, `line`, `cylinder`, `ellipsoid`, `sweep`, `loft` or `sheet`. Reuse detached components via `template`, `stamps` and `keep:true`.
4. Use `mc_view` with `ref` and `mode` equal to `map`, `height`, `slice`, `iso` or `camera`. Choose a single absolute X, Y or Z slice. Camera accepts world-space `eye` and `focus` and a field of view. Normalized `pick` coordinates start at the top left. Read `render.probe.hit` for the first visible or unknown voxel, or the exact cell on a slice. A null state is unknown. For a miss read `render.ray.stop`. A ray can leave the captured volume or miss it entirely. Use `shots`, `walk`, `coverage`, `before` and `picks` for comparisons. PNGs are schematic. For real client evidence use the licensed [pack fixture](verification.md#resource-packs-and-client-evidence). [Blockbench and richer modeling](modeling.md) remain available separately.
5. `mc_schematic` is present only with operator-approved `schematics.read` or `schematics.write` maps from short aliases to absolute `.schem` paths. Supply `name`, `player` and `requestId`. `load` imports Sponge v3 geometry and optionally overlays non-air cells on a same-size survey. `save` needs a complete `ref` and a new destination. Require the exact data version. No automatic data fixing, entity import or file replacement.
6. Review a proposed edit before `mc_construct`. Studio accepts live plans in the isolated lab only. Each packet has limits of 4,096 targets, 64 per axis, 96 states and 32,766 bytes. Studio checks prior blocks, loaded chunks, proximity and player collisions. Apply into air with `op:"apply"`. Verify via a second `reader`, `mc_compare` and sampled `mc_snapshot`. Use `op:"undo"` with the returned `undoRef` when present, otherwise the plan reference, and a new ID. The default lab keeps one active placement per builder. [Extended revisions](guides/revisions.md) require a separate staging grant.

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

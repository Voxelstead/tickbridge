[Tickbridge](../README.md) / [Native driver](native.md)

# Design, inspect and revise a build

You can design a whole island offline. Connect when you need to see what the server actually has, test a route or change an authorized plot. The native driver uses the same block states, coordinates and camera tools at both stages.

[Preview](#try-a-complete-scene) · [Parts](#build-a-library) · [Materials](#materials-and-light) · [Sight lines](#choose-an-edit-from-the-view) · [Inlays](#project-a-motif-onto-a-curved-wall) · [Existing builds](#change-an-existing-build) · [Routes](#test-the-route) · [Edits](#edit-and-recover)

## Try a complete scene

![Four airships over separate islands connected to a green-domed market](assets/studio/silkport-day-hd.png)

**Silkport** combines seven component requests, one empty scene and one arrangement of 30 stamps. The resulting 157 × 45 × 157 scene contains 56,507 placed blocks and 29 named features. This is a Tickbridge preview. Terrain, light and colours are schematic.

To reproduce it with the bundled [MCP client](../examples/preview.mjs), build once from the repository root with Rust 1.88+ and Node 24. Each command creates a new file. Choose an unused filename.

```sh
cargo build --release --locked
npm ci --ignore-scripts
node examples/preview.mjs silkport port.png
node examples/preview.mjs headland beacon.png
node examples/preview.mjs headland beacon-night.png night
node examples/preview.mjs whale whale.png
node examples/preview.mjs compass compass.png
```

To compare finishes, keep the origin and camera fixed. Studio grain and leaf openings use world coordinates so adjacent captures line up. Moving the same component can change those details. For shape comparisons, omit `studioLight` and `cutouts`.

With a coding agent, use the [native setup](native.md#start-without-minecraft) and try this task. The MCP process needs only the executable and settings. The agent reads the recipe from the workspace.

```text
Stay offline. Read the whale object in examples/whale.mjs.
Send it to mc_model with a player from mc_status.
Check format components on that ref using mc_survey.
Show mc_view in iso mode with angle [205,25], fit true,
width 768, samples 4 and studioLight true.
Give the block count and the number of connected parts.
```

<table><tr>
<td width="50%"><img src="assets/studio/whale-day-hd.png" width="100%" alt="A blue and white whale with swept flippers and a turned tail"><br><a href="../examples/whale.mjs">Whale</a> · 2,796 blocks in one connected shape. Watch the tail bend through the rings.</td>
<td width="50%"><img src="assets/studio/headland-day-hd.png" width="100%" alt="A lighthouse, cottage and jetty above tapered cliffs"><br><a href="../examples/headland.mjs">Headland</a> · 7,878 blocks. The stairway winds from the jetty to the gallery.</td>
</tr></table>

## Build a library

Start with the silhouette. Use `loft` to shape a changing cross-section, `sweep` for an arch or branch and `sheet` for a curved roof. For a winding body choose an initial `up` vector and place rings along the centreline. For a vertical cliff give successive sections at increasing Y. Vary radii before applying a seeded `patch` for weathering or a weighted mix. Check `format:"components"` for disconnected pieces. A connected shape can still have holes or unsupported blocks.

Keep the reference frame predictable. Block positions are XYZ. `origin` is the minimum world corner. Piece coordinates are local to the box. Endpoints are inclusive. This `mc_model` request creates a detached part.

```json
{
  "player": "LabAlice", "size": [13,14,5], "keep": true, "summary": true,
  "marks": {"foot":[6,0,2], "crest":[[4,5,0],[8,9,4]]},
  "pieces": [
    {"shape":"sweep", "from":[2,1,2], "via":[[6,13,2]], "to":[10,1,2],
     "radii":[1.25,0.8,1.25], "block":["tuff","stone_bricks"],
     "patch":{"size":4,"seed":7}}
  ]
}
```

In a second `mc_model` substitute the returned reference twice.

```json
{
  "player":"LabAlice","size":[33,14,15],"summary":true,
  "stamps":[
    {"ref":"<part>","pivot":"foot","at":[7,0,7],"as":"west"},
    {"ref":"<part>","pivot":"foot","at":[25,0,7],"as":"east","rotate":90,
     "replace":[["tuff","calcite"]]}
  ]
}
```

- A `template` places one part in world coordinates. A `stamp` places a part inside its parent in local coordinates. `pivot` is a local cell or its mark. It lands exactly at `at` after reflection in X and clockwise rotation. Use `as` to create names such as `west.crest`. A parent template receives its substitutions, stamps and brush edits before its final transform.
- Ask `mc_survey` for `format:"orientation"` before turning a part. In a fully observed part, `orientation.allowed.rotate` lists clockwise turns in degrees. `allowed.mirror` lists turns after reflecting X, including zero for a plain reflection. Translation is implicit. `limited` counts blocks that allow only some operations. `blocked` counts those without any verified reorientation. The rows in `exceptions` identify the first local cell of each restricted state and its own allowed angles. A bitten cake, for instance, admits a reflection in X followed by a half turn. Substitute an unrepresentable state explicitly before trying another direction. To keep properties use `replace:[["oak_stairs[*]","spruce_stairs[*]"]]`. A plain replacement name takes default properties.
- Limit paint to a subset with `only` and `exposed`. For example `only:["oak_stairs[half=top,*]"]` selects upper stairs and ignores other properties. `exposed:["up"]` requires known air above. `omit` withdraws a cell from the footprint. Explicit `air` selects a cell for clearing.
- Ask `mc_survey` for `format:"marks"` on the parent. Use the same names to plan routes and review cameras. `marksFrom` keeps camera positions fixed between two versions.

| Reference | Scope and retention per player |
| --- | --- |
| Ordinary survey or small model | 65,536 cells, 128 per axis, eight recent refs, five minutes. Reuse moves a ref up the list without extending its lifetime. |
| Detached `keep:true` | Up to 32 assets sharing 1,048,576 cells for an hour. Retained across reconnects in this process. Use `mc_model` with `library:"list"` or `library:"<ref>"` to release one. |
| Read-only scene | 4,194,304 cells, 384 per axis, two refs, five minutes from the oldest observation. Keep the two versions you need for a comparison. |
| Studio receipt | Server-checked per edit. Extended labs keep at most 64 packets and 131,072 changed cells across builders for up to two hours. Independent of the above caches. |

For a durable part, use `mc_schematic` with `component:true` on both save and load. A private operator alias is required. Tickbridge stores the footprint and marks in optional Sponge v3 metadata. Standard geometry still loads in ordinary editors, which may discard that extension. A missing or mismatched extension fails component loading. A component carries no world ownership. For a conventional full export omit the flag.

## Materials and light

Use `mc_registry` with `kind:"palette"`, `expanded:true` and `preview:true` to inspect shapes, top and side colours. Set `color`, `toColor` and `steps` for a ramp. Compare `errorOklab100` with `nearestBeforeFamilyFilter` as you restrict `families` or increase `familyCost`. Some visual cohesion may be worth a larger colour error. Apply it to a small section in the intended lighting first.

For a shortlist with one target colour, use `distinct:"color"` to skip duplicate RGBs or `distinct:"family"` to see the closest result from each material family. Filters run first. Ties prefer custom and measured samples over approximations. On a log or pillar the top and bottom colours follow the positive and negative ends of its axis.

Check the evidence from two angles. `mc_survey format:"materials"` counts blocks. `mc_view materials:5` counts first-hit pixels and lists leading materials per camera. A small number of unmeasured blocks can dominate a view. Distinguish measured, related-family, estimated and user-supplied swatches.

For local calibration, supply a numeric file using `--swatches FILE`. The version must match exactly. For example, this illustrative profile uses sRGB channel values.

```json
{"version":"26.3","blocks":[{"id":"spruce_log","side":[90,65,41],"top":[146,111,70],"bottom":[146,111,70],"noise":5}]}
```

Alternatively use `node tools/swatches.mjs SPEC.json NEW_PROFILE.json` with the [optional PNG codec](modeling.md) and square 8-bit, non-interlaced sRGB samples you own. In the spec replace the colour arrays with PNG basenames in the same directory and omit `noise`. Side is required. Top and bottom default to side. The helper weights by alpha in linear light. Only the numeric output goes to the MCP process.

Compare `studioLight:true` with `studioLight:"night"` under fixed cameras. For numerical **block light** use `mc_survey` with a ref, `format:"light"` and `points`. A gap between `blockLight` and `possibleMax` indicates uncertainty, including exterior sources. Extend the crop by 14 cells where possible. After updates settle, compare with Observer using `mc_snapshot`, `include:["light"]` and nearby `blocks`. This excludes skylight. A licensed graphical client is needed for evidence about actual shaders, models, textures or resource packs.


## Choose an edit from the view

**Example.** Repaint part of a balloon from two approaches. Leave the far side red. The [recipe](../examples/silkport.mjs) places the cameras. The [live test](../test/native-silkport.mjs) works from a fresh observation, without a list of cells to change.

| Approach on the left · Protected reverse on the right |
| --- |
| ![Both sides of the red airship](assets/studio/silkport-before.png) |
| ![New gold panels on the approach and red on the reverse](assets/studio/silkport-after.png) |
| ![Replaced centre-ray hits in pink on the left only](assets/studio/silkport-delta.png) |

Start with a scene that includes the subject **and the foreground**. Pass the following to `mc_view` for Silkport at its default origin. Substitute your ref and player. For an observed scene you can use the original design's `marksFrom` if both belong to that player. Otherwise get the world coordinates from `format:"marks"` and supply them directly.

```json
{
  "player":"LabAlice","ref":"<silkport>","mode":"camera","width":240,
  "shots":[
    "south.inbound",
    {"eye":[12,74,30],"focus":[0,74,60],"fov":66},
    {"eye":[0.5,58.62,97.5],"focus":[0.5,72,60],"fov":66}
  ],
  "coverage":[{"area":"south.envelope","only":["red_wool"]}],
  "extract":{"minShots":2,"minPixels":3,"protectLast":1}
}
```

This keeps first hits seen by both forward shots. `protectLast` vetoes cells visible to the rear shot and requires conservative geometric occlusion for the rest. The result holds **91 cells**. Thirty appeared on the reverse. Three more lacked proof and stayed red. At width 240 the count of replaced pixels was **1,635 / 3,249 / 0**. The images above use width 512 per tile. The reader on Paper used a crop of 33 × 26 × 76 that also included all three eyes. The design alone ends before the rear eye. Its preview can only establish what appears within the scene.

1. Check `render.eyeOutside`, `unknownPixels` and `unprovenCells`. An unknown cell, a ray that missed the grid and a ray that left the grid are separate cases. A no-hit ray cannot establish that the space beyond the crop is empty. Use `picks` for up to 32 normalized [u,v] locations without sending an image.
2. Use `render.extract.ref` as a stamp. Set `at` to its world origin minus the scene origin. Add `replace:[["red_wool","gold_block"]]`. For a live model use a template with the **world** origin. Always review the diff before writing.
3. Repeat with the new ref and `before` set to the old one. Remove `extract`. Check gained, lost, replaced and uncertain hits in all shots. Use `image:"changes"` for a mask. A change to a hidden layer needs a volume comparison too.

### Project a motif onto a curved wall

![A brass and sandstone compass on a convex blue shield from the workshop camera and from the side](assets/studio/compass-day-hd.png)

The [compass recipe](../examples/compass.mjs) starts with an unmarked shield. Its surface crosses several block depths. Two outlines drawn in the same camera give the star its gold face and pale facets. Run `node examples/preview.mjs compass compass.png` to see the front and side together.

1. Choose a fixed eye, focus, field of view and width. Mark eligible materials with `coverage:[{"only":["blue_concrete","blue_terracotta","blue_wool"]}]`.
2. Call `mc_view` with that camera and `extract:{"polygon":[[0.5,0.12],[0.8,0.8],[0.5,0.58],[0.2,0.8]],"minFill":50}` for a simple chevron. Replace the four points with the outline of your motif. Use 3–64 normalised [u,v] points from the top left of each tile. The last point connects to the first. Pixel centres follow the [even-odd fill rule](https://www.w3.org/TR/SVG2/painting.html#FillRuleProperty). An optional `rect` clips the result further.
3. Inspect `render.extract` and stamp its ref as above. With `minFill:50`, at least half the **visible pixels of each cell** must lie inside the stencil. The percentage and `minPixels` must hold in each qualifying shot. Without either, one centre hit is enough. A stencil never clips a protected view.
4. For a second colour, use the new model ref, limit coverage to the first paint material and reuse the projection. Check `image:"changes"` against the previous ref. View from the side too. A perfect outline from one approach can still look uneven on a curved surface.

In the [cell-by-cell comparison](../experiments/validation/insignia.mjs), 392 pixel probes and the single polygon selected the same 225 blocks. Including application, the edit took two calls instead of 14. For a cleaner edge the example uses the larger 384-pixel projection and the 50 percent threshold. It selects 217 cells. [Measurements and limitations](field-study.md#die-kompassrose)

### Keep a moving observer out of sight of the edit

For a moving observer, change the request above to keep **only the first two shots**. Replace `extract` with the following object.

```json
{"minShots":2,"minPixels":3,"protectFrom":[[-11.5,57.12,88.5],[12.5,62.62,97.5]]}
```

This protects **every eye** in a closed box in world coordinates, in all directions. Use **eye** Y, including any bob or jump you want to cover. Equal coordinates on one or more axes give a plane, segment or point. Check `render.extract.protectFromOutside` for missing foreground near the eyes. You can combine that box with separate `protectLast` views. [The deck example](../examples/silkport.mjs) retains 84 cells. Test high and low approaches, including positions between the original views. A row of sampled cameras can miss a gap in a wall.

Protection requires proof for the entire voxel. A covering block must fill its cube in the preview and have a confirmed opaque state. Glass, grates and leaves cannot establish cover. The proof covers direct geometric visibility in this scene. Changes to lighting, shadows, connected shapes, transparent materials or the occluding wall itself need a new review. A large box can exclude more cells. `PROTECTION_LIMIT` returns no editable ref. Narrow the requested edit with coverage or a crop and keep the protection area intact.

### Make a landmark easier to find

- Start with `mode:"iso",angle:"auto",fit:true`. A strong silhouette is a starting point. Switch to fixed `mode:"camera"` shots at player height, keep their FOV fixed and compare with `contrast:true`. Use `image:"visibility"` for a single target. The legend is part of the result.
- With `coverage`, put the target first and protected areas after it. Use `blockers:3` for examples or `uncover:{"max":6,"within":"eaves","variants":["oak_slab[type=top]"]}` for a combined suggestion. This tests lines of sight with other cells unchanged. It can miss alternatives. Check `omittedPixels`, `deeper`, `excluded` and `unknown`.
- Try the suggested smaller shapes on their own cells. In the [garden gate test](../test/garden.mjs) six removals exposed 790 sign pixels in total across three cameras, up from 322. Six upper slabs retained more roof and reached 452. Their best placement differed by two cells. Check the neighbouring silhouettes and walk the route before choosing.
- `glass:true` and `cutouts:true` approximate transmission for inspection. Selections, actionable hits and edit proposals use opaque geometry. See the [camera guide](guides/view.md).

## Change an existing build

First get a frozen ref. For a live area use `mc_survey` with `origin`, `size`, `scene:true`, `format:"brief"` and a bounded `waitMs`. Move the same player and combine compatible captures with `scene:[{"ref":"<one>"},{"ref":"<two>"}]`. Use `mc_scenario` with alternating route and capture steps when you know the stops. The result is a sequence of observations. Unknown cells stay unknown, conflicting overlaps fail, and the oldest observation controls expiry.

For an offline design use `scene:{"fill":"air"}` in a new box or stage a named [Sponge file](native.md#run-a-paper-development-cycle). Make a new scene with `mc_model`, the existing scene ref and local `pieces` or `stamps`. `overlay:true` in a scene layer applies only the proposed cells. A scene has no edit rights.

**Example.** Repair four gates whose original source is missing. One has a different crest.

1. Find a distinctive detail with `mc_survey` and `find:"gold_block"`. Extract one gate in `mc_model` with `extract:{"ref":"<scene>"}`, a world `origin` and `size`. Holes are ignored unless you include the air.
2. On the scene, ask `mc_survey` for `pattern:{"ref":"<part>","errors":3}`. The [test](../test/garden.mjs) found three exact matches and one with three changed blocks in a 244-cell pattern. Inspect the returned poses. Use `mirror:true` in the pattern only if reflected copies are wanted. Inspect `skipped` for directions that cannot be represented. An explicit placement in one of these directions returns `UNSUPPORTED_ORIENTATION`.
3. Create a detached edit of the same size in the part's local frame. Include only cells to change. In a new `mc_model` pass the original scene ref and `refit` with `from`, `to`, the selected `poses` and the same error bound. Check preserved exceptions. Here 41 blocks changed and all three custom crest blocks survived.
4. Review the two refs with `mc_compare`. Check `format:"support"` on the complete target. Inspect unresolved cells and test neighbours that could break on normal updates. Examine the result under the original cameras. [More selection examples](guides/refit.md).

## Test the route

Use `mc_path` on a frozen ref first. Pass the player's name, the ref and, for example, `"from":"hall.dial","at":["south.berth","west.berth","north.berth","east.berth"],"summary":"route"`. Compare up to 16 destinations. Integer XYZ names a feet cell. A fractional Y pins the standing height. An obstructed tread, an unknown block or a low ceiling may make a route unsafe. Inspect `frontier` or `groundToCeiling` when available. They are local evidence.

For each of Silkport's four walks, the plan has 58 steps. `ticks` counts the checked path via cell centres. `via` suggests two live goals, and `legTicks` estimates them using straight strides when clear. The sums can differ. The live player replans from its actual position and attributes. Send `via` in a scenario step's `route` with `source:"paper"` when Observer is present. Use `source:"client"` for player evidence alone. Recheck the position and any corrections after travel.

```json
{
  "player":"LabAlice","ref":"<silkport>","mode":"camera","width":128,
  "walk":{"from":"hall.dial","to":"south.berth","lookAt":"south.light"},
  "coverage":["south.light"]
}
```

This `mc_view` checks how well the lamp guides a visitor. The projected lamp appeared at 56 of 59 path positions, then disappeared for the last three. Check the visible spans as well as the total. `image:true` adds representative frames. Omit `lookAt` to face the travel direction. These views sample the planned route at cell centres. A running client can take a different path.

For gaps on a level plane, use `bridge:true`. The cost prioritizes fewer missing supports, then fewer steps. A route through known air still needs safe anchors, materials, movement permission and a way to confirm every placement. See the [player workflow](guides/play.md) for aiming and compact routes.

## Edit and recover

Use a [prepared lab](native.md#run-a-paper-development-cycle) with an expressly authorized static plot. For replacing your previous work or editing in groups, stage with `--studio --static-plot --revisions`. The default Studio mode allows one active placement per builder. Keep existing worlds separate.

| Step | What to check |
| --- | --- |
| Review | Use `mc_compare` with the old `ref`, new `against` and `partition:"batch"` for a grouped plan. Both volumes need the same bounds. Check changes, removals and dependencies. Add `visits:true` or a list of candidate feet. Check `uncovered`. Minimum is relative to the eligible positions. Verify access and routes separately. |
| Prepare | For a small edit use a live `mc_model` and review `plan.diff`, `plan.targeted` and `plan.deltaSha256`. For an exact region from the comparison, use [the direct patch](guides/revisions.md). Check both the old and new states. Allow removal explicitly for patches containing intended deletions. |
| Send | In `mc_construct`, use a fresh `requestId`, the builder, a current marker, the reviewed ref and `deltaSha256`. Use `apply` to add into air and `revise` to replace cells you own. Pass `strict:true` on live models. Direct patches already enforce support. Add `batch:true` for several packets. Use `checkOnly:true` for a preflight. |
| Confirm | Keep the result. Inspect `effect.status`, `synced`, `changed` and the receipts. Name a second connected `reader` in range for a full comparison. Require `verification.equal`. Use `audit` for actual supports, `mc_snapshot` with `include:["states"]` for nearby Paper evidence, and a fresh observation after updates settle. |
| Undo | Walk back through dependent edits in reverse order. Use `op:"undo"` with the **returned** `undoRef` when present, otherwise `ref`. Use a new request ID. Review again from another player. Reusing the same plan can create separate receipts. |

A grouped change can stop between packets. Keep committed receipts and reconcile the rest. An exact retry uses the **same ID and arguments**. For a new observation, compare old and new with `progress:["LabAlice","LabBob"]`. Here `equal` still compares the designs. `allAtGoal` requires agreement from every named reader on all changed cells. Resolve unknown, disputed or conflicting cells before continuing. Use a fresh live model with `patch:{"from":"<old>","to":"<new>"}` to review only what remains.

After reconnect, refresh markers and use `mc_observe` with `fields:["edits"]` for recent receipts. A controlled `mc_lab` restart with `keepEdits:true` can transfer history within the same prepared lab. Check `editsTransferred` and the live world again. Normal stops, crashes and expired receipts do not preserve ownership. A digest or an identical block at the same position cannot grant it.

See the [small revision tests](../test/native-revisions.mjs), [complete port exercise](../test/native-silkport.mjs) and [verification commands](native-verification.md).

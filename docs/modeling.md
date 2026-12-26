[Tickbridge](../README.md) / [Documentation](README.md) / Modeling

# Modeling a Minecraft world

For the Rust server start with [design, inspection and revisions](building.md). This page describes the JS driver, including its Blockbench tools and lab settings.

Tickbridge gives the agent a short design loop. Capture a volume, choose a site, test a material palette, review the geometry from several angles, then compare the result with the live world. All coordinates use Minecraft's +X east, +Y up, +Z south convention.

## Try a complete build

<p align="center">
  <img src="lodge.png" width="45%" alt="Completed lodge from the Paper 26.3 survey">
  <img src="assets/lodge-cutaway.png" width="54%" alt="The same survey with a ceiling at Y minus 57">
</p>

The two images show the same blocks after placement. For the second view, call `mc_survey` again on the completed plot and pass its new reference to `mc_view` with `view: "se"`, `width: 1000` and `ceiling: -57`. The ceiling hides the upper floors without changing the world.

Start the prepared 26.3 lab with `node server.mjs --profile 263 --compact --studio --static-plot`. The same calls work with `--profile 261`. Use the MCP client for the following requests. Replace angle-bracket references with the UUID from the indicated response.

| Tool | Arguments |
| --- | --- |
| `mc_lab` | `{"op":"fresh","requestId":"plot-1"}` |
| `mc_session` | `{"op":"join","player":"LabAlice","requestId":"join-1"}` |
| `mc_act` | `{"player":"LabAlice","action":{"op":"home"},"requestId":"home-1"}` |
| `mc_survey` | `{"player":"LabAlice","origin":[2,-62,-12],"size":[31,24,27],"footprint":[27,20,21],"waitMs":7000}` |
| `mc_model` | `{"player":"LabAlice","example":"lodge","at":[17,-60,0]}` |
| `mc_view` | `{"player":"LabAlice","ref":"<model>","context":"<survey>","view":"se"}` |
| `mc_section` | `{"player":"LabAlice","ref":"<model>","axis":"z","level":4}` |
| `mc_construct` | `{"player":"LabAlice","op":"apply","ref":"<model>","requestId":"lodge-1"}` |
| `mc_compare` | `{"player":"LabAlice","ref":"<model>"}` |
| `mc_compare` | `{"player":"LabAlice","ref":"<survey>","limit":8}` |
| `mc_construct` | `{"player":"LabAlice","op":"undo","ref":"<model>","requestId":"undo-1"}` |
| `mc_lab` | `{"op":"stop","requestId":"stop-1"}` |

Before applying, check `diff.ready`, `diff.totals` and the preview. The bundled [lodge](../examples/lodge.json) has 1,596 occupied cells and 51 materials. Its anchor is relative to the center of the house. The minimum corner is 13 blocks west and nine blocks north of the anchor. To align it with a suggested site, add `[13,0,9]` to `site.at`. The example uses a fixed coordinate on the test plot.

## Read the terrain

`mc_survey` captures the selected player's loaded client chunks synchronously after an optional wait for missing columns. `origin` is the minimum corner. `size` and `footprint` are [width, height, depth]. Omitting the origin centers the scan on the player and clips the starting height to the dimension. The default wait is 1.5 seconds. Use `waitMs: 0` for immediate partial data.

- `height.rows` encodes the highest visible non-air cell per column. Add the character's zero-based index in `digits` to `base`. `surface.rows` uses a separate material legend. The first row is north. Read rows from west to east.
- `footing` flags full support with two clear cells, partial surfaces, hazards and limited clearance. Biomes, peak block light above the surface, material counts and nearby entities provide context. The scan can include a roof or canopy as the top surface. Always inspect the layers below a proposed foundation.
- A site search scores rectangles by blocks needed to fill to the highest floor support, then by distance. It skips missing ground, irregular tops, clipped clearance, large relief and visible player intersections. This is a geometric suggestion. Check `mc_path` separately.
- `mc_section` reads a saved X, Y or Z slice at an absolute coordinate. A row such as `0*2 . 1` means two cells of state 0, air and one cell of state 1. Vertical sections run from top to bottom. `?` marks unknown cells and `-` marks space outside a sparse model.
- `mc_compare` compares each captured block state with the current client view. Surveys include air. Sparse models compare only the blocks they specify. Follow `next` with `offset` for more details. Missing chunks stay unknown. `mc_snapshot` is available for independent nearby Paper checks.
- Each MCP process keeps the 16 newest survey and model references. References belong to the same player session and dimension, and expire after respawn or reconnect. Save important designs as JSON or export them before ending the session.

## Select materials

Use `mc_palette` before authoring a brush. Example input for a smooth six-step facade gradient follows.

```json
{"style":"alpine","color":"#454048","toColor":"#dfd9c4","steps":6,"maxNoise":6,"limit":5}
```

Copy `gradient` into a palette role. Repeated entries keep an even spatial progression when several requested colors match the same block. For close-ups, filter by `shape`, such as `stairs`, `wall`, `pane`, `chain`, `sign` or `plant`. Use `query` for identifier substrings. `states` lists supported values and `example` gives a complete state. The results are paginated.

| Profile | Registry block types | Types with a Studio example |
| --- | ---: | ---: |
| 263 | 1,286 | 1,197 |
| 261 | 1,168 | 1,080 |

The Studio counts refer to the tested building defaults. `studioOnly` filters by eligibility, independent of whether the current launch enables editing. Every registry state can be inspected. Direct editing excludes fluids, administrative blocks and other unsupported types. Waterlogged states and double slabs cannot be applied through Studio. Some decorations need support and can change after physics updates. When writing to a non-lab server, use the existing permitted Mineflayer actions.

Tickbridge ranks sRGB swatches by OKLab distance. `face` selects `top`, `side` or `bottom`. The 168 [model2mc measurements](../THIRD_PARTY.md) come from Java 26.3 and serve as a reference on both profiles. `measuredOnly` restricts the results to those full blocks. `minNoise` and `maxNoise` filter by texture variation, with lower numbers indicating more uniform color. `family` swatches reuse related measured blocks. `estimated` colors are illustrative. Biome tint, lighting and resource packs can change the appearance.

## Author a model

Use `mc_describe` with `{"kind":"model","op":"design"}` in compact mode or request an individual operation such as `roof`. A small input to `mc_model` follows.

```json
{
  "player":"LabAlice",
  "at":[9,-60,3],
  "rotate":90,
  "mirror":false,
  "foundation":{"block":"stone_bricks","depth":3},
  "spec":{
    "style":"harbor",
    "seed":41,
    "palette":{
      "wall":{"mode":"y","blocks":["tuff_bricks","andesite","calcite"],"weights":[2,1,1]},
      "roof":{"mode":"patch","scale":2,"blocks":["dark_prismarine_stairs","waxed_oxidized_cut_copper_stairs"]}
    },
    "steps":[
      {"op":"box","from":[0,0,0],"to":[6,0,4],"paint":"@floor"},
      {"op":"box","from":[0,1,0],"to":[6,4,4],"fill":"walls","paint":"@wall"},
      {"op":"box","from":[3,1,4],"to":[3,2,4],"paint":"air"},
      {"op":"point","at":[3,1,4],"paint":"oak_door"},
      {"op":"line","from":[1,2,4],"to":[1,3,4],"paint":"glass_pane","repeat":{"count":2,"step":[4,0,0]}},
      {"op":"roof","from":[-1,4,-1],"to":[7,8,5],"ridge":"z","paint":"@roof"},
      {"op":"line","from":[3,8,-1],"to":[3,8,5],"paint":"dark_prismarine_slab"}
    ]
  }
}
```

All step coordinates are local to `at`. Endpoints are inclusive. Later steps paint over earlier ones. Painting air cuts the design and leaves existing world blocks alone. `repeat.count` includes the original. `mirror` reflects X before clockwise `rotate` about the anchor. Directional states follow these transforms. Unsupported rail shapes and compound orientations fail explicitly.

- `point` uses `at`. `line` interpolates the longest axis. `box` supports `solid`, `walls`, `shell` and `edges`.
- `ellipsoid` and upright `cylinder` fit their bounding box and accept `hollow`. `arch` spans X or Z. `roof` rises to a ridge along X or Z and orients stair treads toward the ridge.
- Presets `alpine`, `desert`, `harbor` and `grove` supply named roles. Replace any of them or add a new role under `palette`. Modes include weighted `mix`, clustered `patch`, alternating `checker` and weighted `x`, `y` and `z` bands. Weights apply to mixes, patches and bands. The seed fixes variation in local coordinates.
- A plain material uses the version's default state, with persistent leaves and dry building variants. Plain doors and beds gain a second cell automatically. Plain walls, fences, bars and panes infer links within the plan. Explicit states such as `oak_log[axis=x]` preserve the specified properties, so specify both parts of a custom door or bed. Omitted properties on an explicit state use registry defaults.
- Set `source` to a saved survey or model ref to reuse its non-air cells relative to its minimum corner. Additional steps can cut or extend the copy. A foundation extends the lowest occupied layer down through air to full support within the configured depth. It never carves the site.

## Inspect and exchange geometry

`mc_view` returns an MCP PNG and a short structured summary. Use `se`, `sw`, `ne`, `nw` or `top`, set an absolute `ceiling` to reveal floors, or combine a model with a `context` survey to highlight conflicts in red. For perspective, choose `view: "eye"`. The default eye is the player's current eye position and the default focus is the center of the reference. Override `eye`, `focus` and horizontal `fov` for a virtual walk-through. The nine screen probes give normalized image coordinates, visible block state and depth along the view axis. Only the supplied volume is rendered. Surfaces use collision boxes, opaque swatches and simplified lighting. Unknown cells are omitted and blocks without collision geometry use a cube.

Export a saved reference with `mc_schematic`. Its second content part is a base64-encoded embedded file. The offline commands below create a preview, write the same Sponge v3 geometry and read it back.

```sh
node preview.mjs examples/lodge.json lodge.png 263 se
node preview.mjs examples/lodge.json lodge.schem 263
node preview.mjs lodge.schem floor.png 263 top 3
node server.mjs --profile 263 --design lodge.schem --studio
```

The operator may supply one trusted `--design` file at launch, either a JSON spec or a matching Sponge v3 schematic. Use `example: "loaded"` to place it at a new anchor. The input file is fixed for the session. Output paths belong to the CLI. Existing files are never overwritten. The CLI accepts local coordinates for its cut height.

The exported files contain block states and an offset, including air in unused cells. Use an air-skipping paste when preserving surrounding structures in another editor. Inventories, sign text, entities and biome data are excluded. Imports reject mismatched data versions, entities, block entities and biomes. Test compatibility with the destination editor before relying on a paste. The [format](https://github.com/SpongePowered/Schematic-Specification/blob/master/versions/schematic-3.md) is verified by reading the bytes back in automated tests.

## Studio limits

`--studio` stages a separate plugin only in a local lab. The optional `--static-plot` sets the overworld random tick speed to zero to keep grass, crops and similar surfaces stable. Other game ticks, physics, player actions and plugins continue. Real player placement tests should use `mc_blueprint` and `mc_act`.

Every region is bounded to 64 per axis and 65,536 cells. Designs allow 256 operations, 262,144 rasterization visits, 16,384 non-air cells and 256 materials. Studio applies up to 4,096 cells and 96 distinct states per request within 48 blocks on each axis in the loaded overworld. Review the material list and change counts before applying. A model with conflicts must be replanned. A matching cell remains untouched.

Paper validates the entire request on its main thread, applies the change without neighbor physics, then rereads every planned state in the same tick. `verified` is the server count and `synced` records subsequent client agreement. Later updates may still alter the result. A new successful edit replaces the player's one-step undo history. Undo requires the same reference in the same session and rejects altered states or detected item deposits. It covers the cells actually written. It cannot undo later world simulation or restore arbitrary plugin state. On timeout, disconnect or a partial edit, resurvey before acting. See [the security model](../SECURITY.md) for the trust boundary.

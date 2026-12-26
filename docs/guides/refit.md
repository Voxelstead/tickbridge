# Change a build

## Stage

For a blank design call `mc_survey` with `origin`, `size`, `scene:{"fill":"air"}`, `format:"brief"`. For existing work use a scene without assumed cells. Pass its ref to `mc_model` with local stamps and pieces. Marks survive. Prefix a stamp's marks with `"as":"east"`. Check `draft.changed`, `draft.removes`, support and paths. Keep at most two scenes. Export complete geometry via `mc_schematic`. Compare refs before live work.

## Paint from a view

In `mc_view`, `extract:{"rect":[[0,0],[1,1]],"minShots":2,"minPixels":3}` selects opaque first hits with ≥3 pixels in ≥2 shots. Filter via `coverage[0]`. Other areas are protected.

For a crest add `polygon:[[0.5,0.12],[0.8,0.8],[0.5,0.58],[0.2,0.8]]` inside `extract`. Give 3–64 normalised points per tile from top left. The loop closes automatically. Clip pixel centres to both polygon (even-odd) and rect. `minFill:50` requires half the cell's visible pixels inside per shot.

Protect the final N cameras via `protectLast:N` or a closed eye box via `protectFrom:[min,max]`. These checks ignore the clip. Only opaque full cubes prove cover. Skipped cells count toward `unprovenCells`. Check `eyeOutside` and `protectFromOutside` for missing foreground. Stamp `render.extract.ref` at its scene-relative origin with `replace`. Recheck.

## Reveal a landmark

Use `marksFrom` to resolve names.

```json
{"player":"Inspector","mode":"camera","ref":"<scene>","width":192,
 "shots":["west","front","east"],"coverage":["sign","lamp","left","right"],
 "uncover":{"max":6,"within":"eaves","variants":["oak_slab[type=bottom]"]}}
```

Expose the first area. Protect others. `render.uncover.cells` lists [world XYZ, state] to clear. `gain` predicts added pixels per shot with fixed opaque geometry. Up to 4 smaller shapes get separate solutions. Reuse cells only on `sameCells`.

Set `max` to 1–8. Optimize summed visible fractions over up to 16 candidate cells. Ties favour fewer edits. Check `omittedPixels`, `unknown`, `deeper` and `excluded`. Never infer air from gaps. Simulate via `mc_model` and an overlay. Compare with `before` on identical cameras. Check support, paths and lit silhouettes.

## Refit known variants

1. Detach a distinctive crop via `mc_model`, `extract:{"ref":"<scene>"}`, world origin and size. Set `includeAir` only to match empty space.
2. On the scene call `mc_survey` with `pattern:{"ref":"<part>","mirror":true,"errors":2}`. Omit format. Inspect `poses` and `different`. A pose maps local zero to `at`. A missing target cell rules out a match. Narrow costly searches.
3. Build an equally sized detached model in the same orientation. Preserve local differences. Target edits only. Use explicit air for deletions.
4. Call `mc_model` with `ref:"<scene>"` and `refit:{"from":"<part>","to":"<edits>","errors":2,"poses":[{"at":[4,64,3],"rotate":90}]}`. Select ≤64 poses. Check counts and preserved examples. Compare this read-only result. Recapture expired refs.

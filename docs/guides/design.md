# Model a reusable part

1. Use a `mc_status` player. Local zero is the box minimum.
2. `mc_registry` with `kind:"palette", expanded:true` filters by face, form and families. Check error and source. For one colour use `distinct:"family"` or `"color"`. Raise `familyCost` for cohesion. `preview:true` shows forms and faces.
3. Build a tapered quadratic arc with `mc_model`.

```json
{"player":"Inspector","size":[15,14,5],"keep":true,"summary":true,
 "marks":{"foot":[7,0,2],"crest":[[5,6,0],[9,9,4]],"approach":{"eye":[7.5,2,-9],"focus":[7.5,7,2.5]}},
 "pieces":[
  {"from":[2,2,2],"via":[[7,13,2]],"to":[12,2,2],"shape":"sweep",
   "radii":[1.7,0.9,1.7],"block":["tuff","stone_bricks"],"patch":{"size":4,"seed":7}}
]}
```

4. Reuse the ref for `template`. Set `pivot` to a local cell or its mark name, e.g. `"foot"`, and `at` to its destination. Replace states, add local `stamps` and `pieces`, then mirror X and rotate clockwise. To keep stair properties use `replace:[["oak_stairs[*]","spruce_stairs[*]"]]`. No wildcard uses defaults. `only:["oak_stairs[half=top,*]"]` matches upper stairs at any orientation. `omit` removes a cell from the footprint. `air` targets it for clearing.
5. Audit `mc_survey` formats `support`, `components` and `materials`. Use `orientation` before rotating. See `tickbridge://guide/view` and `tickbridge://guide/refit` for cameras and larger drafts.

For cliffs use `{"shape":"loft","rings":[[7,0,6,1,1],[6,9,6,5,4],[7,10,6,6,5]],"block":"tuff","patch":{"seed":9,"size":4,"erode":2}}`. Each [x,y,z,rx,rz] specifies a section on an increasing integer Y plane. Check thin parts for gaps.

For a free spine give loft `up:[0,1,0]` and omit axis. Rings follow a polyline. Radius 2 follows the projected up vector, then turns with the bends. Widen tight turns on FOLDED_LOFT.

For a canopy use `{"shape":"sheet","net":[[[0,5,0],[6,1,0],[12,5,0]],[[2,6,6],[6,9,6],[10,6,6]]],"block":"dark_prismarine"}`. Use 2–4 rows of 2–4 points each. `exposed:["up"]` selects existing blocks with known air above. A palette patch with `spread:1` varies the gradient by up to one step.

Use ≤64 marks. Stamp with `"as":"north"` to include `north.approach`. `mc_survey format=marks` lists world positions. Test `mc_path` with a ref and feet XYZ or cell names, e.g. `{"from":"spawn","at":["shop","gate"]}`. For a walk use `summary:"route"` to suggest `via` stops and `legTicks`. Check them live. On one level `bridge:true` minimizes supports, then steps. Runs are inclusive floor endpoints. Only air can be filled. Verify crossings live.

Model limit 65,536 cells, 128 per axis. Kept designs expire after one hour. `library:"list"` lists them and `library:"<ref>"` releases one. Ordinary observations expire after five minutes or eviction. Designs grant no edits.

Persist with `mc_schematic`, a granted alias and fresh `requestId`. Save detached with `component:true`. Load with the same flag, optionally `keep:true`, without `live`, `ref` or `includeAir`. Optional Sponge metadata stores the footprint and marks. Editors may strip it. Detach a known region via `mc_model` with `extract:{"ref":"<source>"}` and optional `origin` and `size`. Air defaults off.

# Check a sight line

Freeze ≤4,194,304 cells with `mc_survey`, `scene:true`, `origin`, `size`, optional `waitMs`. Gaps stay unknown. Two scenes per player. Use `mc_view`.

```json
{"player":"Inspector","ref":"<ref>","mode":"camera","width":192,
 "shots":[{"eye":[-2.5,2,-6],"focus":[7,5,2]},{"eye":[7.5,2,-6],"focus":[7,5,2]}],
 "coverage":[[[6,4,1],[8,6,3]],[[0,0,0],[4,9,4]]],"blockers":3}
```

Filter via `coverage:[{"area":"crest","only":["diamond_block","copper_grate[*]"]}]`. Omit area for the whole view. `[*]` matches any state.

`pixels` counts first hits. `isolatedPixels` includes hidden samples. Blockers give [pos,state,pixels,gainIfRemoved,uncertain]. Gain assumes fixed neighbours. `outside` misses the grid. `exited` leaves it with no hit. Beyond is unknown. `eyeOutside` lists shots with clipped foreground. See `ray.entryDistance`. Use `picks` for normalized [u,v] rays.

Preview with `scene:[{"ref":"<base>"},{"ref":"<plan>","overlay":true}]`. Only authored cells replace known states. `image:true` gives a contact sheet. `mode:"iso", angle:"auto"` refines 24 rough views. Keep the chosen angle. `fit:true` crops around occupied and unknown cells.

Give `before` a same-bounds ref. Check gained, lost, replaced and uncertain first hits in each area's `delta`. Rear layers are excluded. For one target use `image:"visibility"` to show direct and blocked pixels. Use `image:"changes"` with before for a single target or the full view without coverage. See `render.legend`. Both colour the centre rays.

With `contrast:true`, keep camera and light fixed. `parts` and `largest` measure four-connected patches. `meanOklab100` gives mean edge colour distance ×100 against known neighbours. Frame, unknown and no-hit edges are separate.

Fix named world points with `marksFrom` set to the original ref. For a route replace shots with `walk:{"from":"spawn","to":"gate","lookAt":"lamp"}`, `coverage:["lamp"]`. Omit lookAt for level travel heading. Check visible spans, hidden, uncertain and noProjection across ≤192 positions. Add `uncover:{"max":2}` for gains per step or `image:true` for key views.

`studioLight:true` illustrates daylight. Use `"night"` for local light. `mc_survey` with ref, `format:"light"`, `points` predicts static block light from `blockLight` to `possibleMax`. Include a 14-block margin or solid walls. Check `mc_snapshot` with `include:["light"]` and nearby blocks after updates settle.

`glass:true` gives `throughGlass` behind ≤8 panels. `cutouts:true` approximates leaves and grates via `ray.optical` and `opticalPixels`. Check capped and unknown rays. First hits, blockers and clicks stay solid.

`materials:3` lists top first hits and all swatch totals per frame. Compare `mc_survey format=materials` for block counts.

Camera and iso width ≤1024 within sheet budget. `samples:4` smooths PNGs only. Evidence uses centre rays. Geometry, colour, light and transmission are schematic. Verify client appearance separately.

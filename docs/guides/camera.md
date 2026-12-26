# Read a live view

`mc_view` is a schematic of client observations. Never describe it as a screenshot. In play focus use map, height, slice, entities, slots or camera. No authoring, camera sets or automated design review.

1. Check `mc_status`. Bind an observation to the player, marker and current world. For a live camera the player must have a known pose. Include the eyes inside the capture.
2. Freeze a box in world XYZ using `mc_survey` with origin, size, optional waitMs and format brief. Add `scene:true` for a large view, maximum 4,194,304 cells. An unknown block is neither air nor a safe landing. Reconnects and world changes invalidate old observations.
3. Reuse its ref to inspect a map or a single slice. Specify one world coordinate x, y or z with slice. Use entities and slots against current state only. Use `pick:[0.5,0.5]` to identify a point in the PNG.
4. To check several camera rays cheaply, give `picks` from normalized top left. Add `image:true` if you also need a PNG. A pick is a pixel-centre observation. The camera uses the current pose unless eye and focus are specified together. `eyeOutside` flags missing foreground, `outside` misses the box and `exited` reaches its far side. None proves the world is empty.

```json
{"player":"LabAlice","ref":"<ref>","mode":"camera","width":256,
 "picks":[[0.5,0.5],[0.2,0.7]],"image":true}
```

Before activating a block check the exact live crosshair and reachable face with `mc_observe`, `fields:["aim"]`, `aimAt` and optional `aimFace`. Use a matching postcondition. A menu opening alone does not identify a face. Check held slot and pending clicks with `fields:["sync"]`. For nearby Paper evidence use `mc_snapshot` if available. Refresh on movement and marker changes.

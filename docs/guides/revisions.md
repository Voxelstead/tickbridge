# Verify an authorized change

Review the operator's grants in `mc_status`. Use a fresh `requestId` per write. Retry only the identical request. Keep the world, account, marker and region fixed.

1. Compare known refs of equal bounds in `mc_compare`. Pass `ref`, `against` and `partition:true` for single packets or `partition:"batch"` for grouped packets. Use `visits:true` to group regions by reach from unchanged floors or pass candidate feet as `visits:[[0,64,0],[32,64,0]]`. Check for `uncovered`. Follow `visits.route` in order with zero-based region indices. `minimum:true` counts stops among eligible candidates only. Verify routes with `mc_path`.
2. Review region changes, supports and removals. For an exact match, copy the approved box and digest to `mc_construct`. Example for an addition

```json
{"player":"Builder","requestId":"raise-1","op":"apply","ref":"<old>",
 "patch":{"to":"<new>","origin":[1,70,2],"size":[3,4,5]},
 "deltaSha256":"<reviewed box digest>","reader":"Reader","waitMs":4500}
```

This checks all targeted old states live. A digest grants no rights. Every direct write checks installed supports. Save the **returned** ref for undo. Set `remove:true` inside the patch only for intended deletions.

3. For finer review or recovery use `mc_model` with `live:true`, origin, size, waitMs and `patch:{"from":"<old>","to":"<new>"}`. Inspect `already`, `pending`, `targetAir` and conflicts. Skip completed regions. Recheck the new digest. Use this model ref and its reviewed digest in `mc_construct` with `strict:true` and no patch.
4. `apply` adds into air. `revise` can replace owned cells. `checkOnly:true` tests preconditions. For multiple packets use `batch:true`. Each part rechecks and commits separately after preflights. Keep partial receipts. A support failure can roll back its own part. Reconcile any uncertain outcome.
5. Check `effect.status`. Add a second `reader` for full-model verification or use `mc_compare`. A mismatch keeps the receipt. Use `mc_snapshot` with `include:["states"]` for nearby Paper evidence. `audit` checks actual support.
6. Undo in reverse dependency order. Use `undoRef` if returned, otherwise `ref`. A reused model can have several independent receipts. Inspect `mc_observe` with `fields:["edits"]` (newest first, `limit` and `offset` from `edits.next`). Pass a fresh marker after reconnecting. A normal stop or crash loses ownership. For an authorized managed restart only use `mc_lab` with `op:"restart",keepEdits:true`. Check `editsTransferred` and recheck state. Expiry still applies.

Use `mc_compare` on A and B with `progress:["Builder","Reader"]` to sample changed cells. `equal` still compares A to B. Already means B, pending means A, conflict means a third state, disputed means disagreement, unknown means no coverage. `allAtGoal` needs B on every reader. Check `firstUnknown`, `seenBy`, markers and backend confirmation. Samples are independent. Partitioning adds regional counts.

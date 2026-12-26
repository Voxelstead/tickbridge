//! Turn two reviewed grids into small, deterministic live edits. Deltas
//! contain no permissions. The model still needs a fresh target observation,
//! and Studio independently checks the exact preimage and ownership.
use super::{Capture, Fault, Grid, Outcome, Player, Pos, Region, Registry, UNKNOWN};
use crate::scene;
use serde::Deserialize;
use serde_json::{Value, json};

mod cut;
#[derive(Deserialize, Clone, Copy)]
#[serde(try_from = "Value")]
pub(crate) enum Partition {
    Batch,
    Single(bool),
}

impl TryFrom<Value> for Partition {
    type Error = &'static str;
    fn try_from(v: Value) -> Result<Self, Self::Error> {
        match v {
            Value::String(s) if s == "batch" => Ok(Self::Batch),
            Value::Bool(v) => Ok(Self::Single(v)),
            _ => Err("expected boolean or batch"),
        }
    }
}

pub(crate) mod progress;
pub(crate) mod visits;

const MAX_PARTS: usize = 64;
const MAX_CHANGES: usize = 131072;

pub(super) fn get(p: &Player, id: String) -> Outcome<Capture> {
    let c = scene::read(
        Region {
            r#ref: Some(id),
            ..Default::default()
        },
        p,
    )?;
    if c.scene.as_ref().is_some_and(|s| s.assumed != 0) {
        return Err("ASSUMED_LAYER".into());
    }
    Ok(c)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Patch {
    from: String,
    to: String,
    #[serde(default)]
    remove: bool,
}

fn bounds(
    grid: &Grid,
    origin: Option<Pos>,
    size: Option<[usize; 3]>,
) -> Outcome<(Pos, [usize; 3])> {
    let (origin, size) = match (origin, size) {
        (Some(at), Some(size)) => (at, size),
        (None, None) => (grid.origin, grid.size),
        _ => return Err("PATCH_BOUNDS".into()),
    };
    if size.iter().any(|&v| !(1..=128).contains(&v))
        || size.iter().product::<usize>() > 65536
        || grid.index(origin).is_none()
        || grid
            .index(std::array::from_fn(|k| origin[k] + size[k] as i32 - 1))
            .is_none()
    {
        return Err("PATCH_BOUNDS".into());
    }
    Ok((origin, size))
}

struct Staged {
    generation: u64,
    grid: Grid,
    plan: super::Plan,
    already: usize,
}

// A reviewed section is a pair of immutable sources and a box. Only a
// fresh observation can supply the baseline of a Studio request.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Reviewed {
    to: String,
    origin: Pos,
    size: [usize; 3],
    #[serde(default)]
    remove: bool,
}

impl Reviewed {
    pub(crate) async fn capture(
        self,
        p: &Player,
        from: String,
        wait: Option<u64>,
        expected: &str,
    ) -> Outcome<Capture> {
        let patch = Patch {
            from,
            to: self.to,
            remove: self.remove,
        };
        let staged = stage(p, patch, Some(self.origin), Some(self.size), wait).await?;
        // Never reinterpret a partially applied region as an approved
        // smaller change. Reconcile via progress and a fresh live preview.
        if staged.already != 0 {
            return Err(Fault(
                json!({"ok":false,"error":"DELTA_MISMATCH","already":staged.already,"changed":0}),
            ));
        }
        staged.plan.check(&p.db, &staged.grid, expected)?;
        staged.plan.publish(
            p,
            staged.generation,
            std::sync::Arc::new(staged.grid),
            false,
        )
    }
}

pub(super) async fn preview(p: &Player, request: super::Request, patch: Patch) -> Outcome {
    let mut staged = stage(p, patch, request.origin, request.size, request.wait_ms).await?;
    staged.plan.marks = request.marks;
    let already = staged.already;
    let pending = staged.plan.targets.len() - already;
    let mut v = super::store(
        p,
        staged.generation,
        staged.grid,
        staged.plan,
        request.summary,
        false,
    )?;
    v["patch"] = json!({"already":already,"pending":pending});
    Ok(v)
}

async fn stage(
    p: &Player,
    patch: Patch,
    origin: Option<Pos>,
    size: Option<[usize; 3]>,
    wait: Option<u64>,
) -> Outcome<Staged> {
    let a = get(p, patch.from)?;
    let b = get(p, patch.to)?;
    if a.grid.origin != b.grid.origin || a.grid.size != b.grid.size || a.generation != b.generation
    {
        return Err("REGION_MISMATCH".into());
    }
    let (origin, size) = bounds(&a.grid, origin, size)?;
    // Keep only the bounded crops across a wait. Otherwise an evicted
    // pair of large scenes would remain pinned for every pending request.
    let g = a.generation;
    let before = a.grid.crop(origin, size);
    let after = b.grid.crop(origin, size);
    drop((a, b));
    let scope = Region {
        origin: Some(origin),
        size: Some(size),
        r#ref: None,
    };
    if let Some(ms) = wait
        && Region::wait_at(p, ms, g, origin, size).await?.1
    {
        return Err("UNLOADED".into());
    }
    let base = {
        let s = p.state();
        s.check(g)?;
        scope.live(&s)?
    };
    let mut out = Grid {
        origin,
        size,
        ids: base.ids.clone(),
    };
    let mut targets = Vec::new();
    let mut already = 0;
    let mut conflicts = 0;
    let mut examples = Vec::new();
    for i in 0..out.ids.len() {
        let (old, new) = (before.ids[i], after.ids[i]);
        if old == UNKNOWN || new == UNKNOWN {
            return Err("INCOMPLETE_DELTA".into());
        }
        if old == new {
            continue;
        }
        if new == 0 && !patch.remove {
            return Err("EXPLICIT_REMOVAL_REQUIRED".into());
        }
        let current = base.ids[i];
        if current == UNKNOWN {
            return Err("UNLOADED".into());
        }
        if current == new {
            already += 1;
        } else if current != old {
            conflicts += 1;
            if examples.len() < 4 {
                examples.push(json!([
                    out.pos(i),
                    p.db.label(old),
                    p.db.label(current),
                    p.db.label(new)
                ]));
            }
        }
        out.ids[i] = new;
        targets.push(i as u16);
    }
    if conflicts > 0 {
        return Err(Fault(
            json!({"ok":false,"error":"PATCH_CONFLICT","count":conflicts,
        "columns":["at","from","actual","to"],"samples":examples,"already":already}),
        ));
    }
    if targets.is_empty() {
        return Err("EMPTY_DELTA".into());
    }
    Ok(Staged {
        generation: g,
        grid: out,
        plan: super::Plan {
            baseline: Some(base),
            targets,
            marks: Default::default(),
        },
        already,
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct Extract {
    r#ref: String,
    #[serde(default)]
    include_air: bool,
}

pub(super) fn extract(p: &Player, request: super::Request, extract: Extract) -> Outcome {
    let c = get(p, extract.r#ref)?;
    let (origin, size) = bounds(&c.grid, request.origin, request.size)?;
    let grid = c.grid.crop(origin, size);
    if grid.ids.contains(&UNKNOWN) {
        return Err("UNLOADED".into());
    }
    let targets = grid
        .ids
        .iter()
        .enumerate()
        .filter(|(_, id)| extract.include_air || !p.db.block(**id).is_some_and(|b| b.air()))
        .map(|(i, _)| i as u16)
        .collect();
    // Geometry only. Strip observations, action markers, history and any
    // earlier baseline. A retained asset cannot directly authorize Studio.
    super::store(
        p,
        c.generation,
        grid,
        super::Plan {
            baseline: None,
            targets,
            marks: request.marks,
        },
        request.summary,
        request.keep,
    )
}

pub(crate) fn analyse(
    db: &Registry,
    old: &Capture,
    new: &Capture,
    partition: Partition,
    visits: Option<&visits::Request>,
    witnesses: &[progress::Witness],
    report: &mut Value,
) -> Outcome<()> {
    if [old, new]
        .iter()
        .any(|c| c.scene.as_ref().is_some_and(|s| s.assumed != 0))
    {
        return Err("ASSUMED_LAYER".into());
    }
    let a = &old.grid;
    let b = &new.grid;
    if a.origin != b.origin || a.size != b.size {
        return Err("REGION_MISMATCH".into());
    }
    let mut changes = Vec::new();
    for (i, (&x, &y)) in a.ids.iter().zip(&b.ids).enumerate() {
        if x == UNKNOWN || y == UNKNOWN {
            return Err("INCOMPLETE_DELTA".into());
        }
        if x != y {
            if changes.len() >= MAX_CHANGES {
                return Err("DELTA_SCOPE_LIMIT".into());
            }
            changes.push(a.pos(i));
        }
    }
    if matches!(partition, Partition::Single(false)) {
        let items = changes.into_iter().map(|pos| (0, pos)).collect::<Vec<_>>();
        report["progress"] = progress::check(witnesses, db, a, b, &items, &mut [])?;
        return Ok(());
    }
    let batch = matches!(partition, Partition::Batch);
    let mut order = Vec::with_capacity(changes.len());
    let mut out = Vec::new();
    let mut spans = Vec::new();
    let mut todo = vec![changes];
    while let Some(cells) = todo.pop() {
        if cells.is_empty() {
            continue;
        }
        if out.len() + todo.len() >= MAX_PARTS {
            return Err("DELTA_SCOPE_LIMIT".into());
        }
        let frame = cut::Box3::from(&cells);
        let min = frame.min;
        let size = frame.size();
        if size.iter().product::<usize>() <= 65536
            && size.iter().all(|&v| v <= 64)
            && (batch || cells.len() <= 4096)
        {
            let before = a.crop(min, size);
            let after = b.crop(min, size);
            let targets: Vec<_> = cells
                .iter()
                .map(|&p| before.index(p).unwrap() as u16)
                .collect();
            let adds = targets
                .iter()
                .filter(|&&i| before.ids[i as usize] == 0)
                .count();
            let removes = targets
                .iter()
                .filter(|&&i| after.ids[i as usize] == 0)
                .count();
            let apply = adds == cells.len();
            let packets = if batch {
                match crate::studio::packets(db, &before, &after, &targets, apply) {
                    Ok(n) => Some(n),
                    Err(e)
                        if matches!(
                            e.0["error"].as_str(),
                            Some("SUPPORT_CYCLE" | "BATCH_LIMIT")
                        ) =>
                    {
                        None
                    }
                    Err(e) => return Err(e),
                }
            } else {
                crate::studio::limits(db, &after, Some(&before), &targets, true)
                    .is_none()
                    .then_some(1)
            };
            if let Some(packets) = packets {
                let part = out.len();
                spans.push([min, frame.max]);
                order.extend(cells.iter().map(|&p| (part, p)));
                let mut row = json!({"origin":min,"size":size,"changes":cells.len(),"adds":adds,"removes":removes,
                "deltaSha256":super::fingerprint(db,&before,&after,&targets)});
                if batch {
                    row["packets"] = packets.into();
                    row["op"] = if apply { "apply" } else { "revise" }.into();
                }
                out.push(row);
                continue;
            }
        }
        let (axis, split) = frame
            .split(db, a, b, &cells, batch)
            .ok_or("LINKED_REGION_LIMIT")?;
        let (left, right) = cells.into_iter().partition(|p| p[axis] < split);
        todo.push(right);
        todo.push(left);
    }
    let edges =
        crate::support::graph(db, a, b, out.len(), order.iter().copied()).ok_or("SUPPORT_CYCLE")?;
    let sequence = edges.order(out.len()).ok_or("SUPPORT_CYCLE")?;
    if let Some(mode) = visits {
        let spans = sequence.iter().map(|&i| spans[i]).collect::<Vec<_>>();
        let requires = edges.prerequisites(&sequence);
        report["visits"] = visits::plan(db, a, b, &spans, mode, &requires);
    }
    if !witnesses.is_empty() {
        report["progress"] = progress::check(witnesses, db, a, b, &order, &mut out)?;
    }
    report["regions"] = Value::Array(sequence.into_iter().map(|i| out[i].take()).collect());
    Ok(())
}

//! Detached parts can be located in an immutable grid, then selectively
//! refitted. A pose places local cell zero. There is no implicit "edit all".
use super::{
    Capture, Fault, Grid, Outcome, Player, Pos, Registry, State, UNKNOWN, marks::Pose, template,
};
use crate::scene;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
mod search;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Pattern {
    r#ref: String,
    #[serde(default)]
    errors: usize,
    #[serde(default)]
    mirror: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Refit {
    from: String,
    to: String,
    poses: Vec<Placement>,
    #[serde(default)]
    errors: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Placement {
    at: Pos,
    #[serde(default)]
    rotate: u16,
    #[serde(default)]
    mirror: bool,
}

struct Part {
    grid: Arc<Grid>,
    plan: Arc<super::Plan>,
}

impl Part {
    fn read(p: &Player, id: String) -> Outcome<Self> {
        let capture = template::detached(p, id)?;
        Ok(Self {
            grid: capture.grid,
            plan: capture.plan.ok_or("TEMPLATE_REQUIRED")?,
        })
    }
    fn check(&self, db: &Registry, errors: usize) -> Outcome<()> {
        // Empty margins and explicit air are not evidence of a motif.
        let solid = self
            .cells()
            .filter(|&(_, v)| db.block(v).is_some_and(|b| !b.air()))
            .count();
        if errors > 1024 || 2 * errors >= solid {
            return Err(Fault(
                json!({"ok":false,"error":"PATTERN_LIMIT","nonAir":solid,"maxErrors":solid.checked_sub(1).map(|n|(n/2).min(1024))}),
            ));
        }
        Ok(())
    }
    fn cells(&self) -> impl Iterator<Item = (usize, State)> {
        self.plan.targets.iter().map(|&j| {
            let i = usize::from(j);
            (i, self.grid.ids[i])
        })
    }
}

pub(crate) struct Search {
    part: Part,
    errors: usize,
    mirror: bool,
}

impl Pattern {
    pub fn resolve(self, p: &Player) -> Outcome<Search> {
        Ok(Search {
            part: Part::read(p, self.r#ref)?,
            errors: self.errors,
            mirror: self.mirror,
        })
    }
}

pub(super) async fn refit(p: &Player, target: String, edit: Refit) -> Outcome {
    let permit = crate::jobs::media()?;
    let old = Part::read(p, edit.from)?;
    let new = Part::read(p, edit.to)?;
    let scene = super::delta::get(p, target)?;
    if old.grid.size != new.grid.size {
        return Err("REGION_MISMATCH".into());
    }
    let count = edit.poses.len();
    if !(1..=64).contains(&count)
        || (old.plan.targets.len() + new.plan.targets.len()) * count > 2_097_152
    {
        return Err("MODEL_WORK_LIMIT".into());
    }
    let db = p.db.clone();
    let (result, report) = crate::jobs::compute("MODEL_FAILED", move || {
        let _slot = permit;
        old.check(&db, edit.errors)?;
        update(&db, scene, old, new, edit.poses, edit.errors)
    })
    .await??;
    let c = scene::store(p, result)?;
    let mut out = c.meta();
    out["refit"] = report;
    Ok(out)
}

fn update(
    db: &Registry,
    scene: Capture,
    old: Part,
    new: Part,
    poses: Vec<Placement>,
    errors: usize,
) -> Outcome<(Capture, Value)> {
    let base = &scene.grid;
    let src = &old.grid;
    let mut before = vec![None; src.ids.len()];
    for (i, id) in old.cells() {
        before[i] = Some(id)
    }
    let mut out = Grid::clone(base);
    let mut claimed = vec![false; base.ids.len()];
    let (mut changed, mut already, mut kept) = (0, 0, 0);
    let mut samples = Vec::new();
    let mut deviations = Vec::new();
    for (n, item) in poses.into_iter().enumerate() {
        let pose = Pose {
            at: item.at,
            rotate: item.rotate,
            mirror: item.mirror,
            pivot: [0; 3],
        };
        let (origin, size) = pose.bounds(src.size)?;
        if base.index(origin).is_none()
            || base
                .index(std::array::from_fn(|k| origin[k] + size[k] as i32 - 1))
                .is_none()
        {
            return Err("OUTSIDE_MODEL".into());
        }
        let dest = |i| {
            let at = pose.transform(src.local(i));
            base.index(at)
                .filter(|&j| base.ids[j] != UNKNOWN)
                .ok_or_else(|| {
                    Fault(json!({"ok":false,"error":"UNKNOWN_UNDERLAY","at":at,"pose":n}))
                })
        };
        let orient = |v, i| {
            db.orient(v, pose.rotate / 90, pose.mirror)
                .ok_or_else(||Fault(json!({"ok":false,"error":"UNSUPPORTED_ORIENTATION","pose":n,"local":src.local(i),"state":db.label(v)})))
        };
        let mut reserve = |j| -> Outcome<()> {
            if std::mem::replace(&mut claimed[j], true) {
                return Err(Fault(
                    json!({"ok":false,"error":"OVERLAPPING_INSTANCES","at":base.pos(j),"pose":n}),
                ));
            }
            Ok(())
        };
        let mut diff = 0;
        for (i, v) in old.cells() {
            let j = dest(i)?;
            reserve(j)?;
            if base.ids[j] != orient(v, i)? {
                diff += 1;
            }
        }
        if diff > errors {
            return Err(Fault(
                json!({"ok":false,"error":"INSTANCE_MISMATCH","pose":n,"different":diff}),
            ));
        }
        deviations.push(diff);
        // Only author the requested change. Local variants win over a
        // change to their cell, including an addition in a former hole.
        for (i, v) in new.cells() {
            if before[i] == Some(v) {
                continue;
            }
            let j = dest(i)?;
            if before[i].is_none() {
                reserve(j)?
            }
            let prev = orient(before[i].unwrap_or(0), i)?;
            let next = orient(v, i)?;
            let actual = base.ids[j];
            if actual == next {
                already += 1;
            } else if actual == prev {
                out.ids[j] = next;
                changed += 1;
            } else {
                kept += 1;
                if samples.len() < 4 {
                    samples.push(json!([base.pos(j), db.label(actual), db.label(next)]));
                }
            }
        }
    }
    let mut report = json!({"poses":deviations.len(),"different":deviations,"changed":changed,"already":already,"preserved":kept});
    if kept != 0 {
        report["columns"] = json!(["at", "kept", "requested"]);
        report["samples"] = samples.into();
    }
    Ok((
        scene::derived(&scene, out, scene.marks().cloned().unwrap_or_default()),
        report,
    ))
}

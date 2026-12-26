//! Visibility along a frozen walk. Use the same path, voxel clipping and
//! first-hit tests as individual requests. Rank moments after measuring
//! every waypoint, not by interpolating between a handful of keyframes.
use super::{Camera, Lens, Options, Projection, Shot, Stats, ray, uncover};
use crate::{
    collision::EYE,
    model::marks::Named,
    navigation::{self, Waypoint},
    region::Capture,
    server::Outcome,
    state::Point,
    world::Pos,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::ops::Range;

const RAYS: usize = 2_097_152;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(in crate::render) struct Input {
    from: Named<Waypoint>,
    to: Named<Waypoint>,
    look_at: Option<Named<Point>>,
}
pub(in crate::render) struct Walk {
    from: Waypoint,
    to: Waypoint,
    focus: Option<Point>,
}

impl Input {
    pub(in crate::render) fn named(&self) -> bool {
        matches!(self.from, Named::Name(_))
            || matches!(self.to, Named::Name(_))
            || matches!(self.look_at, Some(Named::Name(_)))
    }

    pub(in crate::render) fn resolve(self, c: &Capture) -> Outcome<Walk> {
        let pose = c.world_pose();
        let waypoint = |v: Named<Waypoint>| v.resolve(c, pose, |mark| mark.pivot().map(Into::into));
        Ok(Walk {
            from: waypoint(self.from)?,
            to: waypoint(self.to)?,
            focus: self
                .look_at
                .map(|v| {
                    v.resolve(c, pose, |m| {
                        m.pivot().map(|pos| pos.map(|n| f64::from(n) + 0.5))
                    })
                })
                .transpose()?,
        })
    }
}

impl Projection {
    // All corners at positive depth bound the entire projected box.
    // Keep an extra pixel for roundoff. At a near-plane crossing,
    // use every ray. This is purely a work reduction.
    fn crop(&self, [lo, hi]: [Pos; 2]) -> [Range<usize>; 2] {
        let dimensions = [self.width, self.height];
        let mut min = dimensions;
        let mut max = [0; 2];
        let mut positive = 0;
        for i in 0..8 {
            let d: Point = std::array::from_fn(|k| {
                f64::from(if i & (1 << k) == 0 { lo[k] } else { hi[k] + 1 }) - self.center.eye[k]
            });
            let dot = |unit: Point| d[0] * unit[0] + d[1] * unit[1] + d[2] * unit[2];
            let z = dot(self.forward);
            if z <= ray::EPS {
                continue;
            }
            positive += 1;
            for (k, axis) in [self.right, self.down].into_iter().enumerate() {
                let coord = dimensions[k] as f64 * 0.5 + dot(axis) / (self.scale * z);
                min[k] = min[k].min((coord - 1.).floor() as usize);
                max[k] = max[k].max(((coord + 1.).ceil() as usize).min(dimensions[k]));
            }
        }
        match positive {
            0 => [0..0, 0..0],
            8 => std::array::from_fn(|k| min[k]..max[k].max(min[k])),
            _ => dimensions.map(|end| 0..end),
        }
    }
}

impl Walk {
    pub(super) fn review(
        &self,
        lens: &Lens<'_>,
        width: usize,
        fov: f64,
        options: &Options,
        report: &mut Value,
    ) -> Outcome<Vec<Shot>> {
        let scene = lens.scene;
        let (route, ticks) = navigation::viewpoints(scene.grid, scene.db, self.from, self.to)?;
        let mut cameras = Vec::with_capacity(route.len());
        let mut total = 0;
        let mut rows = Vec::with_capacity(route.len());
        let mut changes = Stats::new(1, false);
        let mut frames = Vec::new();
        let limit = if let Some(q) = &options.uncover {
            uncover::PIXELS / (1 + q.variants.len())
        } else {
            RAYS
        };
        for (i, p) in route.iter().enumerate() {
            let mut eye = p.center();
            eye[1] += EYE;
            let focus = self.focus.unwrap_or_else(|| {
                // Horizontal heading of the departing segment. At the
                // destination continue looking in the arrival direction.
                let a = i.min(route.len() - 2);
                let from = route[a].center();
                let to = route[a + 1].center();
                [eye[0] + to[0] - from[0], eye[1], eye[2] + to[2] - from[2]]
            });
            let shot = Shot {
                eye,
                focus,
                fov: Some(fov),
            };
            cameras.push(shot);
            let (eye, rotation) = shot.camera(scene.grid)?;
            let c = Camera {
                eye,
                rotation,
                iso: false,
                fov,
                pick: None,
            };
            let p = Projection::new(scene.grid, &c, width, [0.; 2], &lens.hull);
            let [xs, ys] = p.crop(lens.regions[0].bounds);
            total += xs.len() * ys.len();
            if total > limit {
                return Err("WALK_RASTER_LIMIT".into());
            }
            let mut stats = Stats::new(1, false);
            for y in ys {
                for x in xs.clone() {
                    let beam = p.ray(x, y);
                    let end = lens.trace(&beam);
                    if let Some((grid, index)) = &lens.before {
                        let old = ray::trace(grid, scene.db, Some(index), &beam);
                        changes.compare(old, end, lens.regions, [x, y]);
                    }
                    stats.count(end, lens, &beam, [x, y], true, options.uncover.as_ref());
                }
            }
            if options.uncover.is_some() {
                stats.chains(&mut frames);
            }
            let a = &stats.areas[0];
            rows.push([a.count, a.blocked, a.uncertain + a.unobserved]);
        }
        if let Some(q) = &options.uncover {
            report["uncover"] = uncover::report(scene, &frames, q);
            report["uncover"]["per"] = "waypoint".into();
        }
        let out = &mut report["walk"];
        *out = json!({"frames":rows.len(),"eyeHeight":EYE,"ticks":ticks,
            "heading":if self.focus.is_some(){"target"}else{"level"},
            "sampledPixels":total});
        if lens.before.is_some() {
            let mut delta = changes.areas[0].delta.report();
            if let Some(v) = delta.as_object_mut() {
                v.remove("first");
            }
            out["delta"] = delta;
        }
        let indices = moments(&rows, out);
        let shots = indices.iter().map(|&i| cameras[i]).collect::<Vec<_>>();
        out["indices"] = json!(indices);
        Ok(shots)
    }
}

// Earliest view, first reveal, largest visible footprint and the
// strongest obstruction. Break ties in travel order. Spans are inclusive.
fn moments(rows: &[[usize; 3]], out: &mut Value) -> Vec<usize> {
    let mut keys = vec![0];
    let (mut spans, mut peak, mut worst) = (Vec::<[usize; 2]>::new(), 0, 0);
    let mut previous = false;
    let obstacle = |[hit, cover, _]: [usize; 3]| (cover > 0, hit == 0, cover);
    let (mut seen, mut blocked, mut uncertain, mut missing) = (0, 0, 0, 0);
    for (i, &[hit, cover, gap]) in rows.iter().enumerate() {
        if hit > 0 {
            seen += 1;
            if let Some(span) = spans.last_mut().filter(|_| previous) {
                span[1] = i;
            } else {
                spans.push([i, i]);
            }
        } else if gap > 0 {
            uncertain += 1
        } else if cover > 0 {
            blocked += 1
        } else {
            missing += 1
        }
        if hit > rows[peak][0] {
            peak = i;
        }
        if obstacle(rows[i]) > obstacle(rows[worst]) {
            worst = i;
        }
        previous = hit > 0;
    }
    out["visible"] = seen.into();
    out["spans"] = json!(spans);
    if !spans.is_empty() {
        out["peak"] = json!([peak, rows[peak][0]]);
        keys.extend([spans[0][0], peak]);
    }
    if rows[worst][1] > 0 {
        keys.push(worst);
    }
    keys.sort_unstable();
    keys.dedup();
    if keys.len() < 4 && keys.last() != Some(&(rows.len() - 1)) {
        keys.push(rows.len() - 1);
    }
    out["hidden"] = blocked.into();
    out["uncertain"] = uncertain.into();
    out["noProjection"] = missing.into();
    let sum = |k: usize| rows.iter().map(|row| row[k]).sum::<usize>();
    out["pixels"] = sum(0).into();
    out["blockedPixels"] = sum(1).into();
    out["unknownPixels"] = sum(2).into();
    keys
}

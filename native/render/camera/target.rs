//! A target can be smaller than its bounding box. Keep the opaque
//! foreground for the actual view. For the isolated projection skip
//! other materials *inside* the box too. A missing cell is never skipped.
use super::{End, Scene};
use crate::{
    model::{
        marks::{Mark, Named},
        selector,
    },
    region::Capture,
    registry::Registry,
    server::Outcome,
    world::{Grid, Pos, State, UNKNOWN},
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub(in crate::render) enum Input {
    Box(Named<[Pos; 2]>),
    Filter {
        area: Option<Named<[Pos; 2]>>,
        only: Vec<String>,
    },
}

pub(in crate::render) struct Target {
    pub bounds: [Pos; 2],
    states: Vec<bool>,
}

impl Input {
    pub fn named(&self) -> bool {
        matches!(
            self,
            Self::Box(Named::Name(_))
                | Self::Filter {
                    area: Some(Named::Name(_)),
                    ..
                }
        )
    }

    pub fn resolve(self, owner: &Capture, grid: &Grid, db: &Registry) -> Outcome<Target> {
        let (area, states) = match self {
            Self::Box(bounds) => (Some(bounds), Vec::new()),
            Self::Filter { area, only } => {
                if !(1..=32).contains(&only.len()) {
                    return Err("COVERAGE_FILTER_LIMIT".into());
                }
                let mut selected = vec![false; db.states];
                for expr in only {
                    for id in selector::select(db, &expr)? {
                        if db.block(id).is_none_or(|b| b.air()) {
                            return Err("SURFACE_REQUIRED".into());
                        }
                        selected[usize::from(id)] = true;
                    }
                }
                (area, selected)
            }
        };
        let bounds = if let Some(area) = area {
            let pair @ [lo, hi] = area.resolve(owner, owner.world_pose(), Mark::area)?;
            if grid.index(lo).is_none() || grid.index(hi).is_none() || (0..3).any(|i| lo[i] > hi[i])
            {
                return Err("COVERAGE_BOUNDS".into());
            }
            pair.map(|p| std::array::from_fn(|k| p[k] - grid.origin[k]))
        } else {
            [[0; 3], grid.size.map(|n| n as i32 - 1)]
        };
        Ok(Target { bounds, states })
    }
}

impl Target {
    #[inline]
    pub fn accepts(&self, id: State) -> bool {
        self.states.is_empty() || id == UNKNOWN || self.states[usize::from(id)]
    }

    #[inline]
    pub fn contains(&self, hit: &super::Surface) -> bool {
        let [lo, hi] = self.bounds;
        self.accepts(hit.id) && (0..3).all(|k| hit.cell[k] >= lo[k] && hit.cell[k] <= hi[k])
    }
}

// One index and two flag bits per blocked pixel. A scene has at most
// 2^22 cells. The occlusion budget caps the sum across all targets.
#[derive(Default)]
pub(super) struct Blockers(Vec<u32>);

impl Blockers {
    pub fn add(&mut self, grid: &Grid, cell: Pos, second: End, target: &Target) {
        let [x, y, z] = cell.map(|v| v as usize);
        let [w, _, d] = grid.size;
        let id = ((y * d + z) * w + x) as u32;
        let outcome = match second {
            End::Block(hit) if hit.id == UNKNOWN => 2,
            End::Block(hit) if target.contains(&hit) => 1,
            _ => 0,
        };
        self.0.push((id << 2) | outcome);
    }

    pub fn report(&mut self, scene: &Scene<'_>, limit: usize) -> Value {
        use std::{cmp::Reverse, collections::BinaryHeap};
        self.0.sort_unstable();
        let mut top = BinaryHeap::with_capacity(limit + 1);
        for group in self.0.chunk_by(|x, y| x >> 2 == y >> 2) {
            let first = group.partition_point(|x| x & 3 == 0);
            let known = group.partition_point(|x| x & 3 < 2);
            // Stable Y/Z/X tie break. Counts for a removal assume no
            // neighbour updates and never include a ray ending in unknown.
            top.push((
                Reverse(group.len()),
                (group[0] >> 2) as usize,
                known - first,
                group.len() - known,
            ));
            if top.len() > limit {
                top.pop();
            }
        }
        let grid = scene.grid;
        Value::Array(
            top.into_sorted_vec()
                .into_iter()
                .map(|(Reverse(n), i, gain, uncertain)| {
                    json!([grid.pos(i), scene.db.label(grid.ids[i]), n, gain, uncertain])
                })
                .collect(),
        )
    }
}

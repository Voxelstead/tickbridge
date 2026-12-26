//! Structural visibility counterfactuals. A pixel becomes visible only if
//! each intervening cell clears the ray. Score complete blocker sets across
//! views, without rendering a different scene for each subset.
use super::{End, Lens, MISSING, Ray, Scene, Surface, Target, ray, target};
use crate::{
    registry::{Block, Registry},
    server::Outcome,
    world::State,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::cmp::Reverse;
use std::collections::BinaryHeap;

pub(in crate::render) const DEPTH: usize = 8;
pub(in crate::render) const PIXELS: usize = 524_288;
const CANDIDATES: usize = 16;
const END: u32 = u32::MAX;
type Chain = [u32; DEPTH];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(in crate::render) struct Input {
    pub max: usize,
    pub within: Option<target::Input>,
    #[serde(default)]
    pub variants: Vec<String>,
}
pub(in crate::render) struct Query {
    pub max: usize,
    pub within: Option<Target>,
    pub variants: Vec<State>,
}

impl Input {
    pub(in crate::render) fn replacements(&self, db: &Registry) -> Outcome<Vec<State>> {
        if self.variants.len() > 4 {
            return Err("VARIANT_LIMIT".into());
        }
        let mut ids = Vec::new();
        for name in &self.variants {
            let id = crate::model::state(db, name).ok_or("INVALID_VARIANT")?;
            if !db.block(id).is_some_and(|b| !b.air()) || ids.contains(&id) {
                return Err("INVALID_VARIANT".into());
            }
            ids.push(id);
        }
        Ok(ids)
    }
}

// Reuse the original beam only for geometry that can shrink. Prove
// containment box by box. Losing a candidate at a seam is preferable to
// overlooking a new obstruction on a ray outside the original silhouette.
fn clears(lens: &Lens<'_>, ray: &Ray, s: Surface, old: &Block, id: State) -> bool {
    let db = lens.scene.db;
    let Some(new) = db.block(id).and_then(|b| db.geometry(b, id)) else {
        return false; // cube fallback cannot uncover a blocked ray
    };
    if new.is_empty()
        || ray.parts(s.cell, new).is_some()
        || lens
            .regions
            .iter()
            .any(|area| area.contains(&Surface { id, ..s }))
    {
        return false;
    }
    let previous = db.geometry(old, s.id).unwrap_or(&[[0, 0, 0, 32, 32, 32]]);
    new.iter().all(|inner| {
        previous
            .iter()
            .any(|outer| (0..3).all(|k| outer[k] <= inner[k] && inner[k + 3] <= outer[k + 3]))
    })
}

#[derive(Default)]
pub(super) struct Rays {
    // One bit per requested replacement. All chains work for air.
    paths: Vec<(Chain, u8)>,
    projected: usize,
    unknown: usize,
    excluded: usize,
    deeper: usize,
}

impl Rays {
    // Called only when the isolated target is known to be behind a
    // known first hit. A missing cell between them disqualifies the ray.
    pub fn record(&mut self, lens: &Lens<'_>, query: &Query, ray: &Ray, behind: Surface) {
        let grid = lens.scene.grid;
        let mut path = [END; DEPTH];
        let mut choices = (1_u8 << query.variants.len()) - 1;
        let mut n = 0;
        let hit = ray::trace_with(grid, lens.scene.db, lens.index.as_ref(), ray, |old, s| {
            if s.cell == behind.cell {
                return false;
            }
            if n == query.max {
                self.deeper += 1;
                return false;
            }
            if query.within.as_ref().is_some_and(|t| !t.contains(&s))
                || lens.regions[1..].iter().any(|t| t.contains(&s))
            {
                self.excluded += 1;
                return false;
            }
            for (i, &id) in query.variants.iter().enumerate() {
                if choices & (1 << i) != 0 && !clears(lens, ray, s, old, id) {
                    choices &= !(1 << i);
                }
            }
            let [x, y, z] = s.cell.map(|v| v as usize);
            let [w, _, d] = grid.size;
            path[n] = ((y * d + z) * w + x) as u32;
            n += 1;
            true
        });
        match hit {
            End::Block(s) if s.id == MISSING => self.unknown += 1,
            End::Block(s) if s.cell == behind.cell && n != 0 => {
                path[..n].sort_unstable();
                self.paths.push((path, choices));
            }
            _ => (),
        }
    }

    pub fn finish(mut self, projected: usize, unknown: usize) -> Self {
        self.unknown += unknown;
        self.projected = projected;
        self.paths.sort_unstable();
        self
    }

    fn bundles(&self, variant: u8) -> impl Iterator<Item = (&Chain, u32)> {
        self.paths.chunk_by(|x, y| x.0 == y.0).filter_map(move |p| {
            let n = if variant == 0 {
                p.len()
            } else {
                p.iter().filter(|(_, mask)| mask & variant != 0).count()
            };
            (n > 0).then_some((&p[0].0, n as u32))
        })
    }
    // Equal weight per view. A large close-up must not dominate a small
    // but important signal on a long approach. Use fixed point for ties.
    fn score(&self, n: u32) -> u64 {
        u64::from(n) * ((1 << 54) / self.projected.max(1) as u64)
    }
}

fn ids(path: &Chain) -> impl Iterator<Item = u32> + '_ {
    path.iter().copied().take_while(|&v| v != END)
}

// Keep complete high-value bundles, never just the most common first
// layer. Fit all rays if the union is small. If the shortlist overflows,
// the report counts exactly how many viable rays were omitted.
fn shortlist(frames: &[Rays], variant: u8) -> Vec<u32> {
    let mut top = BinaryHeap::new();
    for frame in frames {
        for (path, n) in frame.bundles(variant) {
            top.push((Reverse(frame.score(n)), path));
            if top.len() > 2 * CANDIDATES {
                top.pop();
            }
        }
    }
    let mut cells = Vec::with_capacity(CANDIDATES);
    let paths = top.into_sorted_vec().into_iter().map(|(_, p)| p).chain(
        frames
            .iter()
            .flat_map(|frame| frame.bundles(variant).map(|(p, _)| p)),
    );
    for path in paths {
        let before = cells.len();
        for v in ids(path) {
            if !cells.contains(&v) {
                if cells.len() == CANDIDATES {
                    cells.truncate(before);
                    break;
                }
                cells.push(v);
            }
        }
        if cells.len() == CANDIDATES {
            break;
        }
    }
    cells.sort_unstable();
    cells
}

// For each candidate subset S, accumulate the counts of rays whose whole
// blocking chain T is a subset of S. Fast subset zeta transform, O(n 2^n)
// in total after collecting the bundles. See Björklund et al., https://arxiv.org/abs/cs/0611101 §2.
// Score each whole chain once. A single scalar per subset keeps memory
// independent of the number of views. For at most 192 views and 2^19
// total samples 54-bit fixed point fits in u64, with total error < 2^-35.
// Recount the winning set exactly for the per-view pixel proof.
fn solve(frames: &[Rays], keys: &[u32], max: u32, variant: u8) -> (usize, Vec<u32>, u32) {
    let mask_of = |path: &Chain| {
        ids(path).try_fold(0usize, |mask, id| {
            keys.binary_search(&id).map(|k| mask | (1 << k))
        })
    };
    let mut scores = vec![0u64; 1 << keys.len()];
    let mut omitted = 0;
    for frame in frames {
        for (path, n) in frame.bundles(variant) {
            if let Ok(mask) = mask_of(path) {
                scores[mask] += frame.score(n);
            } else {
                omitted += n;
            }
        }
    }
    for i in 0..keys.len() {
        for part in scores.chunks_exact_mut(2 << i) {
            let (without, with) = part.split_at_mut(1 << i);
            for (dst, src) in with.iter_mut().zip(without) {
                *dst += *src;
            }
        }
    }
    let choice = (0..scores.len())
        .filter(|s| s.count_ones() <= max)
        .max_by_key(|&s| (scores[s], Reverse(s.count_ones()), Reverse(s)))
        .unwrap_or(0);
    let gain = frames
        .iter()
        .map(|frame| {
            frame
                .bundles(variant)
                .filter_map(|(path, n)| {
                    mask_of(path)
                        .is_ok_and(|mask| mask & !choice == 0)
                        .then_some(n)
                })
                .sum()
        })
        .collect();
    (choice, gain, omitted)
}

fn suggestion(scene: &Scene<'_>, frames: &[Rays], max: u32, variant: u8) -> Value {
    let keys = shortlist(frames, variant);
    let (choice, gain, omitted) = solve(frames, &keys, max, variant);
    let cells: Vec<_> = keys
        .iter()
        .enumerate()
        .filter(|(k, _)| choice & (1 << k) != 0)
        .map(|(_, i)| {
            let i = *i as usize;
            json!([scene.grid.pos(i), scene.db.label(scene.grid.ids[i])])
        })
        .collect();
    json!({"cells":cells,"gain":gain,"candidates":keys.len(),"omittedPixels":omitted})
}

pub(super) fn report(scene: &Scene<'_>, frames: &[Rays], query: &Query) -> Value {
    let max = query.max as u32;
    let mut result = suggestion(scene, frames, max, 0);
    let sum = |get: fn(&Rays) -> usize| frames.iter().map(get).sum::<usize>();
    result["assumption"] = "fixedOpaqueGeometry".into();
    result["unknown"] = sum(|f| f.unknown).into();
    result["excluded"] = sum(|f| f.excluded).into();
    result["deeper"] = sum(|f| f.deeper).into();
    if !query.variants.is_empty() {
        let mut alternatives = Vec::new();
        for (i, &id) in query.variants.iter().enumerate() {
            let mut item = suggestion(scene, frames, max, 1 << i);
            item["block"] = json!(scene.db.label(id));
            if item["cells"] == result["cells"]
                && let Some(map) = item.as_object_mut()
            {
                map.remove("cells");
                item["sameCells"] = true.into();
            }
            alternatives.push(item);
        }
        result["variants"] = Value::Array(alternatives);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(paths: &[&[u32]], area: usize) -> Rays {
        let mut r = Rays::default();
        for path in paths {
            let mut cells = [END; DEPTH];
            cells[..path.len()].copy_from_slice(path);
            r.paths.push((cells, 0));
        }
        r.finish(area, 0)
    }
    #[test]
    fn prefer_joint_visibility_and_smaller_equivalent_changes() {
        let a = frame(&[&[1, 2], &[1, 2], &[1, 2], &[3]], 4);
        let b = frame(&[&[2], &[3], &[3], &[3], &[3]], 120);
        let frames = [a, b];
        let keys = shortlist(&frames, 0);
        assert_eq!(keys, [1, 2, 3]);
        assert_eq!(solve(&frames, &keys, 1, 0), (4, vec![1, 4], 0));
        assert_eq!(solve(&frames, &keys, 2, 0), (3, vec![3, 1], 0));
        assert_eq!(solve(&frames, &keys, 6, 0), (7, vec![4, 5], 0));
        assert_eq!(solve(&frames, &keys[1..], 2, 0), (3, vec![1, 5], 3));
    }

    #[test]
    fn report_missing_chains_when_shortlist_is_full() {
        let mut r = Rays::default();
        for v in 0..20 {
            let mut p = [END; DEPTH];
            p[0] = v;
            r.paths.push((p, 0));
        }
        let frames = [r.finish(20, 0)];
        let cells = shortlist(&frames, 0);
        assert_eq!(cells.len(), CANDIDATES);
        assert_eq!(solve(&frames, &cells, 8, 0), (255, vec![8], 4));
    }

    #[test]
    fn long_walk_weights_small_distant_signals_equally() {
        let frames: Vec<_> = (0..192)
            .map(|i| {
                if i < 100 {
                    frame(&[&[7]], 1)
                } else {
                    frame(&[&[8][..]; 24], 24)
                }
            })
            .collect();
        let (choice, per_view, omitted) = solve(&frames, &[7, 8], 1, 0);
        assert_eq!((choice, omitted), (1, 0));
        assert_eq!(&per_view[..100], &[1; 100]);
        assert_eq!(&per_view[100..], &[0; 92]);
        // At the sample budget, even one camera may span half a million pixels.
        let r = Rays::default().finish(PIXELS, 0);
        assert_eq!(r.score(PIXELS as u32), 1 << 54);
    }

    #[test]
    fn bounded_mixed_rays_agree_with_exhaustive_removal() {
        let mut state = 31u32;
        for i in 0..48 {
            let mut r = Rays::default();
            for _ in 0..30 {
                let mut path = [END; DEPTH];
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                for (j, id) in (0..8).filter(|k| state & (1 << k) != 0).enumerate() {
                    path[j] = id;
                }
                if path[0] != END {
                    r.paths.push((path, 0));
                }
            }
            let frames = [r.finish(60, 0)];
            let keys = shortlist(&frames, 0);
            let budget = 1 + i % 8;
            let (pick, gain, missing) = solve(&frames, &keys, budget, 0);
            assert_eq!(missing, 0);
            let score = |s: usize| {
                let count = frames[0]
                    .paths
                    .iter()
                    .filter(|p| {
                        ids(&p.0)
                            .all(|v| s & (1 << keys.iter().position(|k| *k == v).unwrap()) != 0)
                    })
                    .count();
                (count, Reverse(s.count_ones()), Reverse(s))
            };
            let best = (0usize..1 << keys.len())
                .filter(|s| s.count_ones() <= budget)
                .map(score)
                .max()
                .unwrap();
            assert_eq!(score(pick), best);
            assert_eq!(gain[0] as usize, best.0);
        }
    }
}

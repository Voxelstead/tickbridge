//! Static block light for a single frozen volume. Sky light, world time,
//! biome, packs, future block updates and renderer gamma are independent.
//! A descending bounded flood settles a cell before expanding it. A lamp
//! can seed its own opaque voxel, attenuation belongs to the destination.
use crate::{
    region::Capture,
    registry::{Registry, sealed},
    world::{Grid, Pos, State, UNKNOWN},
};
use serde_json::{Value, json};

const D: [Pos; 6] = [
    [-1, 0, 0],
    [1, 0, 0],
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
];

fn closed(db: &Registry, from: State, to: State, d: Pos, upper: bool) -> bool {
    let front = db.light_shape(to);
    let rear = if from == UNKNOWN {
        Some(&[][..])
    } else {
        db.light_shape(from)
    };
    if !upper && (front.is_none() || rear.is_none()) {
        return true;
    }
    sealed(front.unwrap_or_default(), rear.unwrap_or_default(), d)
}

pub(crate) struct Field(Vec<u8>);
impl Field {
    pub fn get(&self, grid: &Grid, at: Pos) -> Option<u8> {
        let i = grid.index(at)?;
        (grid.ids[i] != UNKNOWN).then_some(self.0[i])
    }

    pub fn compute(grid: &Grid, db: &Registry, upper: bool) -> Self {
        let mut levels = vec![0; grid.ids.len()];
        let mut queue: [Vec<u32>; 16] = std::array::from_fn(|_| Vec::new());
        let [w, _, d] = grid.size;
        let y = w * d;
        let neighbours = |i: usize| {
            let x = i % w;
            let z = (i / w) % d;
            [
                (x > 0).then(|| i - 1),
                (x + 1 < w).then_some(i + 1),
                (i >= y).then(|| i - y),
                (i + y < grid.ids.len()).then_some(i + y),
                (z > 0).then(|| i - w),
                (z + 1 < d).then_some(i + w),
            ]
        };
        for (i, &id) in grid.ids.iter().enumerate() {
            let Some(b) = db.block(id) else { continue };
            let props = b.features(id);
            let mut value = props.emission();
            // The high estimate admits a strength-15 source just beyond
            // each unknown face. Neither run fills in a missing cell.
            if upper && value < 14 {
                let potential = 15 - props.loss().unwrap_or(1).max(1);
                if potential > value
                    && neighbours(i).into_iter().zip(D).any(|(j, d)| {
                        j.is_none_or(|k| grid.ids[k] == UNKNOWN)
                            && !closed(db, UNKNOWN, id, d.map(|n| -n), upper)
                    })
                {
                    value = potential;
                }
            }
            levels[i] = value;
            if value > 1 {
                queue[value as usize].push(i as u32)
            }
        }
        for level in (2u8..=15).rev() {
            while let Some(i) = queue[level as usize].pop() {
                let i = i as usize;
                if levels[i] != level {
                    continue;
                }
                let from = grid.ids[i];
                for (j, d) in neighbours(i).into_iter().zip(D) {
                    let Some(j) = j else { continue };
                    if levels[j] >= level - 1 {
                        continue;
                    }
                    let id = grid.ids[j];
                    let Some(b) = db.block(id) else { continue };
                    let loss = b.features(id).loss().unwrap_or(if upper { 1 } else { 15 });
                    let next = level.saturating_sub(loss.max(1));
                    if next > levels[j] && !closed(db, from, id, d, upper) {
                        levels[j] = next;
                        if next > 1 {
                            queue[next as usize].push(j as u32)
                        }
                    }
                }
            }
        }
        Self(levels)
    }
}

// Even a level 15 source contributes zero after 15 steps. A one-point
// query needs at most 29³ cells, independent of the scene size. The
// artificial boundary is far enough away for both uncertainty bounds.
fn neighbourhood(grid: &Grid, points: &[Pos]) -> Option<Grid> {
    if grid.ids.len() <= 4096 {
        return None;
    }
    let mut valid = points.iter().filter(|&&at| grid.index(at).is_some());
    let mut lo = *valid.next()?;
    let mut hi = lo;
    for at in valid {
        for k in 0..3 {
            lo[k] = lo[k].min(at[k]);
            hi[k] = hi[k].max(at[k]);
        }
    }
    let origin = std::array::from_fn(|k| (lo[k] - 14).max(grid.origin[k]));
    let size = std::array::from_fn(|k| {
        ((hi[k] + 15).min(grid.origin[k] + grid.size[k] as i32) - origin[k]) as usize
    });
    (size.iter().product::<usize>() <= grid.ids.len() / 2).then(|| grid.crop(origin, size))
}

pub fn report(c: &Capture, db: &Registry, points: &[Pos], lighting: bool) -> Value {
    let grid = &c.grid;
    let mut out = c.meta();
    out["states"] = json!(
        points
            .iter()
            .map(|&at| grid.index(at).and_then(|i| db.label(grid.ids[i])))
            .collect::<Vec<_>>()
    );
    if lighting {
        let crop = neighbourhood(grid, points);
        let grid = crop.as_ref().unwrap_or(grid);
        let sample = |upper| {
            let field = Field::compute(grid, db, upper);
            points
                .iter()
                .map(|&at| field.get(grid, at))
                .collect::<Vec<_>>()
        };
        let low = sample(false);
        let high = sample(true);
        out["lightBasis"] = "predictedStaticBlockLight".into();
        out["blockLight"] = json!(low);
        if low != high {
            out["possibleMax"] = json!(high);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::state;

    // Contrast the bucket queue with 15 full, synchronous relaxations.
    // The sample set has half-block aligned occlusion planes, so four
    // independent point samples cover the entire shared face.
    fn covered(db: &Registry, id: State, d: Pos, u: u8, v: u8) -> bool {
        if id == UNKNOWN {
            return false;
        }
        let a = d.iter().position(|&n| n != 0).unwrap();
        let mut p = [0u8; 3];
        p[a] = if d[a] == 1 { 31 } else { 0 };
        p[(a + 1) % 3] = u;
        p[(a + 2) % 3] = v;
        db.light_shape(id)
            .unwrap()
            .iter()
            .any(|b| (0..3).all(|k| b[k] <= p[k] && b[3 + k] > p[k]))
    }

    fn reference(grid: &Grid, db: &Registry, upper: bool) -> Vec<u8> {
        let mut last = vec![0; grid.ids.len()];
        for _ in 0..15 {
            let mut next = Vec::new();
            for (i, &id) in grid.ids.iter().enumerate() {
                if id == UNKNOWN {
                    next.push(0);
                    continue;
                }
                let f = db.block(id).unwrap().features(id);
                let mut value = f.emission();
                let at = grid.pos(i);
                for d in D {
                    let n = grid
                        .index(std::array::from_fn(|k| at[k] + d[k]))
                        .filter(|&j| grid.ids[j] != UNKNOWN);
                    let strength = n.map_or(if upper { 15u8 } else { 0 }, |j| last[j]);
                    let reaches = strength.saturating_sub(f.loss().unwrap().max(1));
                    if reaches <= value {
                        continue;
                    }
                    let other = n.map_or(UNKNOWN, |j| grid.ids[j]);
                    if [8, 24].iter().any(|&u| {
                        [8, 24].iter().any(|&v| {
                            !covered(db, id, d, u, v) && !covered(db, other, d.map(|k| -k), u, v)
                        })
                    }) {
                        value = reaches;
                    }
                }
                next.push(value);
            }
            if next == last {
                break;
            }
            last = next;
        }
        last
    }

    #[test]
    fn bucket_flood_matches_relaxation_including_holes_and_bent_paths() {
        for v in ["1.20.5", "26.3", "26.4.1"] {
            let db = Registry::load(v).unwrap();
            let palette = [
                "air",
                "air",
                "air",
                "air",
                "stone",
                "glass",
                "tinted_glass",
                "sea_lantern",
                "soul_lantern",
                "stone_slab[type=top]",
                "stone_slab[type=bottom]",
                "oak_stairs[facing=north]",
                "oak_stairs[half=top,facing=west]",
            ]
            .map(|s| state(&db, s).unwrap());
            let mut seed = 4351u32;
            for size in [[1, 1, 29], [2, 11, 3], [7, 4, 9], [9, 9, 9]] {
                let ids = (0..size.iter().product())
                    .map(|_| {
                        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                        palette
                            .get((seed as usize >> 16) % (palette.len() + 1))
                            .copied()
                            .unwrap_or(UNKNOWN)
                    })
                    .collect();
                let grid = Grid {
                    origin: [-71, 206, 4096],
                    size,
                    ids,
                };
                for upper in [false, true] {
                    assert_eq!(
                        Field::compute(&grid, &db, upper).0,
                        reference(&grid, &db, upper)
                    );
                }
            }
        }
    }

    #[test]
    fn distant_cut_does_not_change_minimum_or_maximum() {
        let db = Registry::load("26.3").unwrap();
        let mut grid = Grid {
            origin: [-22, -22, -22],
            size: [45; 3],
            ids: vec![0; 45 * 45 * 45],
        };
        for (x, id) in [(-14, state(&db, "sea_lantern").unwrap()), (14, UNKNOWN)] {
            let i = grid.index([x, 0, 0]).unwrap();
            grid.ids[i] = id;
        }
        let points = [[0, 0, 0], [1, 0, 0], [44, 0, 0]];
        let sub = neighbourhood(&grid, &points).unwrap();
        assert_eq!(sub.size, [30, 29, 29]);
        for upper in [false, true] {
            let sample = |g: &Grid| {
                let field = Field::compute(g, &db, upper);
                points.map(|at| field.get(g, at))
            };
            assert_eq!(sample(&grid), sample(&sub));
            assert_eq!(
                sample(&sub),
                [Some(1), Some(if upper { 2 } else { 0 }), None]
            );
        }
    }
}

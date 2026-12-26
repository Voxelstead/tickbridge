//! Sparse 3D adaptation of marking and filtering for k mismatches.
//! In any 2k+1 probes a valid match has >= k+1 agreements. Probe the
//! least frequent states, then verify every authored state exactly.
//! https://arxiv.org/abs/1602.00621 sections 2.1.2-3.
use super::{Capture, Grid, Outcome, Part, Pose, Registry, Search, State, UNKNOWN};
use serde_json::{Value, json};

const WORK: usize = 64 * 1024 * 1024;
const MATCHES: usize = 65536;

struct Shape {
    size: [usize; 3],
    pose: Pose,
    cells: Vec<(usize, State)>,
    // None selects direct verification at every valid origin.
    marking: Option<usize>,
}

impl Shape {
    fn span(&self, grid: &Grid) -> [usize; 3] {
        std::array::from_fn(|i| grid.size[i] - self.size[i] + 1)
    }
}

impl Part {
    fn shapes(&self, db: &Registry, dst: &Grid, mirror: bool) -> Outcome<(Vec<Shape>, Vec<Value>)> {
        let grid = &self.grid;
        let [w, _, d] = dst.size;
        let mut shapes: Vec<Shape> = Vec::new();
        let mut skipped = Vec::new();
        for flip in [false, true].into_iter().take(1 + usize::from(mirror)) {
            'turn: for turn in 0..4 {
                let mut pose = Pose {
                    mirror: flip,
                    rotate: 90 * turn,
                    ..Default::default()
                };
                let (lo, size) = pose.bounds(grid.size)?;
                if (0..3).any(|k| size[k] > dst.size[k]) {
                    continue;
                }
                pose.at = lo.map(|x| -x);
                let mut cells = Vec::with_capacity(self.plan.targets.len());
                for (i, v) in self.cells() {
                    let [x, y, z] = pose.transform(grid.local(i)).map(|k| k as usize);
                    let Some(id) = db.orient(v, turn, flip) else {
                        skipped.push(json!({"rotate":pose.rotate,"mirror":flip}));
                        continue 'turn;
                    };
                    cells.push(((y * d + z) * w + x, id));
                }
                // Compare coordinates AND oriented states, including air.
                cells.sort_unstable();
                if !shapes.iter().any(|s| s.size == size && s.cells == cells) {
                    shapes.push(Shape {
                        size,
                        pose,
                        cells,
                        marking: None,
                    });
                }
            }
        }
        Ok((shapes, skipped))
    }
}

// Dense state IDs let us count in one pass. Index only the probe states
// selected across orientations, including at most one state per exact
// orientation. Slot zero is the empty list for an absent state.
struct Index {
    slot: Vec<usize>,
    lists: Vec<Vec<u32>>,
}

impl Index {
    fn build(
        grid: &Grid,
        shapes: &mut [Shape],
        errors: usize,
        states: usize,
        air: impl Iterator<Item = State>,
    ) -> Self {
        let mut count = vec![0u32; states];
        for &v in &grid.ids {
            if v != UNKNOWN {
                count[usize::from(v)] += 1;
            }
        }
        // All three air variants still participate in final verification.
        for id in air {
            count[usize::from(id)] = u32::MAX;
        }
        let mut slot = vec![0; states];
        let mut lists = vec![Vec::new()];
        for shape in shapes {
            shape
                .cells
                .sort_unstable_by_key(|&(i, id)| (count[usize::from(id)], i));
            let probes = &shape.cells[..2 * errors + 1];
            // Include repeated probe states. This estimate can exceed 2^32.
            let cost: u64 = probes
                .iter()
                .map(|&(_, v)| u64::from(count[usize::from(v)]))
                .sum();
            let origins = shape.span(grid).into_iter().product::<usize>();
            let direct = (origins as u64) * (errors + 1) as u64;
            shape.marking = None;
            if cost >= direct || cost > WORK as u64 {
                continue;
            }
            shape.marking = Some(cost as usize);
            for &(_, v) in probes {
                let k = usize::from(v);
                if slot[k] == 0 && count[k] != 0 {
                    slot[k] = lists.len();
                    lists.push(Vec::with_capacity(count[k] as usize));
                }
            }
        }
        if lists.len() > 1 {
            for (i, &id) in grid.ids.iter().enumerate() {
                if id != UNKNOWN {
                    let k = slot[usize::from(id)];
                    if k != 0 {
                        lists[k].push(i as u32);
                    }
                }
            }
        }
        Self { slot, lists }
    }
    fn positions(&self, id: State) -> &[u32] {
        &self.lists[self.slot[usize::from(id)]]
    }
}

struct Scan<'a> {
    grid: &'a Grid,
    errors: usize,
    remaining: usize,
    // Lexicographic order: best match, Y/Z/X, canonical orientation.
    found: Vec<(usize, usize, usize)>,
}

impl Scan<'_> {
    fn verify(&mut self, shape: &Shape, turn: usize, base: usize) -> Outcome<()> {
        let mut diff = 0;
        for &(delta, id) in &shape.cells {
            self.remaining = self.remaining.checked_sub(1).ok_or("PATTERN_TOO_BROAD")?;
            let actual = self.grid.ids[base + delta];
            if actual == UNKNOWN {
                return Ok(());
            }
            if actual != id {
                diff += 1;
                if diff > self.errors {
                    return Ok(());
                }
            }
        }
        if self.found.len() >= MATCHES {
            return Err("PATTERN_TOO_BROAD".into());
        }
        self.found.push((diff, base, turn));
        Ok(())
    }

    fn search(&mut self, shape: &Shape, turn: usize, index: &Index) -> Outcome<()> {
        let span = shape.span(self.grid);
        let Some(cost) = shape.marking else {
            let [w, _, d] = self.grid.size;
            for y in 0..span[1] {
                for z in 0..span[2] {
                    let start = (y * d + z) * w;
                    for i in start..start + span[0] {
                        self.verify(shape, turn, i)?
                    }
                }
            }
            return Ok(());
        };
        if cost == 0 {
            return Ok(());
        }
        self.remaining = self
            .remaining
            .checked_sub(cost)
            .ok_or("PATTERN_TOO_BROAD")?;
        // Exact matches need one probe and no grid-sized vote buffer.
        let mut votes = (self.errors != 0).then(|| vec![0u16; self.grid.ids.len()]);
        for &(delta, id) in &shape.cells[..2 * self.errors + 1] {
            for &j in index.positions(id) {
                let Some(i) = (j as usize).checked_sub(delta) else {
                    continue;
                };
                if let Some(v) = &mut votes {
                    v[i] += 1;
                    if v[i] as usize != self.errors + 1 {
                        continue;
                    }
                }
                // A flat index may wrap across X/Z seams. A full
                // frame must fit before using its linear offsets.
                let p = self.grid.local(i);
                if (0..3).all(|k| (p[k] as usize) < span[k]) {
                    self.verify(shape, turn, i)?;
                }
            }
        }
        Ok(())
    }
}

impl Search {
    pub(crate) fn report(self, c: &Capture, db: &Registry, offset: usize, limit: usize) -> Outcome {
        if c.scene.as_ref().is_some_and(|s| s.assumed != 0) {
            return Err("ASSUMED_LAYER".into());
        }
        let grid = &c.grid;
        let errors = self.errors;
        self.part.check(db, errors)?;
        let (mut shapes, skipped) = self.part.shapes(db, grid, self.mirror)?;
        let air = db.blocks.iter().filter(|b| b.air()).map(|b| b.start);
        let index = Index::build(grid, &mut shapes, errors, db.states, air);
        let mut scan = Scan {
            grid,
            errors,
            remaining: WORK,
            found: Vec::new(),
        };
        for (turn, shape) in shapes.iter().enumerate() {
            scan.search(shape, turn, &index)?;
        }
        scan.found.sort_unstable();
        let mut poses = Vec::new();
        let mut differences = Vec::new();
        for &(diff, index, turn) in scan.found.iter().skip(offset).take(limit) {
            let pose = shapes[turn].pose;
            let at = grid.pos(index);
            let zero: crate::world::Pos = std::array::from_fn(|i| at[i] + pose.at[i]);
            let mut item = json!({"at":zero});
            if pose.rotate != 0 {
                item["rotate"] = pose.rotate.into()
            }
            if pose.mirror {
                item["mirror"] = true.into()
            }
            poses.push(item);
            differences.push(diff);
        }
        let mut out = c.meta();
        out["orientations"] = shapes.len().into();
        if !skipped.is_empty() {
            out["skipped"] = skipped.into();
        }
        out["targets"] = self.part.plan.targets.len().into();
        out["total"] = scan.found.len().into();
        if offset + poses.len() < scan.found.len() {
            out["next"] = (offset + poses.len()).into()
        }
        out["poses"] = poses.into();
        if errors != 0 {
            out["different"] = differences.into()
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn marking_has_no_wraparound_or_unknown_matches() {
        // Include sparse, dense, edge-aligned and incomplete volumes. The
        // reference walks coordinates, never translated linear row offsets.
        let mut seed = 15u32;
        let mut sample = |n: u32| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 8) % n
        };
        let mut hits = 0;
        for trial in 0..300 {
            let [w, h, d] = [9, 6, 7];
            let mut ids = Vec::new();
            for _ in 0..w * h * d {
                ids.push(match sample(12) {
                    0 => UNKNOWN,
                    1..=4 if trial % 3 != 0 => 0,
                    _ if trial % 3 == 0 => 1,
                    _ => 1 + sample(5) as State,
                });
            }
            let grid = Grid {
                origin: [0; 3],
                size: [w, h, d],
                ids,
            };
            let mut part = vec![];
            for y in 0..2 {
                for z in 0..3 {
                    for x in 0..3 {
                        if sample(3) != 0 {
                            part.push((
                                [x, y, z],
                                if trial % 3 == 0 {
                                    1
                                } else {
                                    1 + sample(5) as State
                                },
                            ));
                        }
                    }
                }
            }
            if part.len() < 5 {
                continue;
            }
            if trial % 3 != 0 {
                part.push(([3, 1, 1], 0))
            }
            let mut shape = Shape {
                marking: None,
                size: [4, 2, 3],
                pose: Pose::default(),
                cells: part
                    .iter()
                    .map(|&([x, y, z], v)| ((y * d + z) * w + x, v))
                    .collect(),
            };
            for errors in [0, 1, 2] {
                let mut scan = Scan {
                    grid: &grid,
                    errors,
                    remaining: WORK,
                    found: Vec::new(),
                };
                let index = Index::build(
                    &grid,
                    std::slice::from_mut(&mut shape),
                    errors,
                    6,
                    std::iter::once(0),
                );
                if errors == 0 {
                    assert!(index.lists.len() <= 2);
                }
                scan.search(&shape, 0, &index).unwrap();
                scan.found.sort_unstable();
                let mut want = Vec::new();
                for y in 0..h - 1 {
                    for z in 0..d - 2 {
                        for x in 0..w - 3 {
                            let mut n = 0;
                            for &([dx, dy, dz], id) in &part {
                                let pos = [x + dx, y + dy, z + dz].map(|v| v as i32);
                                let v = grid.ids[grid.index(pos).unwrap()];
                                n += if v == UNKNOWN {
                                    errors + 1
                                } else {
                                    usize::from(v != id)
                                };
                            }
                            if n <= errors {
                                want.push((n, (y * d + z) * w + x, 0))
                            }
                        }
                    }
                }
                want.sort_unstable();
                hits += want.len();
                assert_eq!(scan.found, want, "trial {trial}");
            }
        }
        assert!(hits > 5000);
    }
}

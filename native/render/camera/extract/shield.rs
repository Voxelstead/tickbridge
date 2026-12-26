//! Conservative protection of continuous opaque views. Testing the pixels
//! of the preview alone misses thin silhouettes at larger resolutions.
//! Prove the whole voxel hidden, even if a replacement fills its box.
use super::super::{Point, Pos, Projection, Scene};

const MARGIN: f64 = 1e-8;

#[derive(Clone, Copy)]
pub(super) struct Shield {
    eye: Point,
    half: Point,
    planes: [Point; 4],
}

impl Shield {
    pub fn new(p: &Projection) -> Self {
        // All multi-shot frames are perspective. Cover the full 16:9
        // aperture independent of the integer height of this thumbnail.
        let u = p.width as f64 * p.scale * 0.5;
        let v = u * 9. / 16.;
        let plane = |axis: Point, span: f64, sign: f64| {
            std::array::from_fn(|i| p.forward[i] * span + sign * axis[i])
        };
        Self {
            eye: p.center.eye,
            half: [0.; 3],
            planes: [
                plane(p.right, u, 1.),
                plane(p.right, u, -1.),
                plane(p.down, v, 1.),
                plane(p.down, v, -1.),
            ],
        }
    }

    // The full box of possible eyes is protected in all directions.
    pub fn area([lo, hi]: [Point; 2], origin: Pos) -> Self {
        Self {
            eye: std::array::from_fn(|i| (lo[i] + hi[i]) * 0.5 - f64::from(origin[i])),
            half: std::array::from_fn(|i| (hi[i] - lo[i]) * 0.5),
            planes: [[0.; 3]; 4],
        }
    }

    pub fn hidden(&self, scene: &Scene<'_>, cell: Pos, budget: &mut usize) -> bool {
        self.prove(scene, cell, budget, 7)
    }

    fn prove(&self, scene: &Scene<'_>, cell: Pos, budget: &mut usize, splits: u8) -> bool {
        let center = cell.map(|v| f64::from(v) + 0.5);
        // If a wall only covers part of the footprint at any one depth,
        // try to find separate occluders for the eight children.
        if self.covered(scene, cell, center, 0.5, budget)
            || (0..8).all(|n| {
                let part = std::array::from_fn(|i| {
                    center[i] + if n & (1 << i) == 0 { -0.25 } else { 0.25 }
                });
                self.covered(scene, cell, part, 0.25, budget)
            })
        {
            return true;
        }
        // Split the space of eyes only on an inconclusive test. A proof
        // requires both halves, including their common boundary.
        if splits == 0 || *budget == 0 {
            return false;
        }
        let axis = (1..3).fold(0, |a, b| if self.half[b] > self.half[a] { b } else { a });
        if self.half[axis] < 0.125 {
            return false;
        }
        [-0.5, 0.5].into_iter().all(|side| {
            let mut child = *self;
            child.half[axis] *= 0.5;
            child.eye[axis] += side * self.half[axis];
            child.prove(scene, cell, budget, splits - 1)
        })
    }

    fn covered(
        &self,
        scene: &Scene<'_>,
        cell: Pos,
        center: Point,
        r: f64,
        budget: &mut usize,
    ) -> bool {
        let d: Point = std::array::from_fn(|i| center[i] - self.eye[i]);
        if self
            .planes
            .iter()
            .any(|n| (0..3).map(|i| d[i] * n[i] + r * n[i].abs()).sum::<f64>() < -MARGIN)
        {
            return true;
        }
        let distance = d[0].abs().max(d[1].abs()).max(d[2].abs());
        for step in 1..distance.ceil() as usize {
            if *budget == 0 {
                return false;
            }
            *budget -= 1;
            // All segments from the eye to the target box pass through
            // this smaller box at the SAME fraction t. One solid cover is
            // sufficient. A missed depth can only cause a false rejection.
            let t = 1. - step as f64 / distance;
            let at: Point = std::array::from_fn(|i| self.eye[i] + t * d[i]);
            if (0..3).any(|i| at[i] < 0. || at[i] >= scene.grid.size[i] as f64) {
                break;
            }
            // The interval at t is the sum of the scaled endpoint
            // intervals. Large sections can only get wider toward the
            // eye box. Prefer subdivision to scanning many unrelated cells.
            let pad = self.half.map(|h| t * r + (1. - t) * h + 1e-6);
            if pad.into_iter().any(|w| w > 1.5) {
                break;
            }
            let lo: Pos = std::array::from_fn(|k| (at[k] - pad[k]).floor() as i32);
            let hi: Pos = std::array::from_fn(|k| (at[k] + pad[k]).floor() as i32);
            if (0..3).any(|i| lo[i] < 0 || hi[i] as usize >= scene.grid.size[i]) {
                continue;
            }
            let full = |q: Pos| {
                if q == cell {
                    return false;
                }
                let [x, y, z] = q.map(|n| n as usize);
                let id = scene.grid.at(x, y, z);
                // A full bounding box can be glass, foliage or a grate.
                // Require both a solid render state and a complete cube
                // in the actual preview. Unknown states prove nothing.
                id != 0
                    && scene.db.medium(id).and_then(|m| m.opaque()) == Some(true)
                    && scene.db.block(id).is_some_and(|b| {
                        !b.air()
                            && scene
                                .db
                                .geometry(b, id)
                                .is_none_or(|parts| parts.contains(&[0, 0, 0, 32, 32, 32]))
                    })
            };
            if (lo[1]..=hi[1])
                .all(|y| (lo[2]..=hi[2]).all(|z| (lo[0]..=hi[0]).all(|x| full([x, y, z]))))
            {
                return true;
            }
        }
        false
    }
}

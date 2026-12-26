//! First surface of a finite voxel volume, in grid-local coordinates.
//! Shared slab clipping is used both for thin boxes and for the grid.
//! Crossing an exact edge never visits either side voxel for zero time.
use crate::{
    registry::{Block, Registry},
    state::Point,
    world::{Grid, Pos, State, UNKNOWN},
};

#[cfg(test)]
mod tests;

pub const EPS: f64 = 1e-10;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Surface {
    pub cell: Pos,
    pub id: State,
    pub t: f64,
    pub axis: usize,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum End {
    Outside,
    Exit(f64),
    Block(Surface),
}

#[derive(Clone, Copy)]
pub struct Ray {
    pub eye: Point,
    pub dir: Point,
    inv: Point,
    sign: Pos,
}

impl Ray {
    #[inline]
    pub fn new(eye: Point, dir: Point) -> Self {
        let dir = dir.map(|d| if d.abs() < 1e-12 { 0. } else { d });
        Self {
            eye,
            dir,
            inv: dir.map(|d| if d == 0. { 0. } else { d.recip() }),
            sign: dir.map(|v| {
                if v == 0. {
                    0
                } else if v > 0. {
                    1
                } else {
                    -1
                }
            }),
        }
    }
    pub fn at(&self, t: f64) -> Point {
        std::array::from_fn(|i| self.eye[i] + t * self.dir[i])
    }
    pub fn distance(&self, t: f64) -> f64 {
        t * self.dir.iter().map(|x| x * x).sum::<f64>().sqrt()
    }
    pub fn normal(&self, s: Surface) -> Pos {
        let mut v = [0; 3];
        v[s.axis] = -self.sign[s.axis];
        v
    }

    /// Half-open faces on parallel axes. A corner touch has zero length.
    #[inline]
    pub fn span(&self, lo: Point, hi: Point) -> Option<(f64, f64, usize)> {
        let (mut enter, mut exit, mut face) = (f64::NEG_INFINITY, f64::INFINITY, 1);
        for i in 0..3 {
            if self.sign[i] == 0 {
                if self.eye[i] < lo[i] || self.eye[i] >= hi[i] {
                    return None;
                }
                continue;
            }
            // The reciprocal has a known sign. Select near and far planes
            // once, including for rays starting inside this box.
            let (near, far) = if self.sign[i] < 0 {
                (hi[i], lo[i])
            } else {
                (lo[i], hi[i])
            };
            let first = (near - self.eye[i]) * self.inv[i];
            let last = (far - self.eye[i]) * self.inv[i];
            if first > enter + EPS {
                face = i;
            }
            if first > enter {
                enter = first;
            }
            if last < exit {
                exit = last;
            }
            if exit <= EPS || enter + EPS >= exit {
                return None;
            }
        }
        exit.is_finite().then_some((enter.max(0.), exit, face))
    }

    pub fn parts(&self, cell: Pos, boxes: &[[u8; 6]]) -> Option<(f64, usize)> {
        let mut hit = None;
        let mut closest = f64::INFINITY;
        for v in boxes {
            let point =
                |k: usize| std::array::from_fn(|i| f64::from(cell[i]) + f64::from(v[i + k]) / 32.);
            if let Some((t, _, axis)) = self.span(point(0), point(3))
                && t < closest
            {
                closest = t;
                hit = Some((t, axis));
            }
        }
        hit
    }

    fn start(&self, t: f64) -> (Pos, Point) {
        let at = self.at(t);
        let mut cell = [0; 3];
        let mut crossing = [f64::INFINITY; 3];
        for i in 0..3 {
            // The interval is already clipped to the nonnegative grid.
            // Truncation therefore finds the containing cell, except
            // for roundoff just outside the boundary (handled as a tie).
            let plane = (at[i] + 0.5) as i32;
            // Bias only true ties in ray time. A fixed step into the ray can
            // skip a short but real interval at a grazing angle.
            cell[i] = if self.sign[i] != 0
                && ((f64::from(plane) - self.eye[i]) * self.inv[i] - t).abs() <= EPS
            {
                plane - i32::from(self.sign[i] < 0)
            } else {
                at[i] as i32
            };
            if self.sign[i] != 0 {
                let b = cell[i] + i32::from(self.sign[i] > 0);
                crossing[i] = (f64::from(b) - self.eye[i]) * self.inv[i];
            }
        }
        (cell, crossing)
    }
}

const SIDE: usize = 8;
pub struct Index {
    stride: [usize; 2],
    occupied: Vec<u8>,
    band: Option<[f64; 2]>,
}
impl Index {
    // One byte per 8^3 cells. Every non-zero ID including UNKNOWN prevents
    // skipping that brick. No payload duplication or per-ray allocation.
    pub fn new(grid: &Grid) -> Self {
        let [w, h, d] = grid.size;
        // Empty sky and foundations dominate low, flat builds. Trim those
        // layers even when the scene is too small to warrant a brick index.
        // Include UNKNOWN so clipping can never reveal hidden geometry.
        let occupied_layer = |layer: &[u16]| layer.iter().any(|&v| v != 0);
        let mut layers = grid.ids.chunks_exact(w * d);
        let band = layers.clone().position(occupied_layer).map(|bottom| {
            let top = layers.rposition(occupied_layer).unwrap() + 1;
            [bottom as f64, top as f64]
        });
        if grid.ids.len() < 65536 || band.is_none() {
            return Self {
                stride: [0; 2],
                occupied: vec![],
                band,
            };
        }
        let row = w.div_ceil(SIDE);
        let layer = row * d.div_ceil(SIDE);
        let mut occupied = vec![0; layer * h.div_ceil(SIDE)];
        for (i, line) in grid.ids.chunks_exact(w).enumerate() {
            let offset = (i / d / SIDE) * layer + ((i % d) / SIDE) * row;
            for (j, chunk) in line.chunks(SIDE).enumerate() {
                if occupied[offset + j] == 0 && chunk.iter().any(|&v| v != 0) {
                    occupied[offset + j] = 1;
                }
            }
        }
        Self {
            stride: [row, layer],
            occupied,
            band,
        }
    }
    pub fn vacant(&self) -> bool {
        self.band.is_none()
    }
    fn empty(&self, [x, y, z]: [usize; 3]) -> bool {
        self.occupied[y * self.stride[1] + z * self.stride[0] + x] == 0
    }

    // Traverse a whole run of empty bricks before re-entering the fine
    // grid. Advancing one brick adds a constant parametric stride. Never
    // consult a brick beyond the clipped ray segment.
    fn skip(&self, ray: &Ray, mut cell: [usize; 3], exit: f64) -> Option<(f64, usize)> {
        let mut cross = std::array::from_fn(|i| {
            if ray.sign[i] == 0 {
                return f64::INFINITY;
            }
            let edge = (cell[i] + usize::from(ray.sign[i] > 0)) * SIDE;
            (edge as f64 - ray.eye[i]) * ray.inv[i]
        });
        loop {
            let (next, side) = first(cross);
            if next + EPS >= exit {
                return None;
            }
            for k in 0..3 {
                if cross[k] <= next + EPS {
                    cell[k] = cell[k].checked_add_signed(ray.sign[k] as isize)?;
                    cross[k] += SIDE as f64 * ray.inv[k].abs();
                }
            }
            if !self.empty(cell) {
                return Some((next, side));
            }
        }
    }
}

fn first(v: Point) -> (f64, usize) {
    let t = v[0].min(v[1]).min(v[2]);
    let axis = if v[0] <= t + EPS {
        0
    } else if v[1] <= t + EPS {
        1
    } else {
        2
    };
    (t, axis)
}

#[inline]
pub fn trace(grid: &Grid, db: &Registry, index: Option<&Index>, ray: &Ray) -> End {
    trace_with(grid, db, index, ray, |_, _| false)
}

/// Continue past selected *known* schematic surfaces in the same voxel
/// walk. Unknown cells always stop the ray, including behind glass.
#[inline]
pub fn trace_with(
    grid: &Grid,
    db: &Registry,
    index: Option<&Index>,
    ray: &Ray,
    pass: impl FnMut(&Block, Surface) -> bool,
) -> End {
    let Some((t, exit, face)) = ray.span([0.; 3], grid.size.map(|v| v as f64)) else {
        return End::Outside;
    };
    if let Some(map) = index {
        let Some([low, high]) = map.band else {
            return End::Exit(exit);
        };
        if low != 0. || high != grid.size[1] as f64 {
            if ray.sign[1] == 0 {
                if ray.eye[1] < low || ray.eye[1] >= high {
                    return End::Exit(exit);
                }
            } else {
                let a = (low - ray.eye[1]) * ray.inv[1];
                let b = (high - ray.eye[1]) * ray.inv[1];
                let begin = t.max(a.min(b));
                let stop = exit.min(a.max(b));
                if begin + EPS >= stop {
                    return End::Exit(exit);
                }
                // Clipping at an internal Y plane can land directly on
                // a simultaneous X crossing. Preserve the fine walk's
                // X-before-Y-before-Z convention for normals and shading.
                let side = if begin > t + EPS {
                    let plane = (ray.eye[0] + begin * ray.dir[0]).round();
                    usize::from(
                        ray.sign[0] == 0 || ((plane - ray.eye[0]) * ray.inv[0] - begin).abs() > EPS,
                    )
                } else {
                    face
                };
                return match walk::<false>(grid, db, index, ray, (begin, stop, side), pass) {
                    End::Exit(_) => End::Exit(exit),
                    hit => hit,
                };
            }
        }
    }
    walk::<false>(grid, db, index, ray, (t, exit, face), pass)
}

pub fn select(grid: &Grid, db: &Registry, ray: &Ray) -> End {
    let Some(span) = ray.span([0.; 3], grid.size.map(|v| v as f64)) else {
        return End::Outside;
    };
    walk::<true>(grid, db, None, ray, span, |_, _| false)
}

/// Intersect just the target volume. Skipping everything in front of it
/// measures its projected silhouette at exactly the same sampling points.
pub fn within(
    grid: &Grid,
    db: &Registry,
    index: Option<&Index>,
    ray: &Ray,
    [lo, hi]: [Pos; 2],
    accepts: impl Fn(State) -> bool,
) -> End {
    let Some(span) = ray.span(lo.map(f64::from), hi.map(|n| f64::from(n + 1))) else {
        return End::Outside;
    };
    walk::<false>(grid, db, index, ray, span, |_, hit| !accepts(hit.id))
}

fn walk<const SELECT: bool>(
    grid: &Grid,
    db: &Registry,
    index: Option<&Index>,
    ray: &Ray,
    (mut t, exit, mut face): (f64, f64, usize),
    mut pass: impl FnMut(&Block, Surface) -> bool,
) -> End {
    let index = index.filter(|map| !map.occupied.is_empty());
    let (mut pos, mut cross) = ray.start(t);
    let stride = ray.inv.map(f64::abs);
    while (0..3).all(|k| (pos[k] as usize) < grid.size[k]) {
        let xyz = pos.map(|n| n as usize);
        if let Some(map) = index
            && map.empty(xyz.map(|v| v / SIDE))
        {
            let Some((next, side)) = map.skip(ray, xyz.map(|v| v / SIDE), exit) else {
                return End::Exit(exit);
            };
            if next > t + EPS {
                (pos, cross) = ray.start(next);
                // A simultaneous fine boundary has the same face order as
                // the single-cell path, even if it is not a brick boundary.
                face = (0..side)
                    .find(|&i| (cross[i] - stride[i] - next).abs() <= EPS)
                    .unwrap_or(side);
                t = next;
                continue;
            }
        }
        let [x, y, z] = xyz;
        let id = grid.at(x, y, z);
        if id != 0 {
            let whole = Surface {
                cell: pos,
                id,
                t,
                axis: face,
            };
            let Some(b) = db.block(id) else {
                return End::Block(Surface {
                    id: UNKNOWN,
                    ..whole
                });
            };
            if !b.air() {
                let parts = if SELECT {
                    let Some(parts) = db.outline(id) else {
                        return End::Block(Surface {
                            id: UNKNOWN,
                            ..whole
                        });
                    };
                    Some(parts)
                } else {
                    db.geometry(b, id)
                };
                let hit = match parts {
                    Some(parts) => {
                        ray.parts(pos, parts)
                            .map(|(t, axis)| Surface { t, axis, ..whole })
                    }
                    None => Some(whole),
                };
                if let Some(hit) = hit
                    && !pass(b, hit)
                {
                    return End::Block(hit);
                }
            }
        }
        (t, face) = first(cross);
        if t + EPS >= exit {
            return End::Exit(exit);
        }
        for i in 0..3 {
            if cross[i] <= t + EPS {
                pos[i] += ray.sign[i];
                cross[i] += stride[i];
            }
        }
    }
    End::Exit(exit)
}

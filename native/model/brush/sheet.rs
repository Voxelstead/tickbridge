//! Conservative voxelization of a tensor-product Bézier surface.
//!
//! A subpatch stays inside the convex hull of its control net. Split it
//! with de Casteljau until integer cell coverage is decided. This handles
//! folds, shared edges, point rows and thin, near-vertical details without
//! choosing a projection axis, stitching strips, or triangulating a mesh.
use super::{Outcome, Point, Pos, charge};

// For unresolved boundary contacts, any accepted voxel must come within
// 1/32 block in each coordinate of the continuous sheet. Use closed cells,
// so even true edge/corner contacts cannot leave a structural seam.
const EPS: f64 = 1. / 32.;
const ROUNDING: f64 = 1e-10;

#[derive(Clone, Copy)]
pub(super) struct Net {
    points: [[Point; 4]; 4],
    w: usize,
    h: usize,
}

impl Net {
    pub fn new(rows: &[Vec<Pos>], size: [usize; 3]) -> Outcome<Self> {
        let h = rows.len();
        let w = rows.first().map_or(0, Vec::len);
        if !(2..=4).contains(&h) || !(2..=4).contains(&w) || rows.iter().any(|row| row.len() != w) {
            return Err("INVALID_NET".into());
        }
        let mut points = [[[0.; 3]; 4]; 4];
        for (y, row) in rows.iter().enumerate() {
            for (x, p) in row.iter().enumerate() {
                if (0..3).any(|k| p[k] < 0 || p[k] as usize >= size[k]) {
                    return Err("OUTSIDE_MODEL".into());
                }
                points[y][x] = p.map(f64::from);
            }
        }
        Ok(Self { points, w, h })
    }

    fn bounds(&self) -> [Point; 2] {
        let mut lo = self.points[0][0];
        let mut hi = lo;
        for row in &self.points[..self.h] {
            for p in &row[..self.w] {
                for k in 0..3 {
                    lo[k] = lo[k].min(p[k]);
                    hi[k] = hi[k].max(p[k]);
                }
            }
        }
        [lo, hi]
    }

    pub fn extent(&self) -> [Pos; 2] {
        self.bounds().map(|p| p.map(|v| v as i32))
    }

    fn halves(&self, vertical: bool) -> [Self; 2] {
        let mut pair = [*self; 2];
        let (rows, n) = if vertical {
            (self.w, self.h)
        } else {
            (self.h, self.w)
        };
        for line in 0..rows {
            let at = |i| if vertical { (i, line) } else { (line, i) };
            let mut work = [[0.; 3]; 4];
            for (i, p) in work[..n].iter_mut().enumerate() {
                let (y, x) = at(i);
                *p = self.points[y][x];
            }
            for len in (1..n).rev() {
                for i in 0..len {
                    work[i] = std::array::from_fn(|k| (work[i][k] + work[i + 1][k]) * 0.5);
                }
                let (y, x) = at(n - len);
                pair[0].points[y][x] = work[0];
                let (y, x) = at(len - 1);
                pair[1].points[y][x] = work[len - 1];
            }
        }
        pair
    }

    // One long span can be filled directly if its extrema are attained
    // (within tolerance) at patch corners. The surface joins these points
    // continuously. On every other axis the patch is entirely within one
    // voxel, or close enough to the common boundary to touch both.
    fn covered(&self, lo: Point, hi: Point, wide: [bool; 3]) -> bool {
        if wide.iter().filter(|&&b| b).count() > 1 {
            return false;
        }
        let Some(k) = wide.iter().position(|&b| b) else {
            return true;
        };
        let corners = [
            self.points[0][0][k],
            self.points[0][self.w - 1][k],
            self.points[self.h - 1][0][k],
            self.points[self.h - 1][self.w - 1][k],
        ];
        corners.iter().any(|v| *v <= lo[k] + EPS) && corners.iter().any(|v| *v >= hi[k] - EPS)
    }

    // Bound parameter variation by the first differences of the net.
    // Halving a parameter halves its derivative bound. Ignore axes whose
    // span is already resolved, especially long straight edges.
    fn split_vertical(&self, wide: [bool; 3]) -> bool {
        let mut u = 0_f64;
        let mut v = 0_f64;
        for y in 0..self.h {
            for x in 0..self.w {
                for (k, &check) in wide.iter().enumerate() {
                    if !check {
                        continue;
                    }
                    let a = self.points[y][x][k];
                    if x > 0 {
                        u = u.max((a - self.points[y][x - 1][k]).abs())
                    }
                    if y > 0 {
                        v = v.max((a - self.points[y - 1][x][k]).abs())
                    }
                }
            }
        }
        v * (self.h - 1) as f64 > u * (self.w - 1) as f64
    }

    pub fn paint(&self, left: &mut usize, set: &mut impl FnMut(Pos)) -> Outcome<()> {
        *left = left.checked_sub(1).ok_or("MODEL_WORK_LIMIT")?;
        let [lo, hi] = self.bounds();
        let a = lo.map(|v| (v - 0.5 - ROUNDING).ceil() as i32);
        let b = hi.map(|v| (v + 0.5 + ROUNDING).floor() as i32);
        let wide = std::array::from_fn(|i| a[i] != b[i] && hi[i] - lo[i] > EPS);
        if self.covered(lo, hi, wide) {
            charge(left, a, b)?;
            for y in a[1]..=b[1] {
                for z in a[2]..=b[2] {
                    for x in a[0]..=b[0] {
                        set([x, y, z]);
                    }
                }
            }
        } else {
            for sub in self.halves(self.split_vertical(wide)) {
                sub.paint(left, set)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    fn voxels(rows: &[Vec<Pos>]) -> BTreeSet<Pos> {
        let mut set = BTreeSet::new();
        let mut left = 1_048_576;
        Net::new(rows, [128; 3])
            .unwrap()
            .paint(&mut left, &mut |p| {
                set.insert(p);
            })
            .unwrap();
        set
    }

    #[test]
    fn exact_planes_corner_ties_and_point_rows() {
        let diagonal = voxels(&[vec![[0, 0, 0], [16, 16, 0]], vec![[0, 0, 16], [16, 16, 16]]]);
        assert_eq!(diagonal.len(), 17 * (17 * 3 - 2));
        for x in 0i32..=16 {
            for y in 0..=16 {
                for z in 0..=16 {
                    assert_eq!(diagonal.contains(&[x, y, z]), x.abs_diff(y) <= 1)
                }
            }
        }
        let fin = voxels(&[vec![[0, 0, 0], [12, 0, 0]], vec![[0, 12, 0]; 2]]);
        for x in 0..=12 {
            for y in 0..=12 {
                assert_eq!(fin.contains(&[x, y, 0]), x + y <= 13)
            }
        }
        let plane = voxels(&[
            vec![[0, 1, 0], [127, 1, 0]],
            vec![[0, 1, 127], [127, 1, 127]],
        ]);
        assert_eq!(plane.len(), 128 * 128);
    }

    #[test]
    fn folded_bicubic_covers_direct_bernstein_samples_without_span_fills() {
        let mut rows = vec![
            vec![[1, 4, 0], [12, 12, 1], [0, 9, 3], [15, 6, 0]],
            vec![[2, 1, 6], [9, 0, 8], [6, 0, 3], [13, 1, 6]],
            vec![[1, 3, 8], [13, 0, 12], [4, 12, 6], [14, 2, 9]],
            vec![[0, 7, 14], [12, 14, 15], [3, 12, 13], [15, 8, 15]],
        ];
        let set = voxels(&rows);
        let mut possible = BTreeSet::new();
        const N: i32 = 256;
        let bernstein = |i| {
            let u = f64::from(i) / f64::from(N);
            let v = 1. - u;
            [v * v * v, 3. * v * v * u, 3. * v * u * u, u * u * u]
        };
        // Each derivative is bounded by 3*15. The nearest lattice sample
        // is within half a sample interval on each of the two axes.
        let margin = 0.5 + EPS + 45. / f64::from(N) + 1e-10;
        for i in 0..=N {
            let u = bernstein(i);
            for j in 0..=N {
                let v = bernstein(j);
                let mut p = [0.; 3];
                for (line, b) in rows.iter().zip(v) {
                    for (ctrl, a) in line.iter().zip(u) {
                        for k in 0..3 {
                            p[k] += a * b * f64::from(ctrl[k]);
                        }
                    }
                }
                assert!(set.contains(&p.map(|k| k.round() as i32)));
                let [a, b, c] = p.map(|t| (t - margin).ceil() as i32..=(t + margin).floor() as i32);
                for x in a {
                    for y in b.clone() {
                        for z in c.clone() {
                            possible.insert([x, y, z]);
                        }
                    }
                }
            }
        }
        assert!(set.is_subset(&possible));
        rows.reverse();
        assert_eq!(set, voxels(&rows));
        for row in &mut rows {
            row.reverse()
        }
        assert_eq!(set, voxels(&rows));
        let net = Net::new(&rows, [16; 3]).unwrap();
        let mut budget = 8;
        assert!(net.paint(&mut budget, &mut |_| {}).is_err());
    }
}

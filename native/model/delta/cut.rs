//! Split a change set along a free plane. Sweep exact prefix/suffix boxes
//! on each axis (at most 384 bins). Only the changed cells need to fit a
//! review region. The caller validates the actual serialized packets.
use super::{Grid, Pos, Registry};

#[derive(Clone, Copy)]
pub(super) struct Box3 {
    pub min: Pos,
    pub max: Pos,
    count: usize,
}
impl Box3 {
    fn empty() -> Self {
        Self {
            min: [i32::MAX; 3],
            max: [i32::MIN; 3],
            count: 0,
        }
    }
    fn extend(&mut self, lo: Pos, hi: Pos, count: usize) {
        for i in 0..3 {
            self.min[i] = self.min[i].min(lo[i]);
            self.max[i] = self.max[i].max(hi[i]);
        }
        self.count += count;
    }
    pub fn from(cells: &[Pos]) -> Self {
        let mut b = Self::empty();
        for &p in cells {
            b.extend(p, p, 1)
        }
        b
    }
    pub fn size(self) -> [usize; 3] {
        std::array::from_fn(|i| self.min[i].abs_diff(self.max[i]) as usize + 1)
    }
    fn volume(self) -> usize {
        self.size().iter().product()
    }
    // A sparse child may shrink again on the next cut. This is a cost
    // estimate, never a proof of feasibility or an optimal partition.
    fn estimate(self) -> usize {
        self.size()
            .into_iter()
            .map(|n| n.div_ceil(64))
            .max()
            .unwrap()
            .max(self.volume().div_ceil(65536))
    }
    pub fn split(
        self,
        db: &Registry,
        a: &Grid,
        b: &Grid,
        cells: &[Pos],
        batch: bool,
    ) -> Option<(usize, i32)> {
        let mut best = None;
        let size = self.size();
        let mut linked = size.map(|n| vec![false; n]);
        let mut bins = size.map(|n| vec![Self::empty(); n]);
        for &p in cells {
            for axis in 0..3 {
                bins[axis][(p[axis] - self.min[axis]) as usize].extend(p, p, 1)
            }
            let i = a.index(p)?;
            for grid in [a, b] {
                for j in crate::support::partners(db, grid, i).into_iter().flatten() {
                    if i >= j || a.ids[j] == b.ids[j] {
                        continue;
                    }
                    let q = grid.pos(j);
                    for k in 0..3 {
                        if q[k] > p[k] {
                            linked[k][(q[k] - self.min[k]) as usize] = true
                        }
                    }
                }
            }
        }
        for (axis, planes) in bins.into_iter().enumerate() {
            let mut suffix = planes.clone();
            for i in (0..planes.len() - 1).rev() {
                let next = suffix[i + 1];
                suffix[i].extend(next.min, next.max, next.count)
            }
            let mut left = Self::empty();
            for (i, p) in planes.iter().enumerate().skip(1) {
                let prev = planes[i - 1];
                left.extend(prev.min, prev.max, prev.count);
                if p.count == 0 || linked[axis][i] {
                    continue;
                }
                let right = suffix[i];
                let at = right.min[axis];
                let adjacent = at == left.max[axis] + 1;
                // Keep disconnected islands together. For batches minimize
                // the estimated count of review regions and the volume the
                // observer reads. For individual packets, weight each box by
                // the number of changed cells it still needs to split.
                let (parts, work) = if batch {
                    (
                        left.estimate() + right.estimate(),
                        (left.volume() + right.volume()) as u64,
                    )
                } else {
                    (
                        0,
                        left.volume() as u64 * left.count as u64
                            + right.volume() as u64 * right.count as u64,
                    )
                };
                let rank = (adjacent, parts, work, left.count.abs_diff(right.count));
                if best.is_none_or(|(v, _, _)| rank < v) {
                    best = Some((rank, axis, at))
                }
            }
        }
        best.map(|(_, axis, at)| (axis, at))
    }
}

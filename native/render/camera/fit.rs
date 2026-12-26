//! Bound an orthographic frame in screen space. A rotated world box can
//! waste most of its pixels on empty margins, especially on thin diagonals.
//! Linear projections have extrema at the ends of each occupied X row.
//! Keep unknown cells and both versions so the crop cannot hide missing
//! evidence or a removed feature. The camera rays remain in scene space.
use super::{Grid, Point};

#[derive(Default)]
pub(super) struct Hull(Vec<[u16; 4]>);

impl Hull {
    pub fn new(grid: &Grid, other: Option<&Grid>) -> Self {
        let [w, _, d] = grid.size;
        let mut rows = Vec::new();
        for (i, row) in grid.ids.chunks_exact(w).enumerate() {
            let present = |&x: &usize| row[x] != 0 || other.is_some_and(|b| b.ids[i * w + x] != 0);
            let mut cells = 0..w;
            if let Some(first) = cells.find(present) {
                let last = cells.rfind(present).unwrap_or(first);
                rows.push([first as u16, last as u16, (i / d) as u16, (i % d) as u16]);
            }
        }
        Self(rows)
    }

    /// Span and offset relative to the center of the untrimmed volume.
    pub fn project(&self, v: Point, size: Point) -> (f64, f64) {
        if self.0.is_empty() {
            return ((0..3).map(|k| v[k].abs() * size[k]).sum(), 0.);
        }
        let [x, y, z] = v;
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for &[a, b, j, k] in &self.0 {
            let yz = y * f64::from(j) + z * f64::from(k);
            let left = x * f64::from(a);
            let right = x * f64::from(b);
            lo = lo.min(yz + left.min(right));
            hi = hi.max(yz + left.max(right));
        }
        // Project whole unit cells. Using integer centers alone would clip
        // corners, in particular on negative axes or single-block scenes.
        for component in v {
            lo += component.min(0.);
            hi += component.max(0.);
        }
        let center = (0..3).map(|k| v[k] * size[k]).sum::<f64>() * 0.5;
        (hi - lo, (lo + hi) * 0.5 - center)
    }
}

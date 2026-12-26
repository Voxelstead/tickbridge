//! Solid cross-sections along one axis. Interpolate positions and positive
//! radii separately with monotone cubic Hermite segments. Unlike an
//! unconstrained spline the loft never grows a negative radius or pushes a
//! centre past either enclosing ring. End slopes use the adjacent secant.
use super::{Outcome, Patch, Point, Pos, charge};

mod path;

type Ring = [f64; 5];

pub(super) struct Loft<'a> {
    rings: &'a [Ring],
    axis: usize,
    size: [usize; 3],
    up: Option<Point>,
}

impl<'a> Loft<'a> {
    pub fn new(
        rings: &'a [Ring],
        axis: usize,
        size: [usize; 3],
        up: Option<Point>,
    ) -> Outcome<Self> {
        if !(2..=16).contains(&rings.len())
            || rings.iter().any(|r| {
                up.is_none() && r[axis].fract() != 0.
                    || (0..3).any(|k| r[k] < 0. || r[k] > (size[k] - 1) as f64)
                    || r[3..].iter().any(|v| !(0.125..=64.).contains(v))
            })
            || up.is_none() && rings.windows(2).any(|w| w[0][axis] >= w[1][axis])
        {
            return Err("INVALID_RINGS".into());
        }
        Ok(Self {
            rings,
            axis,
            size,
            up,
        })
    }

    pub fn extent(&self) -> [Pos; 2] {
        [self.rings[0], self.rings[self.rings.len() - 1]]
            .map(|r| std::array::from_fn(|k| r[k] as i32))
    }

    fn slope(&self, i: usize) -> Ring {
        let span = |j: usize| self.rings[j + 1][self.axis] - self.rings[j][self.axis];
        std::array::from_fn(|k| {
            let rate = |j: usize| (self.rings[j + 1][k] - self.rings[j][k]) / span(j);
            if i == 0 {
                return rate(0);
            }
            if i + 1 == self.rings.len() {
                return rate(i - 1);
            }
            let (a, b) = (rate(i - 1), rate(i));
            if a * b <= 0. {
                return 0.;
            }
            // Weighted harmonic mean for unequally spaced rings.
            let (h, j) = (span(i - 1), span(i));
            let (u, v) = (2. * j + h, 2. * h + j);
            (u + v) / (u / a + v / b)
        })
    }

    pub fn paint(
        &self,
        clip: bool,
        patch: Option<&Patch>,
        budget: &mut usize,
        set: &mut impl FnMut(Pos, Option<f64>),
    ) -> Outcome<()> {
        if let Some(up) = self.up {
            return path::paint(self, up, clip, patch, budget, set);
        }
        let [u, v] = [[1, 2], [0, 2], [0, 1]][self.axis];
        let mut start = self.slope(0);
        for (i, pair) in self.rings.windows(2).enumerate() {
            let (a, b) = (pair[0], pair[1]);
            let end = self.slope(i + 1);
            let low = a[self.axis] as i32;
            let high = b[self.axis] as i32;
            let span = f64::from(high - low);
            for plane in low + i32::from(i > 0)..=high {
                let t = f64::from(plane - low) / span;
                let [x, y, z, rx, rz] = section(a, b, start, end, span, t);
                let centre = [x, y, z];
                let mut from = [plane; 3];
                let mut to = from;
                for (k, radius) in [(u, rx), (v, rz)] {
                    let lo = (centre[k] - radius).ceil() as i32;
                    let hi = (centre[k] + radius).floor() as i32;
                    if !clip && (lo < 0 || hi >= self.size[k] as i32) {
                        return Err("LOFT_OUTSIDE_MODEL".into());
                    }
                    from[k] = lo.max(0);
                    to[k] = hi.min(self.size[k] as i32 - 1);
                }
                charge(budget, from, to)?;
                let mut at = from;
                let mut nonempty = false;
                for row in from[v]..=to[v] {
                    at[v] = row;
                    let y = f64::from(row) - centre[v];
                    for col in from[u]..=to[u] {
                        at[u] = col;
                        let x = f64::from(col) - centre[u];
                        if inside(at, [x, y], [rx, rz], patch) {
                            set(at, None);
                            nonempty = true;
                        }
                    }
                }
                if !nonempty {
                    return Err("EMPTY_SECTION".into());
                }
            }
            start = end;
        }
        Ok(())
    }
}

// A section is evaluated at a voxel centre. The same noise channel and
// world-unit erosion bound apply to plane sections and free paths.
fn inside(at: Pos, [x, y]: [f64; 2], [rx, ry]: [f64; 2], patch: Option<&Patch>) -> bool {
    let d = (x / rx).powi(2) + (y / ry).powi(2);
    if d > 1. + 1e-10 {
        return false;
    }
    if let Some(p) = patch
        && let Some(depth) = p.erode
        && d > (1. - (depth / rx.min(ry)).min(0.5)).powi(2)
    {
        // Erode at most half the local radius, even along the long axis.
        // The channel is independent of the one choosing the material.
        let k = (depth * (d / (x * x + y * y)).sqrt()).min(0.5);
        return d <= (1. - k * p.channel(at, p.seed ^ 0xb5297a4d)).powi(2) + 1e-10;
    }
    true
}

fn section(a: Ring, b: Ring, ma: Ring, mb: Ring, h: f64, t: f64) -> Ring {
    let q = 1. - t;
    let s = t * t * (3. - 2. * t);
    std::array::from_fn(|k| {
        let v = a[k] + s * (b[k] - a[k]) + h * t * q * (q * ma[k] - t * mb[k]);
        v.clamp(a[k].min(b[k]), a[k].max(b[k]))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rings_are_interpolated_monotonically_even_at_extreme_spacing() {
        let rings = [
            [5., 0., 6., 0.25, 4.],
            [18., 1., 6., 12., 6.],
            [18., 17., 7., 13., 1.],
            [12., 18., 4., 1., 3.],
            [11., 87., 2., 0.5, 2.],
        ];
        let f = Loft::new(&rings, 1, [64, 88, 16], None).unwrap();
        for (i, pair) in rings.windows(2).enumerate() {
            let at = |t| {
                section(
                    pair[0],
                    pair[1],
                    f.slope(i),
                    f.slope(i + 1),
                    pair[1][1] - pair[0][1],
                    t,
                )
            };
            assert_eq!(at(0.), pair[0]);
            assert_eq!(at(1.), pair[1]);
            let mut last = pair[0];
            for j in 1..=128 {
                let next = at(f64::from(j) / 128.);
                for k in 0..5 {
                    assert!((next[k] - last[k]) * (pair[1][k] - pair[0][k]) >= -1e-12);
                }
                last = next;
            }
        }
    }
}

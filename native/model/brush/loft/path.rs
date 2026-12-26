//! Solid elliptical rings on a polyline. Neighbouring segments share a
//! bisecting plane. Parallel transport across each joint keeps both ellipse
//! coordinates continuous on that plane, including at a change of incline.
//! There is no preferred world axis after the first ring.
use super::super::{line, norm};
use super::{Loft, Outcome, Patch, Point, Pos, Ring, charge, inside};
use std::array::from_fn;

const EPS: f64 = 1e-9;

fn centre(r: Ring) -> Point {
    [r[0], r[1], r[2]]
}
fn diff(a: Point, b: Point) -> Point {
    from_fn(|k| a[k] - b[k])
}
fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross([a, b, c]: Point, [x, y, z]: Point) -> Point {
    [b * z - c * y, c * x - a * z, a * y - b * x]
}
fn unit(v: Point) -> Outcome<Point> {
    let n = norm(v).sqrt();
    if n < EPS || !n.is_finite() {
        return Err("INVALID_LOFT_UP".into());
    }
    Ok(v.map(|x| x / n))
}

// Scale the joint normal to unit projection on either tangent. Reject
// turns over 120 degrees instead of creating arbitrarily long spikes.
fn joint(a: Point, b: Point) -> Outcome<Point> {
    let d = 1. + dot(a, b);
    if d < 0.5 - EPS {
        return Err("FOLDED_LOFT".into());
    }
    Ok(from_fn(|k| (a[k] + b[k]) / d))
}

pub(super) fn paint(
    loft: &Loft,
    up: Point,
    clip: bool,
    patch: Option<&Patch>,
    budget: &mut usize,
    set: &mut impl FnMut(Pos, Option<f64>),
) -> Outcome<()> {
    let mut edges = Vec::with_capacity(loft.rings.len() - 1);
    let mut length = 0.;
    for pair in loft.rings.windows(2) {
        let v = diff(centre(pair[1]), centre(pair[0]));
        let h = norm(v).sqrt();
        if h < 0.125 {
            return Err("INVALID_RINGS".into());
        }
        edges.push((v.map(|x| x / h), h));
        length += h;
    }
    let mut start = 0.;
    let mut near = edges[0].0;
    let mut u = unit(cross(unit(up)?, near))?;
    let size = loft.size;
    let mut claimed = vec![false; size.iter().product()];
    for (i, pair) in loft.rings.windows(2).enumerate() {
        let (axis, h) = edges[i];
        let far = match edges.get(i + 1) {
            Some((next, _)) => joint(axis, *next)?,
            None => axis,
        };
        let v = cross(axis, u);
        let (a, b) = (centre(pair[0]), centre(pair[1]));
        let radii = [pair[0][3].max(pair[1][3]), pair[0][4].max(pair[1][4])];
        let width = |w: Point| (radii[0] * dot(w, u)).hypot(radii[1] * dot(w, v));
        // Reversed end planes would make the inner surface fold over itself.
        if width(diff(near, far)) >= h - EPS {
            return Err("FOLDED_LOFT".into());
        }
        // Each coordinate is bounded by the projections of the larger
        // ellipse onto the two cut planes along this segment's tangent.
        let margin = |k: usize| {
            let at = |plane: Point| {
                width(from_fn(|j| {
                    f64::from(u8::from(k == j)) - axis[k] * plane[j]
                }))
            };
            at(near).max(at(far)) + EPS
        };
        let mut lo: Pos = from_fn(|k| (a[k].min(b[k]) - margin(k)).ceil() as i32);
        let mut hi: Pos = from_fn(|k| (a[k].max(b[k]) + margin(k)).floor() as i32);
        if clip {
            for k in 0..3 {
                lo[k] = lo[k].max(0);
                hi[k] = hi[k].min(size[k] as i32 - 1);
            }
        }
        charge(budget, lo, hi)?;
        let mut place = |p: Pos, t: f64| {
            let idx = (p[1] as usize * size[2] + p[2] as usize) * size[0] + p[0] as usize;
            if !claimed[idx] {
                claimed[idx] = true;
                set(p, Some((start + t * h) / length));
            }
        };
        for y in lo[1]..=hi[1] {
            for z in lo[2]..=hi[2] {
                for x in lo[0]..=hi[0] {
                    let p = [x, y, z];
                    let q = p.map(f64::from);
                    let d = diff(q, a);
                    let (l, r) = (dot(d, near), dot(diff(b, q), far));
                    if l < -EPS || r < -EPS || l + r < EPS {
                        continue;
                    }
                    let t = (l / (l + r)).clamp(0., 1.);
                    let uv = [dot(d, u), dot(d, v)];
                    let rs = from_fn(|j| (1. - t) * pair[0][j + 3] + t * pair[1][j + 3]);
                    if (0..3).any(|k| p[k] < 0 || p[k] as usize >= size[k]) {
                        if inside(p, uv, rs, None) {
                            return Err("LOFT_OUTSIDE_MODEL".into());
                        }
                    } else if inside(p, uv, rs, patch) {
                        place(p, t);
                    }
                }
            }
        }
        // Guarantee a face-connected spine even for sub-voxel tips.
        let cell = |q: Point| q.map(|x| x.round() as i32);
        line(cell(a), cell(b), true, &mut |p| {
            place(p, (dot(diff(p.map(f64::from), a), axis) / h).clamp(0., 1.))
        });
        // Reflect in the common section plane. For perpendicular vectors
        // this is the shortest rotation carrying axis onto the next edge.
        let k = 2. * dot(u, far) / norm(far);
        u = unit(diff(u, far.map(|x| x * k)))?;
        near = far;
        start += h;
    }
    Ok(())
}

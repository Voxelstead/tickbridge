//! Bounded local voxel brushes. Coordinates denote cell centres. The ordered
//! stack preserves an independent footprint (air, untouched, and omit differ).
use super::{Fault, Grid, Outcome, Pos, Registry, State, selector, state};
use crate::action::Side;
use serde::Deserialize;

mod loft;
mod sheet;

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Shape {
    #[default]
    Box,
    Shell,
    Line,
    Ellipsoid,
    Cylinder,
    Sweep,
    Sheet,
    Loft,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Material {
    Single(String),
    Palette(Vec<String>),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Patch {
    seed: u32,
    size: u32,
    weights: Option<Vec<u16>>,
    spread: Option<f64>,
    erode: Option<f64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Piece {
    from: Option<Pos>,
    net: Option<Vec<Vec<Pos>>>,
    rings: Option<Vec<[f64; 5]>>,
    up: Option<Point>,
    to: Option<Pos>,
    block: Material,
    axis: Option<char>,
    #[serde(default)]
    shape: Shape,
    only: Option<Vec<String>>,
    exposed: Option<Vec<Side>>,
    patch: Option<Patch>,
    connected: Option<bool>,
    #[serde(default)]
    via: Vec<Pos>,
    radii: Option<Vec<f64>>,
    scale: Option<[f64; 3]>,
    #[serde(default)]
    clip: bool,
}

impl Patch {
    // Cumulative intervals in noise space. At size 1 each lattice value
    // is uniform. Smooth interpolation makes middle values more frequent.
    fn cuts(&self, len: usize) -> Outcome<Option<Vec<f64>>> {
        let Some(weights) = &self.weights else {
            return Ok(None);
        };
        if weights.len() != len || len < 2 || weights.contains(&0) || self.spread.is_some() {
            return Err("INVALID_WEIGHTS".into());
        }
        let total: f64 = weights.iter().copied().map(f64::from).sum();
        let mut acc = 0.;
        Ok(Some(
            weights[..len - 1]
                .iter()
                .map(|&v| {
                    acc += f64::from(v);
                    acc / total
                })
                .collect(),
        ))
    }
    // Smooth value noise in local space, so translating, rotating or mirroring
    // a finished motif never re-rolls its materials.
    fn sample(&self, at: Pos) -> f64 {
        self.channel(at, self.seed)
    }
    fn channel(&self, at: Pos, seed: u32) -> f64 {
        let cell = at.map(|x| x as u32 / self.size);
        let [x, y, z] = at.map(|x| {
            let t = f64::from(x as u32 % self.size) / f64::from(self.size);
            t * t * t * (t * (t * 6. - 15.) + 10.)
        });
        let value = |i: u32, j: u32, k: u32| {
            let [a, b, c] = cell;
            let mut s = seed
                ^ (a + i).wrapping_mul(0x9e3779b9)
                ^ (b + j).wrapping_mul(0x6a09e667)
                ^ (c + k).wrapping_mul(0x85ebca6b);
            s = (s ^ (s >> 16)).wrapping_mul(0x7feb352d);
            s = (s ^ (s >> 15)).wrapping_mul(0x846ca68b);
            f64::from(s ^ (s >> 16)) / 4294967296.
        };
        let row = |j, k| value(0, j, k) * (1. - x) + value(1, j, k) * x;
        let plane = |k| row(0, k) * (1. - y) + row(1, k) * y;
        plane(0) * (1. - z) + plane(1) * z
    }
}

// For structural lines advance one axis at a time at the next cell face.
// Compare exact integer fractions. Canonical direction breaks edge/corner
// ties consistently even if the caller swaps the endpoints.
fn line(mut a: Pos, mut b: Pos, connected: bool, set: &mut impl FnMut(Pos)) {
    if !connected {
        let n = (0..3).map(|k| (a[k] - b[k]).abs()).max().unwrap().max(1);
        for j in 0..=n {
            set(std::array::from_fn(|k| {
                (a[k] * (n - j) + b[k] * j + n / 2) / n
            }));
        }
        return;
    }
    if a > b {
        std::mem::swap(&mut a, &mut b);
    }
    let mut at = a;
    let d: Pos = std::array::from_fn(|i| (a[i] - b[i]).abs());
    set(at);
    while at != b {
        let cross = |i: usize| 2 * (at[i] - a[i]).abs() + 1;
        let k = (0..3)
            .filter(|&i| at[i] != b[i])
            .min_by(|&i, &j| (cross(i) * d[j]).cmp(&(cross(j) * d[i])))
            .unwrap();
        at[k] += (b[k] - a[k]).signum();
        set(at);
    }
}

type Point = [f64; 3];
fn lerp(a: Point, b: Point, t: f64) -> Point {
    std::array::from_fn(|k| a[k] + (b[k] - a[k]) * t)
}
fn norm(d: Point) -> f64 {
    d.into_iter().map(|x| x * x).sum()
}

impl Piece {
    // A linear, quadratic or cubic Bezier with a piecewise linear radius.
    // The control polygon of B'' bounds |B''| everywhere. Choose a segment
    // count so |B''| * dt²/8 <= 1/8 block and every radius knot is sampled.
    fn sweep(
        &self,
        size: [usize; 3],
        budget: &mut usize,
        set: &mut impl FnMut(Pos),
    ) -> Outcome<()> {
        let scale = self.scale.unwrap_or([1.; 3]);
        let radii = self.radii.as_deref().unwrap_or(&[0.]);
        let b = self.to.ok_or("INVALID_SWEEP")?;
        if self.via.len() > 2
            || !(1..=16).contains(&radii.len())
            || radii.iter().any(|r| !(0.0..=32.0).contains(r))
            || scale.iter().any(|v| !(0.125..=8.0).contains(v))
            || self
                .via
                .iter()
                .any(|p| (0..3).any(|k| p[k] < 0 || p[k] as usize >= size[k]))
        {
            return Err("INVALID_SWEEP".into());
        }
        let points: Vec<_> = std::iter::once(self.from.ok_or("INVALID_SWEEP")?)
            .chain(self.via.iter().copied())
            .chain([b])
            .map(|p| p.map(f64::from))
            .collect();
        let pos = |t| {
            let mut p = [points[0]; 4];
            p[..points.len()].copy_from_slice(&points);
            for len in (1..points.len()).rev() {
                for i in 0..len {
                    p[i] = lerp(p[i], p[i + 1], t);
                }
            }
            p[0]
        };
        let d = (points.len() - 1) as f64;
        let curve = points
            .windows(3)
            .map(|p| {
                norm(std::array::from_fn(|k| p[0][k] - 2. * p[1][k] + p[2][k])).sqrt()
                    * d
                    * (d - 1.)
            })
            .fold(0., f64::max);
        let velocity = points
            .windows(2)
            .map(|p| norm(std::array::from_fn(|k| p[1][k] - p[0][k])).sqrt() * d)
            .fold(0., f64::max);
        let knots = (radii.len() - 1).max(1);
        let divisions = curve.sqrt().max(velocity / 10.).max(1.).ceil() as usize;
        let per = divisions.div_ceil(knots);
        let n = per * knots;
        let radius = |i: usize| {
            let j = i / per;
            let start = radii[j.min(radii.len() - 1)];
            start + (radii[(j + 1).min(radii.len() - 1)] - start) * (i % per) as f64 / per as f64
        };
        let mut a = points[0];
        let inverse = scale.map(|v| 1. / v);
        for i in 0..n {
            let end = pos((i + 1) as f64 / n as f64);
            let r = radius(i);
            let dr = radius(i + 1) - r;
            let (lo, hi): (Pos, Pos) = (
                std::array::from_fn(|k| {
                    (a[k] - r * scale[k])
                        .min(end[k] - (r + dr) * scale[k])
                        .ceil() as i32
                }),
                std::array::from_fn(|k| {
                    (a[k] + r * scale[k])
                        .max(end[k] + (r + dr) * scale[k])
                        .floor() as i32
                }),
            );
            let dir: Point = std::array::from_fn(|k| (end[k] - a[k]) * inverse[k]);
            let quadratic = norm(dir) - dr * dr;
            let outside = (0..3).any(|k| lo[k] < 0 || hi[k] >= size[k] as i32);
            if outside && !self.clip {
                return Err("SWEEP_OUTSIDE_MODEL".into());
            }
            let lo = lo.map(|v| v.max(0));
            let hi: Pos = std::array::from_fn(|k| hi[k].min(size[k] as i32 - 1));
            if r > 0. || r + dr > 0. {
                charge(budget, lo, hi)?;
                for y in lo[1]..=hi[1] {
                    for z in lo[2]..=hi[2] {
                        for x in lo[0]..=hi[0] {
                            let at = [x, y, z];
                            let delta: Point =
                                std::array::from_fn(|k| (f64::from(at[k]) - a[k]) * inverse[k]);
                            // Minimise |p-(a+t*d)|²-(r+t*dr)² analytically over
                            // the segment. With a fast taper the minimum is an end.
                            let linear = (0..3).map(|k| dir[k] * delta[k]).sum::<f64>() + r * dr;
                            let minimum = if quadratic > 0. {
                                let t = (linear / quadratic).clamp(0., 1.);
                                t * (quadratic * t - 2. * linear)
                            } else {
                                0f64.min(quadratic - 2. * linear)
                            };
                            if norm(delta) - r * r + minimum <= 1e-10 {
                                set(at);
                            }
                        }
                    }
                }
            }
            line(
                a.map(|v| v.round() as i32),
                end.map(|v| v.round() as i32),
                self.connected.unwrap_or(true),
                set,
            );
            a = end;
        }
        Ok(())
    }
}

fn charge(left: &mut usize, lo: Pos, hi: Pos) -> Outcome<()> {
    let cells = (0..3)
        .map(|k| (hi[k] - lo[k] + 1).max(0) as usize)
        .product();
    *left = left.checked_sub(cells).ok_or("MODEL_WORK_LIMIT")?;
    Ok(())
}

// Only a previously solid cell can pass this selector. Tag the cells as
// they pass, so a deletion does not expose a second layer in the same
// stroke. Charge only the brush's own traversal, never the entire scene.
fn exposed(
    grid: &Grid,
    db: &Registry,
    sides: &[Side],
    i: usize,
    seen: &mut [u8],
    stroke: u8,
) -> bool {
    if seen[i] == stroke {
        return true;
    }
    let air = |id| id == 0 || db.block(id).is_some_and(|b| b.air());
    if grid.ids[i] == crate::world::UNKNOWN || air(grid.ids[i]) {
        return false;
    }
    let p = grid.pos(i);
    let touches = sides.iter().any(|side| {
        let d = side.offset();
        grid.index(std::array::from_fn(|k| p[k] + d[k]))
            .is_some_and(|j| seen[j] != stroke && air(grid.ids[j]))
    });
    if touches {
        seen[i] = stroke
    }
    touches
}

pub(super) fn paint(
    grid: &mut Grid,
    mask: &mut [bool],
    pieces: Vec<Piece>,
    db: &Registry,
    baseline: Option<&Grid>,
) -> Outcome<()> {
    let mut budget = 1_048_576;
    let mut seen = Vec::new();
    for (index, piece) in pieces.into_iter().enumerate() {
        let mut apply = || -> Outcome<()> {
            let size = grid.size;
            let axis = match piece.axis.unwrap_or('y') {
                'x' => 0,
                'y' => 1,
                'z' => 2,
                _ => return Err("INVALID_AXIS".into()),
            };
            if piece.up.is_some() && (!matches!(piece.shape, Shape::Loft) || piece.axis.is_some()) {
                return Err("INVALID_SHAPE_OPTIONS".into());
            }
            let loft = match (&piece.shape, &piece.rings) {
                (Shape::Loft, Some(rings)) if piece.from.is_none() && piece.to.is_none() => {
                    Some(loft::Loft::new(rings, axis, size, piece.up)?)
                }
                (Shape::Loft, _) | (_, Some(_)) => return Err("INVALID_RINGS".into()),
                _ => None,
            };
            let surface = match (&piece.shape, &piece.net) {
                (Shape::Sheet, Some(rows)) if piece.from.is_none() && piece.to.is_none() => {
                    Some(sheet::Net::new(rows, size)?)
                }
                (Shape::Sheet, _) | (_, Some(_)) => return Err("INVALID_NET".into()),
                _ => None,
            };
            let [a, b] = if let Some(net) = &surface {
                net.extent()
            } else if let Some(f) = &loft {
                f.extent()
            } else {
                let from = piece.from.ok_or("PIECE_ORIGIN_REQUIRED")?;
                [from, piece.to.unwrap_or(from)]
            };
            if (0..3).any(|k| a[k].min(b[k]) < 0 || a[k].max(b[k]) as usize >= size[k]) {
                return Err("OUTSIDE_MODEL".into());
            }
            if (!matches!(piece.shape, Shape::Sweep)
                && (!piece.via.is_empty()
                    || piece.radii.is_some()
                    || piece.scale.is_some()
                    || piece.clip && loft.is_none()))
                || (!matches!(piece.shape, Shape::Line | Shape::Sweep) && piece.connected.is_some())
            {
                return Err("INVALID_SHAPE_OPTIONS".into());
            }
            let lo: Pos = std::array::from_fn(|i| a[i].min(b[i]));
            let hi: Pos = std::array::from_fn(|i| a[i].max(b[i]));
            let span = (hi[axis] - lo[axis]) as usize;
            let gradient = span != 0 || piece.up.is_some();
            if piece.patch.as_ref().is_some_and(|p| {
                !(1..=64).contains(&p.size)
                    || p.erode
                        .is_some_and(|v| loft.is_none() || !(0.0..=16.0).contains(&v))
                    || match p.spread {
                        None => piece.axis.is_some() && loft.is_none(),
                        Some(v) => !gradient || !(0.0..=32.0).contains(&v),
                    }
            }) {
                return Err("INVALID_PATCH".into());
            }
            let resolve = |names: &[String]| -> Outcome<Vec<State>> {
                if !(1..=32).contains(&names.len()) {
                    return Err("MATERIAL_LIMIT".into());
                }
                names
                    .iter()
                    .map(|key| state(db, key).ok_or_else(|| Fault::from("INVALID_STATE")))
                    .collect()
            };
            let only = if let Some(names) = &piece.only {
                if !(1..=32).contains(&names.len()) {
                    return Err("MATERIAL_LIMIT".into());
                }
                let mut selected = Vec::new();
                for name in names {
                    selected.extend(selector::select(db, name)?);
                    if selected.len() > selector::LIMIT {
                        return Err("MASK_LIMIT".into());
                    }
                }
                selected.sort_unstable();
                selected.dedup();
                Some(selected)
            } else {
                None
            };
            let mut retain = false;
            let ids = match &piece.block {
                Material::Single(name)
                    if (piece.axis.is_none() || loft.is_some())
                        && piece.patch.as_ref().is_none_or(|p| {
                            p.erode.is_some() && p.spread.is_none() && p.weights.is_none()
                        }) =>
                {
                    if name.ends_with("[*]") {
                        retain = true;
                        selector::replacement(db, only.as_deref().ok_or("MASK_REQUIRED")?, name)?
                    } else if name == "omit" {
                        vec![]
                    } else {
                        resolve(std::slice::from_ref(name))?
                    }
                }
                Material::Palette(names)
                    if names.len() > 1 && (gradient || piece.patch.is_some()) =>
                {
                    resolve(names)?
                }
                _ => return Err("INVALID_GRADIENT".into()),
            };
            let cuts = match &piece.patch {
                Some(p) => p.cuts(ids.len())?,
                None => None,
            };
            if let Some(sides) = &piece.exposed {
                if !(1..=6).contains(&sides.len()) {
                    return Err("INVALID_EXPOSURE".into());
                }
                if seen.is_empty() {
                    seen.resize(grid.ids.len(), 0);
                }
            }
            // At most 128 pieces in the request, zero is the untouched tag.
            let stroke = (index + 1) as u8;
            let mut apply_cell = |at @ [x, y, z]: Pos, along: Option<f64>| {
                let i = (y as usize * size[2] + z as usize) * size[0] + x as usize;
                if let Some(sides) = &piece.exposed
                    && !exposed(grid, db, sides, i, &mut seen, stroke)
                {
                    return;
                }
                if let Some(selected) = &only {
                    let Ok(k) = selected.binary_search(&grid.ids[i]) else {
                        return;
                    };
                    if retain {
                        grid.ids[i] = ids[k];
                        mask[i] = true;
                        return;
                    }
                }
                if ids.is_empty() {
                    grid.ids[i] = baseline.map_or(0, |g| g.ids[i]);
                    mask[i] = false;
                    return;
                }
                let t = at[axis].clamp(lo[axis], hi[axis]).abs_diff(a[axis]) as usize;
                let gradient_step = || {
                    along.map_or_else(
                        || (t * (ids.len() - 1)) as f64 / span.max(1) as f64,
                        |v| v * (ids.len() - 1) as f64,
                    )
                };
                let step = if ids.len() == 1 {
                    0
                } else if let Some(noise) = &piece.patch {
                    let value = noise.sample(at);
                    if let Some(cuts) = &cuts {
                        cuts.partition_point(|&t| value >= t)
                    } else if let Some(spread) = noise.spread {
                        (gradient_step() + (2. * value - 1.) * spread)
                            .round()
                            .max(0.) as usize
                    } else {
                        (value * ids.len() as f64) as usize
                    }
                } else {
                    gradient_step().round() as usize
                };
                grid.ids[i] = ids[step.min(ids.len() - 1)];
                mask[i] = true;
            };
            if let Some(f) = loft {
                return f.paint(
                    piece.clip,
                    piece.patch.as_ref(),
                    &mut budget,
                    &mut apply_cell,
                );
            }
            let mut set = |at| apply_cell(at, None);
            if let Some(net) = surface {
                return net.paint(&mut budget, &mut set);
            }
            match piece.shape {
                Shape::Line => {
                    line(a, b, piece.connected.unwrap_or(false), &mut set);
                    return Ok(());
                }
                Shape::Sweep => return piece.sweep(size, &mut budget, &mut set),
                _ => {}
            }
            charge(&mut budget, lo, hi)?;
            let d2 =
                |v, k: usize| ((2 * v - lo[k] - hi[k]) as f64 / (hi[k] - lo[k] + 1) as f64).powi(2);
            for y in lo[1]..=hi[1] {
                for z in lo[2]..=hi[2] {
                    for x in lo[0]..=hi[0] {
                        let at = [x, y, z];
                        let inside = match piece.shape {
                            Shape::Shell => (0..3).any(|i| at[i] == lo[i] || at[i] == hi[i]),
                            Shape::Cylinder => d2(x, 0) + d2(z, 2) <= 1.,
                            Shape::Ellipsoid => d2(x, 0) + d2(y, 1) + d2(z, 2) <= 1.,
                            _ => true,
                        };
                        if inside {
                            set(at)
                        }
                    }
                }
            }
            Ok(())
        };
        apply().map_err(|mut e| {
            e.0["piece"] = index.into();
            e
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::parse;
    use serde_json::{Value, json};

    #[test]
    fn integer_crossings_are_reversible_and_face_connected() {
        for x in 0..=6 {
            for y in 0..=6 {
                for z in 0..=6 {
                    let a = [2, 2, 2];
                    let b = [x, y, z];
                    let mut cells = Vec::new();
                    let mut rev = Vec::new();
                    line(a, b, true, &mut |v| cells.push(v));
                    line(b, a, true, &mut |v| rev.push(v));
                    assert_eq!(cells, rev);
                    assert!(
                        cells
                            .windows(2)
                            .all(|p| (0..3).map(|k| p[0][k].abs_diff(p[1][k])).sum::<u32>() == 1)
                    );
                    assert_eq!(
                        cells.len(),
                        1 + (0..3).map(|k| a[k].abs_diff(b[k]) as usize).sum::<usize>()
                    );
                }
            }
        }
    }

    fn design(pieces: Value) -> Outcome<(Grid, Vec<bool>)> {
        let db = Registry::load("26.3").unwrap();
        let mut grid = Grid {
            origin: [0; 3],
            size: [21, 21, 21],
            ids: vec![0; 21 * 21 * 21],
        };
        let mut mask = vec![false; grid.ids.len()];
        paint(&mut grid, &mut mask, parse(pieces)?, &db, None)?;
        Ok((grid, mask))
    }

    #[test]
    fn free_loft_has_the_same_miter_in_either_direction() {
        let path = |rings| {
            design(json!([{"shape":"loft","block":"stone","up":[0,1,0],"rings":rings}]))
                .unwrap()
                .0
        };
        let (a, b, c) = ([3, 10, 5, 3, 2], [13, 10, 5, 3, 2], [13, 10, 17, 3, 2]);
        let forward = path([a, b, c]);
        assert_eq!(forward.ids, path([c, b, a]).ids);
        for (i, &id) in forward.ids.iter().enumerate() {
            let [x, y, z] = forward.pos(i);
            let section = |dx: i32| 9 * (y - 10).pow(2) + 4 * dx.pow(2) <= 36;
            let inside = (x >= 3 && x + z <= 18 && section(z - 5))
                || (z <= 17 && x + z >= 18 && section(x - 13));
            assert_eq!(id != 0, inside, "{x},{y},{z}");
        }
    }

    #[test]
    fn clipped_free_loft_matches_a_plane_solid_and_respects_endpoint_gradients() {
        let a = [2, 10, 10, 3, 2];
        let b = [18, 10, 10, 5, 6];
        let plane=design(json!([{"shape":"loft","axis":"x","rings":[a,b],"block":["dirt","gold_block","stone"]}])).unwrap().0;
        let free=design(json!([{"shape":"loft","up":[0,0,1],"rings":[a,b],"block":["dirt","gold_block","stone"]}])).unwrap().0;
        assert_eq!(plane.ids, free.ids);
        let clipped = design(json!([{"shape":"loft","up":[0,1,0],
            "rings":[[0,0,0,4,4],[20,0,20,4,4]],"block":"stone","clip":true}]))
        .unwrap()
        .0;
        for (i, &id) in clipped.ids.iter().enumerate() {
            let [x, y, z] = clipped.pos(i);
            assert_eq!(id != 0, 2 * y * y + (x - z).pow(2) <= 32, "{x},{y},{z}");
        }
    }

    #[test]
    fn narrow_spatial_lofts_keep_a_six_connected_spine() {
        let (g,_)=design(json!([{"shape":"loft","up":[0,1,0],"rings":[
            [2,3,2,0.125,0.25],[9,9,7,0.2,0.125],[11,15,12,0.2,0.2],[15,17,10,0.25,0.125]],"block":"stone"}])).unwrap();
        let mut todo = vec![[2, 3, 2]];
        let mut visited = vec![false; g.ids.len()];
        while let Some(p) = todo.pop() {
            let Some(i) = g.index(p) else { continue };
            if g.ids[i] == 0 || visited[i] {
                continue;
            }
            visited[i] = true;
            for k in 0..3 {
                for d in [-1, 1] {
                    let mut q = p;
                    q[k] += d;
                    todo.push(q);
                }
            }
        }
        assert!(visited[g.index([15, 17, 10]).unwrap()]);
        assert!(
            visited
                .iter()
                .zip(&g.ids)
                .all(|(&seen, &id)| seen == (id != 0))
        )
    }

    #[test]
    fn loft_hits_control_sections_on_every_axis() {
        for (k, name) in ["x", "y", "z"].into_iter().enumerate() {
            let [u, v] = [[1, 2], [0, 2], [0, 1]][k];
            let mut end = [10, 10, 10, 6, 3];
            end[k] = 18;
            let mut start = [10, 10, 10, 2, 3];
            start[k] = 2;
            let (g, _) =
                design(json!([{"shape":"loft","block":"stone","axis":name,"rings":[start,end]}]))
                    .unwrap();
            for (i, &id) in g.ids.iter().enumerate() {
                let p = g.pos(i);
                let d = p[k] - 2;
                let r = d + 8; // quarter blocks
                let inside = (0..=16).contains(&d)
                    && 9 * 16 * (p[u] - 10).pow(2) + r * r * (p[v] - 10).pow(2) <= 9 * r * r;
                assert_eq!(id == 1, inside, "{name} {p:?}");
            }
        }
        let natural = json!([{"shape":"loft","rings":[[10,0,10,6,8],[10,10,10,9,9],[9,20,10,7,5]],
            "patch":{"seed":0,"size":4,"erode":3},"block":"stone"}]);
        let draw = |v| design(v).unwrap().0;
        let g = draw(natural.clone());
        assert_eq!(g.ids, draw(natural.clone()).ids);
        let mut varied = natural;
        varied[0]["patch"]["seed"] = 31.into();
        let other = draw(varied);
        assert!(g.ids.iter().zip(&other.ids).filter(|(a, b)| a != b).count() > 60);
        for y in 0..21 {
            assert_ne!(g.at(10, y, 10), 0);
            assert_eq!(g.at(0, y, 0), 0);
        }
    }

    #[test]
    fn swept_ellipses_do_not_leave_scallops_or_unreported_clips() {
        let (g,_)=design(json!([{"shape":"sweep","from":[5,10,10],"to":[15,10,10],"radii":[2],"scale":[1,2,1],"block":"stone"}])).unwrap();
        for (i, &id) in g.ids.iter().enumerate() {
            let [x, y, z] = g.pos(i);
            let d = 4 * (x - x.clamp(5, 15)).pow(2) + (y - 10).pow(2) + 4 * (z - 10).pow(2);
            assert_eq!(id == 1, d <= 16, "{x} {y} {z}");
        }
        let pieces = json!([{"shape":"sweep","from":[0,10,10],"to":[15,10,10],"radii":[3,1],"block":"stone"}]);
        assert!(design(pieces.clone()).is_err());
        let mut clip = pieces;
        clip[0]["clip"] = true.into();
        let (g, _) = design(clip).unwrap();
        assert_eq!(g.at(0, 13, 10), 1);
        assert_eq!(g.at(15, 13, 10), 0);
    }

    #[test]
    fn exposure_uses_the_previous_shape_and_known_neighbours() {
        let (g, _) = design(json!([
            {"from":[1,1,1],"to":[20,20,20],"block":"stone"},
            {"from":[0,0,0],"to":[20,20,20],"exposed":["north","east"],"block":"air"}
        ]))
        .unwrap();
        // An in-place scan would consume the entire wall from the north.
        // The eastern boundary is outside the capture and cannot count.
        assert_eq!(g.ids.iter().filter(|&&id| id != 0).count(), 20 * 20 * 19);
        assert_eq!(g.at(20, 1, 1), 0);
        assert_eq!(g.at(20, 1, 2), 1);
        let db = Registry::load("26.3").unwrap();
        let grid = Grid {
            origin: [-81, 10, 9],
            size: [3, 1, 1],
            ids: vec![0, 1, crate::world::UNKNOWN],
        };
        let mut seen = [0; 3];
        let mut check = |side: Side, stroke| {
            std::array::from_fn(|i| exposed(&grid, &db, &[side], i, &mut seen, stroke))
        };
        assert_eq!(check(Side::East, 1), [false; 3]);
        assert_eq!(check(Side::West, 2), [false, true, false]);
        assert!(design(json!([{"from":[0,0,0],"exposed":[],"block":"air"}])).is_err());
        let (g, _) = design(json!([
            {"from":[1,1,1],"to":[20,20,20],"block":"stone"},
            {"from":[0,0,0],"to":[20,20,20],"exposed":["north"],"block":"air"},
            {"from":[0,0,0],"to":[20,20,20],"exposed":["north"],"block":"air"}
        ]))
        .unwrap();
        assert_eq!(g.ids.iter().filter(|&&id| id != 0).count(), 20 * 20 * 18);
    }
    #[test]
    fn varying_a_gradient_is_reproducible_and_clamped_to_palette() {
        let pieces = json!([{"shape":"sheet","net":[[[0,0,0],[20,0,0]],[[0,20,0],[20,20,0]]],
            "axis":"y","block":["stone","gold_block","stone_bricks","andesite"],"patch":{"size":4,"seed":5,"spread":0.45}}]);
        let (g, _) = design(pieces.clone()).unwrap();
        let (h, _) = design(pieces).unwrap();
        assert_eq!(g.ids, h.ids);
        for x in 0..=20 {
            assert_eq!(g.at(x, 0, 0), 1);
            assert_eq!(g.at(x, 20, 0), g.at(0, 20, 0));
        }
        assert_ne!(g.at(0, 20, 0), 1);
        assert!((1..=20).any(|x| g.at(x, 10, 0) != g.at(0, 10, 0)));
    }

    #[test]
    fn shape_override_is_seeded_masked_and_distinguishes_omit_from_air() {
        let pieces = json!([
            {"shape":"sweep","from":[3,5,3],"to":[17,5,17],"via":[[5,19,3],[17,19,17]],"radii":[1,3,1],"block":"stone"},
            {"from":[0,0,0],"to":[20,20,20],"only":["stone"],"block":["stone","gold_block"],"patch":{"size":4,"seed":345}},
            {"from":[3,5,3],"block":"omit"},{"from":[17,5,17],"block":"air"}]);
        let (g, mask) = design(pieces.clone()).unwrap();
        let (h, _) = design(pieces).unwrap();
        assert_eq!(g.ids, h.ids);
        assert!(g.ids.iter().any(|&v| v > 1) && g.ids.contains(&1));
        assert_eq!(g.at(8, 0, 8), 0);
        let selected = |p| {
            mask[g
                .ids
                .iter()
                .enumerate()
                .find(|&(i, _)| g.pos(i) == p)
                .unwrap()
                .0]
        };
        assert!(!selected([3, 5, 3]));
        assert!(selected([17, 5, 17]));
        assert!(selected([11, 16, 10]));
    }
}

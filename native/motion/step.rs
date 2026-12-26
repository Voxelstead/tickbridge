//! Dry collision resolution for forced motion. The voluntary route planner
//! has stricter rules and cannot use a knockback step as evidence of a path.
use super::{Blocks, Bounds, Check, EPS, Point, Registry, clip};

// Vanilla's step_height is bounded at 10 blocks. Include the top plane.
const WORDS: usize = 11;

fn reach(delta: Point) -> f64 {
    delta[0] * delta[0] + delta[2] * delta[2]
}

// Vertical first. Resolve the larger horizontal component before sliding
// along the smaller one. Return the actual displacement in all three axes.
fn sweep(world: &impl Blocks, db: &Registry, mut at: Point, mut v: Point) -> Check<Point> {
    let axes = if v[0].abs() < v[2].abs() {
        [1, 2, 0]
    } else {
        [1, 0, 2]
    };
    for k in axes {
        if v[k] != 0. {
            v[k] = clip(world, db, Bounds::body(at), k, v[k])?.0;
            at[k] += v[k];
        }
    }
    Ok(v)
}

// Since 1.21 only the actual shape boundaries are candidates. Collect
// them on the registry grid in one bitset. No search in arbitrary substeps,
// no per-tick allocation. Every candidate still needs a full swept test.
fn levels(
    world: &impl Blocks,
    db: &Registry,
    at: Point,
    v: Point,
    rise: f64,
) -> Check<(i32, [u32; WORDS])> {
    let bounds = Bounds::body(at).swept([v[0], rise, v[2]]);
    let base = (at[1] * 32.).floor() as i32;
    let mut bits = [0; WORDS];
    for x in bounds.cells(0) {
        for z in bounds.cells(2) {
            for y in *bounds.cells(1).start() - 1..=(at[1] + rise).floor() as i32 {
                let id = world.get([x, y, z]).ok_or("unloaded")?;
                if id == 0 {
                    continue;
                }
                for part in db.collision(id).ok_or("unknownShape")? {
                    let shape = Bounds::part([x, y, z], part);
                    if !bounds.overlaps(shape, 0) || !bounds.overlaps(shape, 2) {
                        continue;
                    }
                    for edge in [part[1], part[4]] {
                        let offset = y * 32 + i32::from(edge) - base;
                        if (0..=320).contains(&offset) {
                            bits[offset as usize / 32] |= 1 << (offset % 32);
                        }
                    }
                }
            }
        }
    }
    Ok((base, bits))
}

pub(super) fn resolve(
    world: &impl Blocks,
    db: &Registry,
    mut at: Point,
    v: Point,
    grounded: bool,
    rise: f64,
) -> Check<Point> {
    let flat = sweep(world, db, at, v)?;
    let landing = v[1] < 0. && flat[1] != v[1];
    if rise <= 0. || !(grounded || landing) || (flat[0] == v[0] && flat[2] == v[2]) {
        return Ok(flat);
    }
    if db.protocol == 766 {
        return legacy(world, db, at, v, flat, rise);
    }
    let drop = if landing { flat[1] } else { 0. };
    at[1] += drop;
    let (base, levels) = levels(world, db, at, v, rise)?;
    for (row, mut bits) in levels.into_iter().enumerate() {
        while bits != 0 {
            let n = bits.trailing_zeros();
            bits &= bits - 1;
            let height =
                f64::from(((f64::from(base) + f64::from(n)) / 32. + row as f64 - at[1]) as f32);
            if !(0. ..=rise).contains(&height) || height == f64::from(flat[1] as f32) {
                continue;
            }
            let mut next = sweep(world, db, at, [v[0], height, v[2]])?;
            if reach(next) > reach(flat) {
                next[1] += drop;
                return Ok(next);
            }
        }
    }
    Ok(flat)
}

// 1.20.5–6 compare a rise at the origin with one limited by the ceiling
// across the entire stride. Lower the winning arc onto its actual floor.
fn legacy(
    world: &impl Blocks,
    db: &Registry,
    at: Point,
    v: Point,
    flat: Point,
    rise: f64,
) -> Check<Point> {
    let mut high = sweep(world, db, at, [v[0], rise, v[2]])?;
    let mut top = Bounds::body(at).swept([v[0], 0., v[2]]);
    top.lo[1] = top.hi[1] - EPS * 2.;
    let headroom = clip(world, db, top, 1, rise)?.0;
    if headroom < rise {
        let low = sweep(world, db, at, [v[0], headroom, v[2]])?;
        if reach(low) > reach(high) {
            high = low;
        }
    }
    if reach(high) <= reach(flat) {
        return Ok(flat);
    }
    let dest = std::array::from_fn(|i| at[i] + high[i]);
    high[1] += clip(world, db, Bounds::body(dest), 1, v[1] - high[1])?.0;
    Ok(high)
}

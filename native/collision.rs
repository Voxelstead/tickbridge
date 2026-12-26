//! Player geometry in block units. Walking accepts only reviewed dry
//! surfaces. Forced motion clips against the version's collision shapes.
//! Render fallbacks are never used to clear a player's body.
use crate::{
    registry::Registry,
    state::Point,
    world::{Blocks, Pos, State},
};
pub const EPS: f64 = 1e-6;
// EntityDimensions are floats promoted to world doubles. Rounding them
// first would put the server box slightly inside a wall after a sweep.
pub const WIDTH: f64 = 0.6_f32 as f64 * 0.5;
pub const HEIGHT: f64 = 1.8_f32 as f64;
pub const EYE: f64 = 1.62_f32 as f64;

#[derive(Clone, Copy)]
pub struct Bounds {
    pub lo: Point,
    pub hi: Point,
}
impl Bounds {
    pub fn body([x, y, z]: Point) -> Self {
        Self {
            lo: [x - WIDTH, y, z - WIDTH],
            hi: [x + WIDTH, y + HEIGHT, z + WIDTH],
        }
    }
    pub fn swept(self, delta: Point) -> Self {
        Self {
            lo: std::array::from_fn(|i| self.lo[i] + delta[i].min(0.)),
            hi: std::array::from_fn(|i| self.hi[i] + delta[i].max(0.)),
        }
    }
    pub fn part(at: Pos, b: &[u8; 6]) -> Self {
        let point =
            |k: usize| std::array::from_fn(|i| f64::from(at[i]) + f64::from(b[i + k]) / 32.);
        Self {
            lo: point(0),
            hi: point(3),
        }
    }
    pub fn overlaps(self, b: Self, k: usize) -> bool {
        self.hi[k] > b.lo[k] + EPS && self.lo[k] + EPS < b.hi[k]
    }
    pub fn cells(self, k: usize) -> std::ops::RangeInclusive<i32> {
        (self.lo[k] + EPS).floor() as i32..=(self.hi[k] - EPS).floor() as i32
    }
    fn footprint(self, bx: i32, bz: i32) -> Self {
        let shift = |[x, y, z]: Point| [x - f64::from(bx), y, z - f64::from(bz)];
        Self {
            lo: shift(self.lo),
            hi: shift(self.hi),
        }
    }
    pub fn clear(self, world: &impl Blocks, db: &Registry) -> bool {
        for x in self.cells(0) {
            for z in self.cells(2) {
                for y in self.cells(1) {
                    let pos = [x, y, z];
                    let Some(id) = world.get(pos) else {
                        return false;
                    };
                    let Some(b) = db.block(id) else {
                        return false;
                    };
                    if b.through {
                        continue;
                    }
                    // Unknown, hazardous and interactive states cannot
                    // clear a voluntary arc even if they have no collider.
                    if b.floor(id) == 0 && !dry_stair(db, id) {
                        return false;
                    }
                    let Some(parts) = db.collision(id) else {
                        return false;
                    };
                    for part in parts {
                        let obstacle = Self::part(pos, part);
                        if (0..3).all(|k| self.overlaps(obstacle, k)) {
                            return false;
                        }
                    }
                }
            }
        }
        true
    }
}

fn dry_stair(db: &Registry, id: State) -> bool {
    db.block(id).is_some_and(|b| {
        b.name.ends_with("_stairs") && b.property(id, "waterlogged") == Some("false")
    }) && db.collision(id).is_some()
}
pub fn stepped(db: &Registry, id: State) -> bool {
    dry_stair(db, id)
        && db
            .block(id)
            .is_some_and(|b| b.property(id, "half") == Some("bottom"))
}

// Highest real contact under this part of a 0.6 × 0.6 footprint. The
// centre of any dry stair touches its upper tread, but the leading edge
// of the approaching body may touch only the lower half. This also handles
// inner and outer corners without deriving an axis from the material.
fn surface(db: &Registry, id: State, foot: Bounds) -> u8 {
    let Some(b) = db.block(id) else {
        return 0;
    };
    let level = b.floor(id);
    if level > 0 || !dry_stair(db, id) {
        return level;
    }
    db.collision(id)
        .unwrap()
        .iter()
        .filter_map(|part| {
            let bounds = Bounds::part([0; 3], part);
            (bounds.overlaps(foot, 0) && bounds.overlaps(foot, 2)).then_some(part[4] / 2)
        })
        .max()
        .unwrap_or(0)
}

pub fn approach(db: &Registry, id: State, dx: i32, dz: i32) -> bool {
    let at = [0.5 - 0.6 * f64::from(dx), 0., 0.5 - 0.6 * f64::from(dz)];
    surface(db, id, Bounds::body(at)) == 8
}

fn floor(db: &Registry, ground: State, feet: State, foot: Bounds) -> Option<i8> {
    let block = db.block(feet)?;
    if block.through {
        let height = surface(db, ground, foot);
        return (height > 0).then_some(height as i8 - 16);
    }
    let h = surface(db, feet, foot);
    // Carpet needs continuous support, including on the approach.
    (h > 0 && (h != 1 || db.block(ground)?.floor(ground) == 16)).then_some(h as i8)
}

pub fn centre(db: &Registry, ground: State, feet: State) -> Option<i8> {
    floor(db, ground, feet, Bounds::body([0.5, 0., 0.5]))
}

pub fn through(db: &Registry, id: State) -> bool {
    db.block(id).is_some_and(|b| b.through)
}

pub fn can_stand(world: &impl Blocks, db: &Registry, at: Point) -> bool {
    can_step(world, db, at, at)
}

// Conservatively include both diagonal corners. Only contact at the
// destination, not a trailing edge of the swept box, supports the player.
fn supported_step(world: &impl Blocks, db: &Registry, from: Point, to: Point) -> bool {
    let height = to[1] * 16.;
    if (height - height.round()).abs() > 1e-5 {
        return false;
    }
    let y = height.round() as i32;
    let offset = y.rem_euclid(16) as i8;
    let y = y.div_euclid(16);
    let mut supported = false;
    let end = Bounds::body(to);
    let sweep = end.swept(std::array::from_fn(|i| from[i] - to[i]));
    for bx in sweep.cells(0) {
        for bz in sweep.cells(2) {
            let at = |h| world.get([bx, h, bz]).unwrap_or(crate::world::UNKNOWN);
            let (base, feet) = (at(y - 1), at(y));
            let Some(top) = floor(db, base, feet, sweep.footprint(bx, bz)) else {
                return false;
            };
            if !(0..=8).contains(&(offset - top))
                || !through(db, at(y + 1))
                || (offset > 3 && !through(db, at(y + 2)))
            {
                return false;
            }
            supported |= top == offset
                && end.cells(0).contains(&bx)
                && end.cells(2).contains(&bz)
                && (from == to || floor(db, base, feet, end.footprint(bx, bz)) == Some(offset));
        }
    }
    supported
}

// The edge of a full support can carry the body while its centre is
// beyond the face. Keep >= 0.13 m of contact on one axis and the full
// width on the other. The entire sweep has to be loaded and clear.
// No diagonal corner balancing, partial supports, fluids or blind steps.
pub fn ledge(world: &impl Blocks, db: &Registry, from: Point, to: Point, at: Pos) -> bool {
    let [x, y, z] = at;
    let cx = f64::from(x) + 0.5;
    let cz = f64::from(z) + 0.5;
    let height = f64::from(y + 1);
    let aligned = |point: Point| {
        let dx = (point[0] - cx).abs();
        let dz = (point[2] - cz).abs();
        (point[1] - height).abs() < EPS && dx.max(dz) <= 0.67 + EPS && dx.min(dz) <= 0.19 + EPS
    };
    if !aligned(from)
        || !aligned(to)
        || !world
            .get(at)
            .and_then(|id| db.block(id))
            .is_some_and(|b| b.safe)
    {
        return false;
    }
    let body = Bounds::body(from).swept(std::array::from_fn(|i| to[i] - from[i]));
    for bx in body.cells(0) {
        for bz in body.cells(2) {
            if !world
                .get([bx, y, bz])
                .and_then(|id| db.block(id))
                .is_some_and(|b| b.air() || b.safe)
                || !(1..=2).all(|offset| {
                    world
                        .get([bx, y + offset, bz])
                        .and_then(|id| db.block(id))
                        .is_some_and(|b| b.air())
                })
            {
                return false;
            }
        }
    }
    true
}

pub fn can_step(world: &impl Blocks, db: &Registry, from: Point, to: Point) -> bool {
    if supported_step(world, db, from, to) {
        return true;
    }
    // An interrupted placement must allow a retreat onto the original
    // support, without making ordinary walking a way of entering a void.
    let foot = Bounds::body(from);
    for x in foot.cells(0) {
        for z in foot.cells(2) {
            let d = |p: Point| (p[0] - f64::from(x) - 0.5).hypot(p[2] - f64::from(z) - 0.5);
            if (from == to || d(to) < d(from))
                && ledge(world, db, from, to, [x, from[1].round() as i32 - 1, z])
            {
                return true;
            }
        }
    }
    false
}

pub fn stride(
    world: &impl Blocks,
    db: &Registry,
    from: Point,
    to: Point,
    anchor: Option<Pos>,
) -> bool {
    match anchor {
        None => can_step(world, db, from, to),
        Some(at) => ledge(world, db, from, to, at),
    }
}

//! Conservative walking, treads, steps and jumps. A path is a proposal. Check the current
//! collision geometry again before every packet, including diagonal corners.
mod plan;
// Local to one search on an immutable grid. Most routes visit only a
// few rows of a large scene. Keep a small page directory and allocate
// records only where the frontier goes. Neither links nor clearances
// survive recapture, a physics change, or a new search.
mod search;

pub use crate::collision::{can_stand, can_step};
use crate::{
    collision::{self, Bounds, EYE, centre as floor, through},
    motion::Physics,
    play::movement,
    registry::Registry,
    server::{Fault, Outcome},
    state::{Guard, Player, Point, State},
    world::{Blocks, Grid, Pos, World},
};
pub use plan::plan;
pub(crate) use plan::viewpoints;
use serde::Deserialize;
use serde_json::json;
use std::{cmp::Reverse, collections::BinaryHeap, time::Duration};
use tokio::sync::oneshot;

#[cfg(test)]
const STEP: f64 = 0.212;
const RADIUS: i32 = 48;
const SIDE: usize = (2 * RADIUS + 1) as usize;
const RISE: i32 = 4;
// Keep the capture and expansion budgets independent of elevation.
// A spiral stair can cost more waypoints than its horizontal span.
const MAX_WAYPOINTS: usize = 96;
const MAX_TICKS: usize = 600;
const CELL_BUDGET: usize = SIDE * SIDE * (2 * RISE + 5) as usize;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    Forward,
    Back,
    Left,
    Right,
}

pub fn distance(a: Point, b: Point) -> f64 {
    (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>().sqrt()
}
pub fn center([x, y, z]: Pos) -> Point {
    [x as f64 + 0.5, y as f64, z as f64 + 0.5]
}
pub fn valid([x, y, z]: Pos) -> bool {
    x.unsigned_abs() <= 29999984 && z.unsigned_abs() <= 29999984 && y.unsigned_abs() <= 2048
}

fn loaded(world: &World, [x, y, z]: Point) -> bool {
    [x - 0.3, x + 0.3].into_iter().all(|x| {
        [z - 0.3, z + 0.3].into_iter().all(|z| {
            let p = [x.floor() as i32, y.round() as i32, z.floor() as i32];
            (-1..=1).all(|dy| world.get([p[0], p[1] + dy, p[2]]).is_some())
        })
    })
}

// X and Z name a block column. Y is the surface, including partial blocks.
#[derive(Debug, PartialEq, Clone, Copy, Deserialize, serde::Serialize)]
pub struct Waypoint(i32, f64, i32);

impl From<Pos> for Waypoint {
    fn from([x, y, z]: Pos) -> Self {
        Self(x, f64::from(y), z)
    }
}

impl Waypoint {
    fn cell(self) -> Pos {
        [self.0, self.1.floor() as i32, self.2]
    }

    pub fn valid(self) -> bool {
        valid(self.cell()) && self.1.abs() <= 2048. && (self.1 * 16.).fract() == 0.
    }

    pub fn center(self) -> Point {
        [f64::from(self.0) + 0.5, self.1, f64::from(self.2) + 0.5]
    }
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Destination {
    Point(Waypoint),
    Mark { r#ref: String, mark: String },
}
impl Destination {
    pub fn resolve(&self, p: &Player) -> Outcome<Waypoint> {
        use crate::model::marks::{Mark, Named};
        match self {
            Self::Point(at) => Ok(*at),
            Self::Mark { r#ref, mark } => {
                let owner = crate::scene::read(
                    crate::region::Region {
                        r#ref: Some(r#ref.clone()),
                        ..Default::default()
                    },
                    p,
                )?;
                let at =
                    Named::Name(mark.clone()).resolve(&owner, owner.world_pose(), Mark::pivot)?;
                Ok(at.into())
            }
        }
    }
}

pub struct Route {
    pace: f64,
    pub path: Vec<Waypoint>,
    pub expanded: usize,
    pub ticks: Option<usize>,
}

fn strides(dx: f64, dz: f64, pace: f64) -> impl Iterator<Item = Point> {
    // Do not schedule an extra recenter packet for rounding drift
    // left by a previous segment (especially before a stair).
    let distance = dx.hypot(dz);
    let n = if distance <= collision::EPS {
        0
    } else {
        (distance / pace).ceil() as usize
    };
    let d = n.max(1) as f64;
    std::iter::repeat_n([dx / d, 0., dz / d], n)
}

// Try a single level segment for an exact goal. Use the same strides
// and live collision rule as goto. Any uncertain step falls back to A*.
fn direct(world: &impl Blocks, db: &Registry, mut from: Point, to: Point, pace: f64) -> bool {
    if from[1] != to[1] || !can_stand(world, db, from) {
        return false;
    }
    for delta in strides(to[0] - from[0], to[2] - from[2], pace) {
        let next = std::array::from_fn(|i| from[i] + delta[i]);
        if !can_step(world, db, from, next) {
            return false;
        }
        from = next;
    }
    true
}

#[cfg(test)]
fn search(
    grid: &Grid,
    db: &Registry,
    goal: Waypoint,
    radius: u8,
    expanded: &mut usize,
) -> Outcome<Option<Vec<Waypoint>>> {
    find(grid, db, None, goal, radius, expanded, Physics::default())
}

/// Live captures are centred, expanding windows. A frozen capture has fixed
/// rectangular boundaries and an explicit starting surface.
fn find(
    grid: &Grid,
    db: &Registry,
    from: Option<Waypoint>,
    goal: Waypoint,
    radius: u8,
    expanded: &mut usize,
    physics: Physics,
) -> Outcome<Option<Vec<Waypoint>>> {
    let pace = physics.pace()?;
    let [width, height, depth] = grid.size;
    let area = width * depth;
    let [ox, oy, oz] = grid.origin;
    let [gx, gy, gz] = goal.cell();
    // Four layers include the headroom above a half slab. In a taller capture leave
    // space for the ground and the two extra rows at the apex of a jump.
    let levels = if from.is_some() {
        height.saturating_sub(2)
    } else {
        height.saturating_sub(4).max(1)
    };
    if !(oy + 1..=oy + levels as i32).contains(&gy)
        || !(0..width as i32).contains(&(gx - ox))
        || !(0..depth as i32).contains(&(gz - oz))
    {
        return Err("DESTINATION_OUT_OF_RANGE".into());
    }
    let start = if let Some(from) = from {
        let [x, y, z] = from.cell();
        grid.index([x, y - 1, z])
            .filter(|&i| i < area * levels)
            .ok_or("START_OUT_OF_RANGE")?
    } else {
        area * levels / 2
    };
    let pos = |i: usize| {
        [
            ox + (i % width) as i32,
            oy + 1 + (i / area) as i32,
            oz + (i / width % depth) as i32,
        ]
    };
    let search = search::Search::new(grid, db, levels);
    let pass = |i| search.footing(i).map(|p| p.height);
    let overhead = |i, n| search.overhead(i, n);
    let heuristic = |i: usize| {
        let [x, _, z] = pos(i);
        let dx = x.abs_diff(gx).saturating_sub(radius as u32);
        let dz = z.abs_diff(gz).saturating_sub(radius as u32);
        10 * dx.max(dz) + 4 * dx.min(dz)
    };
    let top = pass(start).ok_or("UNKNOWN_OR_UNSAFE_START")?;
    if from.is_some_and(|p| p.1 != p.1.floor() + f64::from(top) / 16.) {
        return Err("START_HEIGHT".into());
    }
    let end = (gy - oy - 1) as usize * area + (gz - oz) as usize * width + (gx - ox) as usize;
    // Integer inputs name a feet cell. A fractional Y additionally pins
    // the height, so a saved slab waypoint cannot silently turn into air.
    let matches_height = |i| {
        pass(i).is_some_and(|top| {
            goal.1.fract() == 0. || f64::from(gy) + f64::from(top) / 16. == goal.1
        })
    };
    if radius == 0 && !matches_height(end) {
        let facts: [Option<String>; 4] = std::array::from_fn(|level| {
            grid.ids
                .get(end + level * area)
                .and_then(|&id| db.label(id))
        });
        let top = floor(db, grid.ids[end], grid.ids[end + area]);
        let reason = match top {
            _ if facts[..3].iter().any(Option::is_none)
                || top.is_some_and(|h| h > 3) && facts[3].is_none() =>
            {
                "unloaded"
            }
            Some(h) if h >= 0 && (!overhead(end, 2) || h > 3 && !overhead(end, 3)) => "headroom",
            Some(h) if h >= 0 => "height",
            _ => "support",
        };
        return Err(Fault(
            json!({"ok":false,"error":"NO_KNOWN_PATH","at":goal,"reason":reason,
            "source":"client","groundToCeiling":facts}),
        ));
    }
    // One rejected step between two otherwise standable cells. It is
    // evidence about the local transition only, never an instruction
    // to remove a block or proof that this is the only obstruction.
    struct Frontier {
        distance: u32,
        src: usize,
        dst: usize,
        at: usize,
        reason: &'static str,
    }
    let mut frontier: Option<Frontier> = None;
    let mut queue = BinaryHeap::new();
    search.node(start).cost.set(0);
    queue.push(Reverse((heuristic(start), 0, start)));
    while let Some(Reverse((_, cost, i))) = queue.pop() {
        if cost != search.node(i).cost.get() {
            continue;
        }
        let [x, y, z] = pos(i);
        if y == gy
            && x.abs_diff(gx).pow(2) + z.abs_diff(gz).pow(2) <= u32::from(radius).pow(2)
            && matches_height(i)
        {
            let mut j = i;
            let mut path = vec![];
            while j != start {
                let [x, y, z] = pos(j);
                let top = pass(j).ok_or("NO_KNOWN_PATH")?;
                path.push(Waypoint(x, f64::from(y) + f64::from(top) / 16., z));
                j = search.node(j).parent.get() as usize
            }
            path.reverse();
            return Ok(Some(path));
        }
        let (x, level, z) = (i % width, i / area, i / width % depth);
        // Until A* pops an edge, no path through the omitted area can
        // change its answer. Never commit to a detour around unseen cells.
        if from.is_none() && width < SIDE && (x == 0 || z == 0 || x + 1 == width || z + 1 == depth)
        {
            return Ok(None);
        }
        if *expanded >= if from.is_some() { plan::BUDGET } else { 4096 } {
            return Err("SEARCH_LIMIT".into());
        }
        *expanded += 1;
        let current = search.footing(i).ok_or("NO_KNOWN_PATH")?;
        let here = current.height;
        let ramp_down = current.stair;
        for (dx, dz) in [
            (0, -1),
            (-1, 0),
            (1, 0),
            (0, 1),
            (-1, -1),
            (1, -1),
            (-1, 1),
            (1, 1),
        ] {
            let nx = x.wrapping_add_signed(dx);
            let nz = z.wrapping_add_signed(dz);
            if nx >= width || nz >= depth {
                continue;
            }
            let level_base = level * area;
            let j = level_base + nz * width + nx;
            let diagonal = dx != 0 && dz != 0;
            let neighbor = if let Some(p) = search.footing(j) {
                Some((j, p.height, p.stair))
            } else if !diagonal
                && level + 1 < levels
                && let Some(p) = search.footing(j + area)
            {
                Some((j + area, p.height + 16, p.stair))
            } else if !diagonal && level > 0 {
                search
                    .footing(j - area)
                    .map(|p| (j - area, p.height - 16, p.stair))
            } else {
                None
            };
            let Some((next, height, ramp_up)) = neighbor else {
                continue;
            };
            let change = height - here;
            // A reached cell cannot contribute a rejection to the frontier.
            // Skip diagonal side checks when even the cheapest step loses.
            if cost + if diagonal { 14 } else { 10 } >= search.node(next).cost.get() {
                continue;
            }
            if diagonal && (ramp_up || ramp_down) {
                continue;
            }
            let mut reject = |at, reason| {
                if search.node(next).cost.get() != u32::MAX {
                    return;
                }
                let [x, y, z] = pos(next);
                let distance = x.abs_diff(gx) + y.abs_diff(gy) + z.abs_diff(gz);
                if frontier.as_ref().is_none_or(|b| {
                    distance < b.distance || search.node(b.dst).cost.get() != u32::MAX
                }) {
                    frontier = Some(Frontier {
                        distance,
                        src: i,
                        dst: next,
                        at,
                        reason,
                    });
                }
            };
            let weight = if diagonal {
                if change != 0
                    || pass(level_base + nz * width + x) != Some(here)
                    || pass(level_base + z * width + nx) != Some(here)
                {
                    continue;
                }
                14
            } else {
                match change {
                    0 => 10,
                    1..=8 if height <= 3 || overhead(i, 3) => 11,
                    16 | -16 if (change == 16 && ramp_up) || (change == -16 && ramp_down) => {
                        // Test the same tread and the same clearance above
                        // the lower landing in either direction.
                        let (lo, hi, dir) = if change > 0 {
                            (i, next, 1)
                        } else {
                            (next, i, -1)
                        };
                        if !collision::approach(db, grid.ids[hi], dir * dx as i32, dir * dz as i32)
                        {
                            reject(hi, "stairApproach");
                            continue;
                        }
                        if !overhead(lo, 3) {
                            reject(lo + 3 * area, "headroom");
                            continue;
                        }
                        12
                    }
                    9..=16 if ramp_up => continue,
                    -16..=-9 if ramp_down => continue,
                    9..=16 => {
                        if let Some((at, h)) = [(i, 3), (i, 4), (j, 4)]
                            .into_iter()
                            .find(|&(at, h)| !overhead(at, h))
                        {
                            reject(at + h * area, "headroom");
                            continue;
                        }
                        19
                    }
                    -16..=-1 if overhead(j, 2) && (here <= 3 || overhead(j, 3)) => 18,
                    _ => continue,
                }
            };
            let j = next;
            let new = cost + weight;
            if new >= search.node(j).cost.get() {
                continue;
            }
            // A centre test alone can choose a blocked stair or a jump through a
            // low ceiling. Reject this edge while alternatives are still available.
            if change != 0 || ramp_up || ramp_down {
                let centre = |k, top| {
                    let [x, y, z] = pos(k);
                    Waypoint(x, f64::from(y) + f64::from(top) / 16., z).center()
                };
                let a = centre(i, here);
                let b = centre(j, height.rem_euclid(16));
                if if change == 0 {
                    !direct(grid, db, a, b, pace)
                } else {
                    arc(grid, db, a, b, physics).is_none()
                } {
                    continue;
                }
            }
            let node = search.node(j);
            node.parent.set(i as u32);
            node.cost.set(new);
            queue.push(Reverse((new + heuristic(j), new, j)));
        }
    }
    if let Some(edge) = frontier.filter(|f| search.node(f.dst).cost.get() == u32::MAX) {
        let state = grid.ids.get(edge.at).and_then(|&id| db.label(id));
        let reason = if state.is_some() {
            edge.reason
        } else {
            "unloaded"
        };
        return Err(Fault(
            json!({"ok":false,"error":"NO_KNOWN_PATH","source":"client",
            "frontier":{"from":pos(edge.src),"to":pos(edge.dst),"at":grid.pos(edge.at),
            "reason":reason,"state":state}}),
        ));
    }
    Err("NO_KNOWN_PATH".into())
}

// The same window constrains live A* and the handoffs of a frozen walk.
fn window(dy: i32) -> (i32, i32) {
    let rise = dy.abs().max(RISE);
    let height = (2 * rise + 5) as usize;
    (rise, (((CELL_BUDGET / height).isqrt() - 1) / 2) as i32)
}

pub async fn route(
    p: &Player,
    g: u64,
    goal: Waypoint,
    radius: u8,
    wait_ms: Option<u64>,
) -> Outcome<Route> {
    if !goal.valid() || radius > 4 {
        return Err("INVALID_DESTINATION".into());
    }
    if let Some(ms) = wait_ms {
        crate::expect::timeout(Some(ms))?;
    }
    let [gx, gy, gz] = goal.cell();
    let (at, [x, y, z], distance, physics) = {
        let s = p.state();
        s.check(g)?;
        let at = s.position.ok_or("NOT_CONNECTED")?;
        if s.motion.physics.scale != 1. {
            return Err("UNSUPPORTED_SCALE".into());
        }
        let pace = s.motion.physics.pace()?;
        let [x, y, z] = at.map(|v| v.floor() as i32);
        let distance = x.abs_diff(gx).max(z.abs_diff(gz));
        if gy.abs_diff(y) > RADIUS as u32 || distance > RADIUS as u32 {
            return Err("DESTINATION_OUT_OF_RANGE".into());
        }
        if radius == 0
            && self::distance(at, goal.center()) > 1e-5
            && direct(&s.world.nearby(), &p.db, at, goal.center(), pace)
        {
            return Ok(Route {
                path: vec![goal],
                expanded: 0,
                ticks: Some(ticks(at, goal.center(), pace)),
                pace,
            });
        }
        (Some(at), [x, y, z], distance, s.motion.physics)
    };
    // Spend the same bounded number of captured cells on taller
    // routes by shrinking their horizontal radius.
    let (rise, limit) = window(gy - y);
    let height = (2 * rise + 5) as usize;
    if distance > limit as u32 {
        return Err("DESTINATION_OUT_OF_RANGE".into());
    }
    // A login and the local spawn column do not imply that the
    // destination column is here. Wait on this player's packets only.
    if let Some(ms) = wait_ms {
        crate::region::Region::wait_at(p, ms, g, [gx, gy - 1, gz], [1, 3, 1]).await?;
    }
    let mut reach = limit.min(distance as i32 + 4);
    let mut tall = y != gy;
    let mut expanded = 0;
    loop {
        let grid = {
            let s = p.state();
            s.check(g)?;
            if s.position != at {
                return Err("POSITION_CHANGED".into());
            }
            let (below, h) = if tall { (rise + 1, height) } else { (1, 4) };
            let side = (reach * 2 + 1) as usize;
            s.world
                .capture([x - reach, y - below, z - reach], [side, h, side])
        };
        let db = p.db.clone();
        let (route, count) = crate::jobs::compute("SEARCH_FAILED", move || {
            let result = find(&grid, &db, None, goal, radius, &mut expanded, physics);
            (result, expanded)
        })
        .await?;
        expanded = count;
        let s = p.state();
        s.check(g)?;
        if s.position != at {
            return Err("POSITION_CHANGED".into());
        }
        if s.motion.physics != physics {
            return Err("ATTRIBUTES_CHANGED".into());
        }
        match route {
            Ok(Some(mut path)) => {
                let from = at.ok_or("NOT_CONNECTED")?;
                if radius == 0 && path.is_empty() {
                    let center = Waypoint(gx, from[1], gz);
                    if self::distance(from, center.center()) > 1e-5 {
                        path.push(center)
                    }
                }
                let ticks = (path.len() <= MAX_WAYPOINTS)
                    .then(|| preflight(&s.world.nearby(), &p.db, from, &path, physics))
                    .transpose()?;
                return Ok(Route {
                    pace: physics.pace()?,
                    path,
                    expanded,
                    ticks,
                });
            }
            Ok(None) if reach < limit => reach = limit,
            Ok(None) => return Err("SEARCH_LIMIT".into()),
            Err(e) if !tall && e.0["error"] == "NO_KNOWN_PATH" => tall = true,
            Err(e) => return Err(e),
        }
    }
}

async fn step(p: &Player, g: u64, teleport: u64, delta: Point, rotation: [f32; 2]) -> Outcome<()> {
    stride(p, g, teleport, delta, rotation, None).await
}

pub async fn edge(p: &Player, g: u64, anchor: Pos, at: Pos) -> Outcome<()> {
    let mut origin = center(anchor);
    origin[1] += 1.;
    let dx = f64::from(at[0] - anchor[0]);
    let dz = f64::from(at[2] - anchor[2]);
    let goal = [origin[0] + dx * 0.65, origin[1], origin[2] + dz * 0.65];
    let (from, teleport, pace) = {
        let s = p.state();
        s.check(g)?;
        let from = s.position.ok_or("NOT_CONNECTED")?;
        if s.flight.is_some() || s.motion.active() {
            return Err("LANDING".into());
        }
        if s.motion.physics.scale != 1.
            || s.motion.flying
            || s.mode == 3
            || (distance(origin, from) > 0.18 && distance(goal, from) > 1e-5)
            || !collision::ledge(&s.world.nearby(), &p.db, from, goal, anchor)
        {
            return Err("UNSAFE_LEDGE".into());
        }
        (from, s.teleport, s.motion.physics.pace()?)
    };
    let side = [origin[0] + dx * 0.5, origin[1] - 0.5, origin[2] + dz * 0.5];
    let look = crate::aim::rotation([goal[0], goal[1] + EYE, goal[2]], side);
    for delta in strides(goal[0] - from[0], goal[2] - from[2], pace) {
        stride(p, g, teleport, delta, look, Some(anchor)).await?;
    }
    Ok(())
}

async fn stride(
    p: &Player,
    g: u64,
    teleport: u64,
    delta: Point,
    rotation: [f32; 2],
    anchor: Option<Pos>,
) -> Outcome<()> {
    let (from, to, ground) = p
        .until(Duration::from_secs(2), |s| {
            s.check(g)?;
            if s.teleport != teleport {
                return Err("POSITION_CORRECTED");
            }
            if s.flight.is_some() || s.motion.active() {
                return Err("LANDING");
            }
            if s.last_motion == Some(s.tick) {
                return Ok(None);
            }
            let from = s.position.ok_or("NOT_CONNECTED")?;
            let to = std::array::from_fn(|i| from[i] + delta[i]);
            if from != to && s.motion.physics.scale != 1. {
                return Err("UNSUPPORTED_SCALE");
            }
            if from != to && !s.motion.physics.permits_stride(from, to) {
                return Err("ATTRIBUTES_CHANGED");
            }
            let ground = collision::stride(&s.world.nearby(), &p.db, from, to, anchor);
            if to != from && !ground {
                if !loaded(&s.world, to) {
                    return Ok(None);
                }
                return Err("BLOCKED_OR_UNKNOWN");
            }
            Ok(Some((from, to, ground)))
        })
        .await?;
    let b = movement(&p.db, to, rotation, ground)?;
    p.guarded(
        g,
        b,
        Guard::Motion {
            anchor,
            teleport,
            from,
            to,
            rotation,
        },
    )
    .await?;
    Ok(())
}

pub async fn walk(p: &Player, g: u64, direction: Direction, ms: u16) -> Outcome<()> {
    let (rotation, teleport) = ready(p, g).await?;
    let offset = match direction {
        Direction::Forward => 0.,
        Direction::Back => 180.,
        Direction::Left => -90.,
        Direction::Right => 90.,
    };
    let yaw = (f64::from(rotation[0]) + offset).to_radians();
    let pace = p.state().motion.physics.pace()?;
    let delta = [-pace * yaw.sin(), 0., pace * yaw.cos()];
    for _ in 0..ms.div_ceil(50) {
        step(p, g, teleport, delta, rotation).await?
    }
    Ok(())
}

// One jump (or one step down) is an indivisible motion. Once airborne the
// socket task owns the rest of the landing, even if the caller cancels a
// longer route. A correction or a changed obstacle supersedes prediction.
pub struct Flight {
    points: Vec<Point>,
    physics: Physics,
    grounded_steps: bool,
    rotation: [f32; 2],
    next: usize,
    done: oneshot::Sender<Result<(), &'static str>>,
}

fn is_step(from: Point, to: Point, physics: Physics) -> bool {
    let rise = to[1] - from[1];
    rise > 0. && rise <= f64::from(physics.step.min(1.)) + collision::EPS
}

const MAX_FLIGHT: usize = 32;

fn trajectory(from: Point, to: Point, physics: Physics) -> Vec<Point> {
    let length = (to[0] - from[0]).hypot(to[2] - from[2]);
    let (steps, limit) = if length <= collision::EPS {
        (1, 1.)
    } else {
        let Ok(pace) = physics.pace() else {
            return vec![];
        };
        let steps = ticks(from, to, pace);
        if steps > MAX_FLIGHT {
            return vec![];
        }
        (steps, pace / length)
    };
    if is_step(from, to, physics) {
        // Vanilla can step onto a half slab without jumping. Lift when
        // the front of the 0.6-wide body first overlaps the next cell.
        return (1..=steps)
            .map(|i| {
                let mut at =
                    std::array::from_fn(|j| from[j] + (to[j] - from[j]) * i as f64 / steps as f64);
                at[1] = if (i as f64 / steps as f64) * length
                    <= 0.5 - collision::WIDTH + collision::EPS
                {
                    from[1]
                } else {
                    to[1]
                };
                at
            })
            .collect();
    }
    let up = to[1] >= from[1];
    let mut points = Vec::with_capacity(12);
    let mut y = from[1];
    let mut vy = if up { f64::from(physics.jump) } else { 0. };
    // Bound a voluntary arc below the actor's two second delivery fence.
    // Unknown headroom or no safe landing within budget rejects the edge.
    if physics.gravity <= 0. || (up && vy <= 0.) || physics.bounce > 0. {
        return vec![];
    }
    let drag = physics.vertical();
    let mut progress = 0_f64;
    for i in 1..=MAX_FLIGHT {
        progress = if up {
            // Until the feet clear the ledge keep the entire bounding
            // box on the starting side of the block boundary.
            (progress + limit.min(if i <= 2 { 0.09 } else { 0.164 })).min(1.)
        } else {
            (i as f64 / steps as f64).min(1.)
        };
        // Depart the previous support when the trailing edge reaches
        // the boundary. A slowed descent can take more than five ticks.
        if up || progress >= 0.5 + collision::WIDTH - collision::EPS {
            y += vy;
            vy = (vy - physics.gravity) * drag;
            if vy.abs() < 0.003 {
                vy = 0.;
            }
        }
        let mut point = std::array::from_fn(|j| from[j] + (to[j] - from[j]) * progress);
        point[1] = y;
        if y <= to[1] && vy < 0. {
            if progress < 1. && from != to {
                return vec![];
            }
            points.push(to);
            return points;
        }
        points.push(point);
    }
    vec![]
}

fn clear_body(world: &impl Blocks, db: &Registry, feet: Point) -> bool {
    Bounds::body(feet).clear(world, db)
}

// A voluntary tread transition follows the current walking pace. Select the
// actual contact at each footprint and also clear the higher end of the
// vertical segment before taking it. Never "jump" through a bad approach.
fn treads(
    world: &impl Blocks,
    db: &Registry,
    from: Point,
    to: Point,
    physics: Physics,
) -> Option<Vec<Point>> {
    let steps = ticks(from, to, physics.pace().ok()?);
    if !(1..=MAX_FLIGHT).contains(&steps) {
        return None;
    }
    let base = from[1].min(to[1]);
    let mut points = Vec::with_capacity(steps);
    let mut prev = from;
    for i in 1..=steps {
        let mut next: Point =
            std::array::from_fn(|j| from[j] + (to[j] - from[j]) * i as f64 / steps as f64);
        let y = [base, base + 0.5, base + 1.].into_iter().find(|&y| {
            next[1] = y;
            (y - prev[1]).abs() <= 0.500001 && can_stand(world, db, next)
        })?;
        let mut high = prev;
        high[1] = prev[1].max(y);
        let horizontal = [next[0] - prev[0], 0., next[2] - prev[2]];
        if !Bounds::body(high).swept(horizontal).clear(world, db) {
            return None;
        }
        points.push(next);
        prev = next;
    }
    ((prev[1] - to[1]).abs() < collision::EPS).then_some(points)
}

fn clear_transition(world: &impl Blocks, db: &Registry, from: Point, to: Point) -> bool {
    // Rise then traverse, or traverse then descend. Each vertical move
    // may span more than one body with a boosted jump attribute.
    let mut high = from;
    high[1] = from[1].max(to[1]);
    let delta = [to[0] - from[0], 0., to[2] - from[2]];
    if !Bounds::body(high).swept(delta).clear(world, db) {
        return false;
    }
    if (to[1] - from[1]).abs() <= crate::collision::HEIGHT {
        return clear_body(world, db, to);
    }
    let foot = if from[1] < to[1] { from } else { to };
    Bounds::body(foot)
        .swept([0., high[1] - foot[1], 0.])
        .clear(world, db)
}

fn arc(
    world: &impl Blocks,
    db: &Registry,
    from: Point,
    to: Point,
    physics: Physics,
) -> Option<(Vec<Point>, bool)> {
    if !can_stand(world, db, from) || !can_stand(world, db, to) {
        return None;
    }
    let high = if to[1] > from[1] { to } else { from };
    let stairs = (to[1] - from[1]).abs() > 0.500001
        && world
            .get([
                high[0].floor() as i32,
                high[1].floor() as i32 - 1,
                high[2].floor() as i32,
            ])
            .is_some_and(|id| collision::stepped(db, id));
    if stairs {
        if to[1] > from[1] && physics.step < 0.5 {
            return None;
        }
        return treads(world, db, from, to, physics).map(|p| (p, true));
    }
    let points = trajectory(from, to, physics);
    if points.is_empty() {
        return None;
    }
    let grounded = is_step(from, to, physics);
    let mut prev = from;
    for &at in &points {
        if !clear_transition(world, db, prev, at) || grounded && !can_stand(world, db, at) {
            return None;
        }
        prev = at;
    }
    (prev == to).then_some((points, grounded))
}

fn ticks(from: Point, to: Point, pace: f64) -> usize {
    strides(to[0] - from[0], to[2] - from[2], pace).count()
}

// A* considers centres. Before walking even the first segment, verify
// the same swept steps used for delivery against current world data.
// Long plans are for inspection only. They are never sent as one goto.
fn preflight(
    world: &impl Blocks,
    db: &Registry,
    from: Point,
    path: &[Waypoint],
    physics: Physics,
) -> Outcome<usize> {
    walk_cost(world, db, from, path, physics, |_| {})
}
fn walk_cost(
    world: &impl Blocks,
    db: &Registry,
    mut from: Point,
    path: &[Waypoint],
    physics: Physics,
    mut record: impl FnMut(usize),
) -> Outcome<usize> {
    let pace = physics.pace()?;
    let mut duration = 0;
    for (i, &goal) in path.iter().enumerate() {
        let to = goal.center();
        let blocked = || {
            Fault(
                json!({"ok":false,"error":"NO_KNOWN_PATH","reason":"bodyClearance","source":"client",
            "step":i,"from":from,"at":goal}),
            )
        };
        if (to[1] - from[1]).abs() > 0.01 {
            let aligned = [from[0].floor() + 0.5, from[1], from[2].floor() + 0.5];
            if !direct(world, db, from, aligned, pace) {
                return Err(blocked());
            }
            let (points, _) = arc(world, db, aligned, to, physics).ok_or_else(blocked)?;
            duration += ticks(from, aligned, pace) + points.len();
        } else {
            if !direct(world, db, from, to, pace) {
                return Err(blocked());
            }
            duration += ticks(from, to, pace);
        }
        record(duration);
        from = to;
    }
    Ok(duration)
}
impl Flight {
    pub fn interrupt(self) {
        let _ = self.done.send(Err("VELOCITY_INTERRUPTED"));
    }
    pub fn packet(s: &mut State, db: &Registry) -> std::io::Result<Option<Vec<u8>>> {
        let Some(f) = &s.flight else { return Ok(None) };
        let current = s.motion.physics;
        if current.scale != 1.
            || current.jump != f.physics.jump
            || current.gravity != f.physics.gravity
            || current.air_drag != f.physics.air_drag
            || current.pace() != f.physics.pace()
            || current.step != f.physics.step
            || current.bounce != f.physics.bounce
        {
            if let Some(f) = s.flight.take() {
                let _ = f.done.send(Err("ATTRIBUTES_CHANGED"));
                s.motion.check_floor = true;
            }
            return Ok(None);
        }
        if f.next == 0 && f.done.is_closed() {
            s.flight = None;
            return Ok(None);
        }
        if s.last_motion == Some(s.tick) {
            return Ok(None);
        }
        let at = f.points[f.next];
        let world = s.world.nearby();
        let ground = can_stand(&world, db, at);
        if !s
            .position
            .is_some_and(|from| clear_transition(&world, db, from, at))
            || (!ground && (f.grounded_steps || f.next + 1 == f.points.len()))
        {
            if let Some(f) = s.flight.take() {
                let _ = f.done.send(Err("TERRAIN_CHANGED"));
                s.motion.check_floor = true;
            }
            return Ok(None);
        }
        movement(db, at, f.rotation, ground).map(Some)
    }
    pub fn sent(s: &mut State) {
        let Some(mut f) = s.flight.take() else { return };
        s.position = Some(f.points[f.next]);
        s.estimated = true;
        s.rotation = f.rotation;
        s.last_motion = Some(s.tick);
        s.last_write = Some(s.tick);
        f.next += 1;
        if f.next == f.points.len() {
            let _ = f.done.send(Ok(()));
        } else {
            s.flight = Some(f)
        }
    }
}

async fn launch(
    p: &Player,
    g: u64,
    teleport: u64,
    target: Option<Point>,
    rotation: [f32; 2],
) -> Outcome<()> {
    let (done, rx) = oneshot::channel();
    {
        let mut s = p.state();
        s.check(g)?;
        let from = s.position.ok_or("NOT_CONNECTED")?;
        if s.motion.physics.scale != 1. {
            return Err("UNSUPPORTED_SCALE".into());
        }
        if s.teleport != teleport || !can_stand(&s.world.nearby(), &p.db, from) {
            return Err("POSITION_CORRECTED".into());
        }
        if s.flight.is_some() || s.motion.active() {
            return Err("LANDING".into());
        }
        let to = target.unwrap_or(from);
        let (points, grounded_steps) = arc(&s.world.nearby(), &p.db, from, to, s.motion.physics)
            .ok_or("BLOCKED_OR_UNKNOWN")?;
        s.flight = Some(Flight {
            physics: s.motion.physics,
            points,
            grounded_steps,
            rotation,
            next: 0,
            done,
        });
    }
    tokio::time::timeout(Duration::from_secs(2), rx)
        .await
        .map_err(|_| "DELIVERY_UNCERTAIN")?
        .map_err(|_| "POSITION_CORRECTED")??;
    Ok(())
}

pub async fn jump(p: &Player, g: u64) -> Outcome<()> {
    let (rotation, teleport) = ready(p, g).await?;
    launch(p, g, teleport, None, rotation).await
}

async fn ready(p: &Player, g: u64) -> Outcome<([f32; 2], u64)> {
    Ok(p.until(Duration::from_secs(3), |s| {
        s.check(g)?;
        let at = s.position.ok_or("NOT_CONNECTED")?;
        if s.motion.active() {
            return Ok(None);
        }
        if !loaded(&s.world, at) {
            return Ok(None);
        }
        if !can_stand(&s.world.nearby(), &p.db, at) {
            return Err("UNSAFE_START");
        }
        Ok(Some((s.rotation, s.teleport)))
    })
    .await?)
}

pub async fn goto(p: &Player, g: u64, at: Waypoint, radius: u8) -> Outcome<()> {
    let (_, teleport) = ready(p, g).await?;
    let plan = route(p, g, at, radius, (radius == 0).then_some(1500)).await?;
    if plan.ticks.is_none_or(|t| t > MAX_TICKS) {
        return Err(Fault(json!({"ok":false,"error":"ROUTE_TOO_LONG",
            "steps":plan.path.len(),"ticks":plan.ticks,"maxSteps":MAX_WAYPOINTS,"maxTicks":MAX_TICKS})));
    }
    for target in plan.path {
        let [x, y, z] = p.state().position.ok_or("NOT_CONNECTED")?;
        let [tx, ty, tz] = target.center();
        let (dx, dz) = (tx - x, tz - z);
        let yaw = (-dx).atan2(dz).to_degrees() as f32;
        if (ty - y).abs() > 0.01 {
            let cx = x.floor() + 0.5 - x;
            let cz = z.floor() + 0.5 - z;
            for delta in strides(cx, cz, plan.pace) {
                step(p, g, teleport, delta, [yaw, 0.]).await?;
            }
            launch(p, g, teleport, Some([tx, ty, tz]), [yaw, 0.]).await?;
            continue;
        }
        for delta in strides(dx, dz, plan.pace) {
            step(p, g, teleport, delta, [yaw, 0.]).await?;
        }
    }
    Ok(())
}

pub async fn turn(p: &Player, g: u64, rotation: [f32; 2], teleport: u64) -> Outcome<()> {
    step(p, g, teleport, [0.; 3], rotation).await
}

pub async fn look(p: &Player, g: u64, at: Pos, offset: Point) -> Outcome<()> {
    let (mut from, teleport, eye) = {
        let s = p.state();
        (
            s.position.ok_or("NOT_CONNECTED")?,
            s.teleport,
            s.motion.physics.eye(),
        )
    };
    from[1] += eye;
    let to = std::array::from_fn(|k| f64::from(at[k]) + 0.5 + offset[k]);
    turn(p, g, crate::aim::rotation(from, to), teleport).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::UNKNOWN;
    const AREA: usize = SIDE * SIDE;

    fn flat(db: &Registry) -> World {
        let mut world = World::new(db.states);
        world.reset(0, 16).unwrap();
        // One air section with a singleton biome at chunk (0,0).
        let mut column = vec![0; 9];
        column.extend([8, 0, 0, 0, 0, 0, 0, 0, 1]);
        world
            .load(&mut crate::wire::Input(&column), 779, [0, 0])
            .unwrap();
        for x in 0..16 {
            for z in 0..16 {
                world.update([x, 0, z], 1);
            }
        }
        world
    }

    #[test]
    fn measured_treads_have_directional_contact_and_full_head_clearance() {
        let db = Registry::load("26.3").unwrap();
        let mut world = flat(&db);
        let id = |shape: &str, wet| {
            crate::model::state(
                &db,
                &format!("smooth_sandstone_stairs[facing=east,shape={shape},waterlogged={wet}]"),
            )
            .unwrap()
        };
        let a = [6.5, 1., 7.5];
        let b = [7.5, 2., 7.5];
        for variant in ["straight", "outer_right", "outer_left"] {
            let block = id(variant, false);
            world.update([7, 1, 7], block);
            assert!(collision::approach(&db, block, 1, 0));
            assert!(!collision::approach(&db, block, -1, 0));
            assert_eq!(
                treads(&world, &db, a, b, Physics::default())
                    .unwrap()
                    .iter()
                    .map(|p| p[1])
                    .collect::<Vec<_>>(),
                [1., 1.5, 1.5, 2., 2.]
            );
            assert_eq!(
                treads(&world, &db, b, a, Physics::default())
                    .unwrap()
                    .iter()
                    .map(|p| p[1])
                    .collect::<Vec<_>>(),
                [2., 1.5, 1.5, 1., 1.]
            );
            let low = Waypoint(6, 1., 7);
            let high = Waypoint(7, 2., 7);
            let open = |world: &World, from, to| {
                let grid = world.capture([6, 0, 7], [2, 5, 1]);
                find(&grid, &db, Some(from), to, 0, &mut 0, Physics::default())
                    .is_ok_and(|v| v == Some(vec![to]))
            };
            world.update([6, 4, 7], 1);
            world.update([7, 4, 7], 1);
            assert!(open(&world, low, high) && open(&world, high, low));
            world.update([6, 3, 7], 1);
            assert!(!open(&world, low, high) && !open(&world, high, low));
            assert!(treads(&world, &db, a, b, Physics::default()).is_none());
            world.update([6, 3, 7], 0);
            world.update([7, 1, 7], id(variant, true));
            assert!(treads(&world, &db, a, b, Physics::default()).is_none());
        }
        let inner = id("inner_right", false);
        assert!(!collision::approach(&db, inner, 1, 0));
        world.update([7, 1, 7], inner);
        assert!(treads(&world, &db, a, b, Physics::default()).is_none());
        assert!(!clear_body(&world, &db, [15.8, 1., 7.5]));
    }

    #[test]
    fn slow_walk_uses_the_same_cap_for_flat_stairs_and_slabs() {
        let db = Registry::load("26.3").unwrap();
        let mut world = flat(&db);
        let from = [4.5, 1., 4.5];
        let normal = Physics::default();
        let slow = Physics {
            movement_speed: 0.05,
            ..normal
        };
        let stopped = Physics {
            movement_speed: 0.,
            ..normal
        };
        let path = [Waypoint(8, 1., 4)];
        assert_eq!(preflight(&world, &db, from, &path, normal).unwrap(), 19);
        assert_eq!(preflight(&world, &db, from, &path, slow).unwrap(), 38);
        assert!(preflight(&world, &db, from, &path, stopped).is_err());
        assert!(!slow.permits_stride(from, [4.7, 1., 4.5]));
        assert!(arc(&world, &db, from, from, stopped).is_some());
        for (block, y) in [
            ("oak_stairs[facing=east]", 2.),
            ("quartz_slab[type=bottom]", 1.5),
        ] {
            world.update([5, 1, 4], crate::model::state(&db, block).unwrap());
            let up = [5.5, y, 4.5];
            for (a, b) in [(from, up), (up, from)] {
                let (points, _) = arc(&world, &db, a, b, slow).unwrap();
                assert!(points.len() >= 10);
                let mut prev = a;
                for hit in points {
                    assert!(slow.permits_stride(prev, hit));
                    prev = hit;
                }
                assert_eq!(prev, b);
                assert!(arc(&world, &db, a, b, stopped).is_none());
            }
        }
    }

    #[test]
    fn level_route_checks_body_support_coverage_and_real_stride_count() {
        let db = Registry::load("26.4.1").unwrap();
        let mut world = flat(&db);
        let from = [0.5, 1., 0.5];
        let to = [6.5, 1., 4.5];
        assert!(direct(&world, &db, from, to, STEP));
        assert!(direct(&world, &db, to, from, STEP));
        assert_eq!(strides(0., 0., STEP).count(), 0);
        assert_eq!(strides(1e-14, -3e-15, STEP).count(), 0);
        assert_eq!(strides(6., 4., STEP).count(), 35);
        assert!(strides(6., 4., STEP).all(|[x, _, z]| x.hypot(z) <= STEP));
        assert!(!direct(&world, &db, from, [6.5, 2., 4.5], STEP));
        assert!(!direct(&world, &db, from, [16.5, 1., 0.5], STEP));
        for (pos, id) in [([3, 0, 2], 0), ([3, 1, 2], 1), ([3, 2, 2], 1)] {
            let old = world.update(pos, id).unwrap();
            assert!(!direct(&world, &db, from, to, STEP));
            world.update(pos, old);
        }
    }

    #[test]
    fn only_a_checked_edge_can_extend_over_a_gap_and_retreat() {
        let db = Registry::load("26.3").unwrap();
        let mut world = flat(&db);
        let anchor = [3, 0, 3];
        let a = [3.5, 1., 3.5];
        let b = [4.15, 1., 3.5];
        world.update([4, 0, 3], 0);
        assert!(collision::ledge(&world, &db, a, b, anchor));
        assert!(can_stand(&world, &db, b));
        assert!(!can_step(&world, &db, a, b));
        assert!(direct(&world, &db, b, a, STEP));
        assert!(!collision::ledge(&world, &db, a, [4.18, 1., 3.5], anchor));
        assert!(!collision::ledge(&world, &db, a, [4.1, 1., 4.1], anchor));
        world.update([4, 2, 3], 1);
        assert!(!collision::ledge(&world, &db, a, b, anchor));
        assert!(!collision::ledge(
            &world,
            &db,
            [15.5, 1., 3.5],
            [16.15, 1., 3.5],
            [15, 0, 3]
        ));
        world.update([4, 2, 3], 0);
        world.update(anchor, 0);
        assert!(!collision::ledge(&world, &db, a, b, anchor));
    }

    #[test]
    fn a_new_corner_can_block_motion_between_two_clear_endpoints() {
        let db = Registry::load("26.4.1").unwrap();
        let mut world = flat(&db);
        let from = [0.69, 1., 1.18];
        let to = [0.81, 1., 1.31];
        assert!(direct(&world, &db, from, to, STEP));
        world.update([1, 1, 0], 1);
        assert!(can_stand(&world, &db, from) && can_stand(&world, &db, to));
        assert!(!can_step(&world, &db, from, to));
        assert!(!can_step(&world, &db, to, from));
        assert!(!direct(&world, &db, from, to, STEP));
    }

    #[test]
    fn short_search_agrees_with_full_search_on_128_obstacle_fields() {
        let db = Registry::load("26.4.1").unwrap();
        let mut seed = 75331u32;
        let mut answers = 0;
        let mut widened = 0;
        for _ in 0..128 {
            let mut field = Grid {
                origin: [-48, 0, -48],
                size: [SIDE, 4, SIDE],
                ids: vec![0; 4 * AREA],
            };
            field.ids[..AREA].fill(1);
            for z in -12..=12 {
                for x in -12..=12 {
                    if (x == 0 && z == 0) || (x == 8 && z == 6) {
                        continue;
                    }
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let index = (48 + z) as usize * SIDE + (48 + x) as usize;
                    match seed >> 28 {
                        0..=2 => field.ids[index + AREA] = 1,
                        3 => field.ids[index] = UNKNOWN,
                        _ => (),
                    }
                }
            }
            let mut short = Grid {
                origin: [-12, 0, -12],
                size: [25, 4, 25],
                ids: Vec::new(),
            };
            for y in 0..4 {
                for z in 36..=60 {
                    let offset = y * AREA + z * SIDE + 36;
                    short.ids.extend_from_slice(&field.ids[offset..offset + 25]);
                }
            }
            let goal = Waypoint(8, 1., 6);
            let full = search(&field, &db, goal, 0, &mut 0);
            match search(&short, &db, goal, 0, &mut 0) {
                Ok(None) => widened += 1,
                Ok(Some(route)) => {
                    answers += 1;
                    assert_eq!(route, full.unwrap().unwrap());
                }
                Err(e) => assert_eq!(e.0, full.unwrap_err().0),
            }
        }
        assert!(answers > 0 && widened > 0);
    }

    #[test]
    fn widen_on_the_first_edge_and_keep_the_same_expansion_budget() {
        let db = Registry::load("26.4.1").unwrap();
        let scene = |side: usize| {
            let mut ids = vec![0; side * side * 4];
            ids[..side * side].fill(1);
            let d = (side / 2) as i32;
            for z in -6..=6 {
                ids[side * side + (z + d) as usize * side + d as usize + 1] = 1;
            }
            Grid {
                origin: [-d, 0, -d],
                size: [side, 4, side],
                ids,
            }
        };
        let mut count = 0;
        let goal = Waypoint(2, 1., 0);
        let short = scene(13);
        assert!(search(&short, &db, goal, 0, &mut count).unwrap().is_none());
        let initial = count;
        assert!(initial > 0);
        let full = scene(SIDE);
        let path = search(&full, &db, goal, 0, &mut count).unwrap().unwrap();
        assert!(path.iter().any(|p| p.2.abs() >= 7));
        assert!(count > initial);
        assert_eq!(
            search(&full, &db, goal, 0, &mut 4096).unwrap_err().0["error"],
            "SEARCH_LIMIT"
        );
    }
    #[test]
    fn dry_slab_and_carpet_paths_keep_fractional_y_and_check_headroom() {
        let db = Registry::load("26.4.1").unwrap();
        let slab = db.blocks.iter().find(|b| b.name == "oak_slab").unwrap();
        let carpet = db.blocks.iter().find(|b| b.name == "white_carpet").unwrap();
        let mut grid = Grid {
            origin: [-48, -61, -48],
            size: [SIDE, 4, SIDE],
            ids: vec![0; 4 * AREA],
        };
        let middle = AREA / 2;
        grid.ids[middle..=middle + 2].fill(1);
        grid.ids[middle + 1 + AREA] = slab.default;
        grid.ids[middle + 2 + AREA] = carpet.default;
        let target = Waypoint(2, -60., 0);
        assert!(search(&grid, &db, Waypoint(2, -59.9375, 0), 0, &mut 0).is_ok());
        assert!(search(&grid, &db, Waypoint(2, -59.5, 0), 0, &mut 0).is_err());
        assert!(!Waypoint(2, -59.9, 0).valid());
        assert_eq!(
            search(&grid, &db, target, 0, &mut 0).unwrap().unwrap(),
            [Waypoint(1, -59.5, 0), Waypoint(2, -59.9375, 0)]
        );
        for id in [1, UNKNOWN] {
            grid.ids[middle + 1 + 3 * AREA] = id;
            assert!(search(&grid, &db, target, 0, &mut 0).is_err());
        }
        grid.ids[middle + 1 + 3 * AREA] = 0;
        grid.ids[middle + 1 + AREA] = slab.default - 1;
        assert!(
            db.label(slab.default - 1)
                .unwrap()
                .contains("waterlogged=true")
        );
        assert!(search(&grid, &db, target, 0, &mut 0).is_err());
        let approach = trajectory([0.5, 1., 0.5], [1.5, 1.5, 0.5], Physics::default());
        assert_eq!(approach.len(), 5);
        assert_eq!(approach[0], [0.7, 1., 0.5]);
        assert!(approach[1..].iter().all(|p| p[1] == 1.5));
    }

    #[test]
    fn jump_envelope_and_headroom_follow_attributes() {
        let db = Registry::load("26.4.1").unwrap();
        let mut world = flat(&db);
        let at = [4.5, 1., 4.5];
        let normal = Physics::default();
        let low = Physics {
            gravity: 0.04,
            ..normal
        };
        assert_eq!(arc(&world, &db, at, at, normal).unwrap().0.len(), 12);
        assert!(arc(&world, &db, at, at, low).unwrap().0.len() > 18);
        for physics in [
            Physics { jump: 0., ..normal },
            Physics {
                gravity: 0.,
                ..normal
            },
        ] {
            assert!(arc(&world, &db, at, at, physics).is_none());
        }
        world.update([4, 5, 4], 1);
        assert!(arc(&world, &db, at, at, normal).is_some());
        // The lower gravity leaves ~0.032 blocks under a full ceiling
        // four blocks above the feet. A top slab one cell down blocks it.
        assert!(arc(&world, &db, at, at, low).is_some());
        let slab = crate::model::state(&db, "oak_slab[type=top]").unwrap();
        world.update([4, 4, 4], slab);
        assert!(arc(&world, &db, at, at, low).is_none());
        assert!(!clear_transition(&world, &db, at, [4.5, 7., 4.5]));
        let raised = [5.5, 2., 4.5];
        world.update([5, 1, 4], 1);
        let taller = Physics { step: 1., ..normal };
        assert_eq!(arc(&world, &db, at, raised, taller).unwrap().0.len(), 5);
    }

    #[test]
    fn one_block_rise_requires_headroom_and_has_a_bounded_arc() {
        let db = Registry::load("1.21.9").unwrap();
        let mut grid = Grid {
            origin: [-48, 0, -48],
            size: [SIDE, 7, SIDE],
            ids: vec![0; 7 * AREA],
        };
        let start = AREA + AREA / 2;
        grid.ids[start] = 1;
        grid.ids[start + 1 + AREA] = 1;
        let target = Waypoint(1, 3., 0);
        assert_eq!(
            search(&grid, &db, target, 0, &mut 0).unwrap().unwrap(),
            [Waypoint(1, 3., 0)]
        );
        grid.ids[start + AREA * 4] = 1;
        assert!(search(&grid, &db, target, 0, &mut 0).is_err());
        grid.ids[start + AREA * 4] = 0;
        grid.ids[start + 1 + AREA] = 0;
        grid.ids[start + 1 - AREA] = 1;
        assert_eq!(
            search(&grid, &db, Waypoint(1, 1., 0), 0, &mut 0)
                .unwrap()
                .unwrap(),
            [Waypoint(1, 1., 0)]
        );
        let from = [0.5, 2., 0.5];
        for (to, n) in [([1.5, 3., 0.5], 9), (from, 12), ([1.5, 1., 0.5], 9)] {
            let points = trajectory(from, to, Physics::default());
            assert_eq!(points.len(), n);
            assert_eq!(points.last(), Some(&to));
            let mut last = from;
            for point in points {
                assert!((point[0] - last[0]).abs() <= STEP);
                assert!(point[1] < 3.26);
                if to[1] > 2. && point[0] > 0.7 {
                    assert!(point[1] >= 3.)
                }
                if to[1] < 2. && point[1] < 2. {
                    assert!(point[0] >= 1.3)
                }
                last = point;
            }
        }
    }
    #[test]
    fn loaded_paths_only_and_no_corner_cutting() {
        let db = Registry::load("26.4.1").unwrap();
        let mut grid = Grid {
            origin: [-48, 0, -48],
            size: [SIDE, 3, SIDE],
            ids: vec![0; SIDE * SIDE * 3],
        };
        grid.ids[..SIDE * SIDE].fill(1);
        let target = Waypoint(2, 1., 2);
        let path = search(&grid, &db, target, 0, &mut 0).unwrap().unwrap();
        assert_eq!(path, [Waypoint(1, 1., 1), Waypoint(2, 1., 2)]);
        let middle = SIDE * SIDE / 2;
        grid.ids[middle + 1] = UNKNOWN;
        assert_ne!(
            search(&grid, &db, target, 0, &mut 0).unwrap().unwrap()[0],
            Waypoint(1, 1., 1)
        );
        for i in [middle + SIDE, middle - 1, middle - SIDE] {
            grid.ids[i] = UNKNOWN
        }
        assert!(search(&grid, &db, target, 0, &mut 0).is_err());
    }
}

//! Conservative walking, flat steps and jumps. A path is a proposal. Check the current
//! collision geometry again before every packet, including diagonal corners.
use crate::{
    play::movement,
    registry::Registry,
    server::Outcome,
    state::{Guard, Player, Point, State},
    world::{Grid, Pos, UNKNOWN, World},
};
use serde::Deserialize;
use std::{cmp::Reverse, collections::BinaryHeap, time::Duration};
use tokio::sync::oneshot;

const STEP: f64 = 0.212;
const RADIUS: i32 = 48;
const SIDE: usize = (2 * RADIUS + 1) as usize;
const RISE: i32 = 4;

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

fn through(db: &Registry, id: u16) -> bool {
    db.block(id).is_some_and(|b| b.through)
}

// Height relative to the feet cell in sixteenths. The neighboring
// column may be lower while a player's box straddles the step.
fn floor(db: &Registry, ground: u16, feet: u16) -> Option<i8> {
    let block = db.block(feet)?;
    let support = || db.block(ground).map_or(0, |b| b.floor(ground));
    if block.through {
        let below = support();
        return (below > 0).then_some(below as i8 - 16);
    }
    let h = block.floor(feet);
    // Carpet must rest on solid support. A floating slab is solid itself.
    (h > 0 && (h != 1 || support() == 16)).then_some(h as i8)
}

pub fn can_stand(world: &World, db: &Registry, at: Point) -> bool {
    can_step(world, db, at, at)
}

// For horizontal motion cover the swept box, including both ways around
// a diagonal corner. Support must still touch the final footprint.
pub fn can_step(world: &World, db: &Registry, from: Point, [x, y, z]: Point) -> bool {
    let span = |a: f64, b: f64| {
        (a.min(b) - 0.299999).floor() as i32..=(a.max(b) + 0.299999).floor() as i32
    };
    let height = y * 16.;
    if (height - height.round()).abs() > 1e-5 {
        return false;
    }
    let y = height.round() as i32;
    let offset = y.rem_euclid(16) as i8;
    let y = y.div_euclid(16);
    let mut supported = false;
    let end_x = span(x, x);
    let end_z = span(z, z);
    for bx in span(from[0], x) {
        for bz in span(from[2], z) {
            let at = |h| world.get([bx, h, bz]).unwrap_or(UNKNOWN);
            let Some(top) = floor(db, at(y - 1), at(y)) else {
                return false;
            };
            if !(0..=8).contains(&(offset - top))
                || !through(db, at(y + 1))
                || (offset > 3 && !through(db, at(y + 2)))
            {
                return false;
            }
            supported |= top == offset && end_x.contains(&bx) && end_z.contains(&bz);
        }
    }
    supported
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

pub struct Route {
    pub path: Vec<Waypoint>,
    pub expanded: usize,
}

fn strides(dx: f64, dz: f64) -> impl Iterator<Item = Point> {
    let n = (dx.hypot(dz) / STEP).ceil() as usize;
    let d = n.max(1) as f64;
    std::iter::repeat_n([dx / d, 0., dz / d], n)
}

// Try a single level segment for an exact goal. Use the same strides
// and live collision rule as goto. Any uncertain step falls back to A*.
fn direct(world: &World, db: &Registry, mut from: Point, to: Point) -> bool {
    if from[1] != to[1] || from[1].fract() != 0. || !can_stand(world, db, from) {
        return false;
    }
    for delta in strides(to[0] - from[0], to[2] - from[2]) {
        let next = std::array::from_fn(|i| from[i] + delta[i]);
        if !can_step(world, db, from, next) {
            return false;
        }
        from = next;
    }
    true
}

fn search(
    grid: &Grid,
    db: &Registry,
    goal: Waypoint,
    radius: u8,
    expanded: &mut usize,
) -> Outcome<Option<Vec<Waypoint>>> {
    let side = grid.size[0];
    let area = side * side;
    let [ox, oy, oz] = grid.origin;
    let [gx, gy, gz] = goal.cell();
    // Four layers include the headroom above a half slab. In a taller capture leave
    // space for the ground and the two extra rows at the apex of a jump.
    let levels = if grid.size[1] <= 4 {
        1
    } else {
        grid.size[1] - 4
    };
    if !(oy + 1..=oy + levels as i32).contains(&gy)
        || !(0..side as i32).contains(&(gx - ox))
        || !(0..side as i32).contains(&(gz - oz))
    {
        return Err("DESTINATION_OUT_OF_RANGE".into());
    }
    let start = area * levels / 2;
    let pos = |i: usize| {
        [
            ox + (i % side) as i32,
            oy + 1 + (i / area) as i32,
            oz + (i / side % side) as i32,
        ]
    };
    let overhead = |i: usize, n: usize| {
        grid.ids
            .get(i + n * area)
            .is_some_and(|&id| through(db, id))
    };
    let pass = |i: usize| {
        let top = floor(db, grid.ids[i], grid.ids[i + area])?;
        // A node belongs to the cell containing the exact standing Y.
        ((0..16).contains(&top) && overhead(i, 2) && (top <= 3 || overhead(i, 3))).then_some(top)
    };
    let heuristic = |i: usize| {
        let [x, _, z] = pos(i);
        let dx = x.abs_diff(gx).saturating_sub(radius as u32);
        let dz = z.abs_diff(gz).saturating_sub(radius as u32);
        10 * dx.max(dz) + 4 * dx.min(dz)
    };
    if pass(start).is_none() {
        return Err("UNKNOWN_OR_UNSAFE_START".into());
    }
    let end = (gy - oy - 1) as usize * area + (gz - oz) as usize * side + (gx - ox) as usize;
    // Integer inputs name a feet cell. A fractional Y additionally pins
    // the height, so a saved slab waypoint cannot silently turn into air.
    let matches_height = |i| {
        pass(i).is_some_and(|top| {
            goal.1.fract() == 0. || f64::from(gy) + f64::from(top) / 16. == goal.1
        })
    };
    if radius == 0 && !matches_height(end) {
        return Err("NO_KNOWN_PATH".into());
    }
    let mut scores = vec![u32::MAX; area * levels];
    let mut parent = vec![0u32; area * levels];
    let mut queue = BinaryHeap::new();
    scores[start] = 0;
    queue.push(Reverse((heuristic(start), 0, start)));
    while let Some(Reverse((_, cost, i))) = queue.pop() {
        if cost != scores[i] {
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
                j = parent[j] as usize
            }
            path.reverse();
            return Ok(Some(path));
        }
        let (x, level, z) = (i % side, i / area, i / side % side);
        // Until A* pops an edge, no path through the omitted area can
        // change its answer. Never commit to a detour around unseen cells.
        if side < SIDE && (x == 0 || z == 0 || x + 1 == side || z + 1 == side) {
            return Ok(None);
        }
        if *expanded >= 4096 {
            return Err("SEARCH_LIMIT".into());
        }
        *expanded += 1;
        let here = pass(i).ok_or("NO_KNOWN_PATH")?;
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
            if nx >= side || nz >= side {
                continue;
            }
            let level_base = level * area;
            let j = level_base + nz * side + nx;
            let diagonal = dx != 0 && dz != 0;
            let neighbor = if let Some(h) = pass(j) {
                Some((j, h))
            } else if !diagonal
                && level + 1 < levels
                && let Some(h) = pass(j + area)
            {
                Some((j + area, h + 16))
            } else if !diagonal && level > 0 {
                pass(j - area).map(|h| (j - area, h - 16))
            } else {
                None
            };
            let Some((next, height)) = neighbor else {
                continue;
            };
            let change = height - here;
            let weight = if diagonal {
                if change != 0
                    || pass(level_base + nz * side + x) != Some(here)
                    || pass(level_base + z * side + nx) != Some(here)
                {
                    continue;
                }
                14
            } else {
                match change {
                    0 => 10,
                    1..=8 if height <= 3 || overhead(i, 3) => 11,
                    9..=16 if overhead(i, 3) && overhead(i, 4) && overhead(j, 4) => 19,
                    -16..=-1 if overhead(j, 2) && (here <= 3 || overhead(j, 3)) => 18,
                    _ => continue,
                }
            };
            let j = next;
            let new = cost + weight;
            if new >= scores[j] {
                continue;
            }
            parent[j] = i as u32;
            scores[j] = new;
            queue.push(Reverse((new + heuristic(j), new, j)));
        }
    }
    Err("NO_KNOWN_PATH".into())
}

pub async fn route(p: &Player, g: u64, goal: Waypoint, radius: u8) -> Outcome<Route> {
    if !goal.valid() || radius > 4 {
        return Err("INVALID_DESTINATION".into());
    }
    let [gx, gy, gz] = goal.cell();
    let (at, [x, y, z], distance) = {
        let s = p.state();
        s.check(g)?;
        let at = s.position.ok_or("NOT_CONNECTED")?;
        let [x, y, z] = at.map(|v| v.floor() as i32);
        let distance = x.abs_diff(gx).max(z.abs_diff(gz));
        if gy.abs_diff(y) > RISE as u32 || distance > RADIUS as u32 {
            return Err("DESTINATION_OUT_OF_RANGE".into());
        }
        if radius == 0 && distance > 0 && direct(&s.world, &p.db, at, goal.center()) {
            return Ok(Route {
                path: vec![goal],
                expanded: 0,
            });
        }
        (Some(at), [x, y, z], distance)
    };
    let mut reach = RADIUS.min(distance as i32 + 4);
    let mut tall = y != gy;
    let mut expanded = 0;
    loop {
        let grid = {
            let s = p.state();
            s.check(g)?;
            if s.position != at {
                return Err("POSITION_CHANGED".into());
            }
            let (below, h) = if tall {
                (RISE + 1, (2 * RISE + 5) as usize)
            } else {
                (1, 4)
            };
            let side = (reach * 2 + 1) as usize;
            s.world
                .capture([x - reach, y - below, z - reach], [side, h, side])
        };
        let db = p.db.clone();
        let (route, count) = crate::jobs::compute("SEARCH_FAILED", move || {
            let result = search(&grid, &db, goal, radius, &mut expanded);
            (result, expanded)
        })
        .await?;
        expanded = count;
        let s = p.state();
        s.check(g)?;
        if s.position != at {
            return Err("POSITION_CHANGED".into());
        }
        match route {
            Ok(Some(path)) => return Ok(Route { path, expanded }),
            Ok(None) => reach = RADIUS,
            Err(e) if !tall && e.0["error"] == "NO_KNOWN_PATH" => tall = true,
            Err(e) => return Err(e),
        }
    }
}

async fn step(p: &Player, g: u64, teleport: u64, delta: Point, rotation: [f32; 2]) -> Outcome<()> {
    let (from, to, ground) = p
        .until(Duration::from_secs(2), |s| {
            s.check(g)?;
            if s.teleport != teleport {
                return Err("POSITION_CORRECTED");
            }
            if s.flight.is_some() {
                return Err("LANDING");
            }
            if s.last_motion == Some(s.tick) {
                return Ok(None);
            }
            let from = s.position.ok_or("NOT_CONNECTED")?;
            let to = std::array::from_fn(|i| from[i] + delta[i]);
            let ground = can_step(&s.world, &p.db, from, to);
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
    let delta = [-STEP * yaw.sin(), 0., STEP * yaw.cos()];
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
    rotation: [f32; 2],
    next: usize,
    done: oneshot::Sender<Result<(), &'static str>>,
}

fn trajectory(from: Point, to: Point) -> Vec<Point> {
    if to[1] > from[1] && to[1] - from[1] <= 0.500001 {
        // Vanilla can step onto a half slab without jumping. Lift when
        // the front of the 0.6-wide body first overlaps the next cell.
        return (1..=5)
            .map(|i| {
                let mut at =
                    std::array::from_fn(|j| from[j] + (to[j] - from[j]) * f64::from(i) / 5.);
                at[1] = if i == 1 { from[1] } else { to[1] };
                at
            })
            .collect();
    }
    let up = to[1] >= from[1];
    let mut points = Vec::with_capacity(12);
    let mut y = from[1];
    let mut vy = if up { f64::from(0.42_f32) } else { 0. };
    for i in 1..=12 {
        let progress = if up {
            // Until the feet clear the ledge keep the entire bounding
            // box on the starting side of the block boundary.
            if i <= 2 {
                0.09 * f64::from(i)
            } else {
                (0.18 + 0.164 * f64::from(i - 2)).min(1.)
            }
        } else {
            (0.2 * f64::from(i)).min(1.)
        };
        if up || i >= 4 {
            y += vy;
            vy = (vy - 0.08) * f64::from(0.98_f32);
        }
        let mut point = std::array::from_fn(|j| from[j] + (to[j] - from[j]) * progress);
        point[1] = y;
        if y <= to[1] && vy < 0. {
            points.push(to);
            break;
        }
        points.push(point);
    }
    points
}

fn clear_body(world: &World, db: &Registry, [x, y, z]: Point) -> bool {
    for x in [x - 0.299999, x + 0.299999] {
        for z in [z - 0.299999, z + 0.299999] {
            for h in y.floor() as i32..=(y + 1.799999).floor() as i32 {
                if !world
                    .get([x.floor() as i32, h, z.floor() as i32])
                    .is_some_and(|id| {
                        db.block(id).is_some_and(|b| {
                            if b.through {
                                return true;
                            }
                            let top = b.floor(id);
                            top > 0 && y + 1e-6 >= f64::from(h) + f64::from(top) / 16.
                        })
                    })
                {
                    return false;
                }
            }
        }
    }
    true
}

impl Flight {
    pub fn packet(s: &mut State, db: &Registry) -> std::io::Result<Option<Vec<u8>>> {
        let Some(f) = &s.flight else { return Ok(None) };
        if f.next == 0 && f.done.is_closed() {
            s.flight = None;
            return Ok(None);
        }
        if s.last_motion == Some(s.tick) {
            return Ok(None);
        }
        let at = f.points[f.next];
        let ground = can_stand(&s.world, db, at);
        if !clear_body(&s.world, db, at) || (!ground && f.next + 1 == f.points.len()) {
            if let Some(f) = s.flight.take() {
                let _ = f.done.send(Err("TERRAIN_CHANGED"));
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
        if s.teleport != teleport || !can_stand(&s.world, &p.db, from) {
            return Err("POSITION_CORRECTED".into());
        }
        if s.flight.is_some() {
            return Err("LANDING".into());
        }
        let to = target.unwrap_or(from);
        let points = trajectory(from, to);
        if !can_stand(&s.world, &p.db, to)
            || points.iter().any(|&v| !clear_body(&s.world, &p.db, v))
        {
            return Err("BLOCKED_OR_UNKNOWN".into());
        }
        s.flight = Some(Flight {
            points,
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
        if !loaded(&s.world, at) {
            return Ok(None);
        }
        if !can_stand(&s.world, &p.db, at) {
            return Err("UNSAFE_START");
        }
        Ok(Some((s.rotation, s.teleport)))
    })
    .await?)
}

pub async fn goto(p: &Player, g: u64, at: Waypoint, radius: u8) -> Outcome<()> {
    let (_, teleport) = ready(p, g).await?;
    let path = route(p, g, at, radius).await?.path;
    if path.len() > 48 {
        return Err("ROUTE_TOO_LONG".into());
    }
    for target in path {
        let [x, y, z] = p.state().position.ok_or("NOT_CONNECTED")?;
        let [tx, ty, tz] = target.center();
        let (dx, dz) = (tx - x, tz - z);
        let yaw = (-dx).atan2(dz).to_degrees() as f32;
        if (ty - y).abs() > 0.01 {
            let cx = x.floor() + 0.5 - x;
            let cz = z.floor() + 0.5 - z;
            for delta in strides(cx, cz) {
                step(p, g, teleport, delta, [yaw, 0.]).await?;
            }
            launch(p, g, teleport, Some([tx, ty, tz]), [yaw, 0.]).await?;
            continue;
        }
        for delta in strides(dx, dz) {
            step(p, g, teleport, delta, [yaw, 0.]).await?;
        }
    }
    Ok(())
}

pub async fn look(p: &Player, g: u64, at: Pos) -> Outcome<()> {
    let (from, teleport) = {
        let s = p.state();
        (s.position.ok_or("NOT_CONNECTED")?, s.teleport)
    };
    let [x, y, z] = center(at);
    let dx = x - from[0];
    let dz = z - from[2];
    let dy = y + 0.5 - from[1] - 1.62;
    let rotation = [
        (-dx).atan2(dz).to_degrees() as f32,
        (-dy).atan2(dx.hypot(dz)).to_degrees() as f32,
    ];
    step(p, g, teleport, [0.; 3], rotation).await
}

#[cfg(test)]
mod tests {
    use super::*;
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
    fn level_route_checks_body_support_coverage_and_real_stride_count() {
        let db = Registry::load("26.4.1").unwrap();
        let mut world = flat(&db);
        let from = [0.5, 1., 0.5];
        let to = [6.5, 1., 4.5];
        assert!(direct(&world, &db, from, to));
        assert!(direct(&world, &db, to, from));
        assert_eq!(strides(0., 0.).count(), 0);
        assert_eq!(strides(6., 4.).count(), 35);
        assert!(strides(6., 4.).all(|[x, _, z]| x.hypot(z) <= STEP));
        assert!(!direct(&world, &db, from, [6.5, 2., 4.5]));
        assert!(!direct(&world, &db, from, [16.5, 1., 0.5]));
        for (pos, id) in [([3, 0, 2], 0), ([3, 1, 2], 1), ([3, 2, 2], 1)] {
            let old = world.update(pos, id).unwrap();
            assert!(!direct(&world, &db, from, to));
            world.update(pos, old);
        }
    }

    #[test]
    fn a_new_corner_can_block_motion_between_two_clear_endpoints() {
        let db = Registry::load("26.4.1").unwrap();
        let mut world = flat(&db);
        let from = [0.69, 1., 1.18];
        let to = [0.81, 1., 1.31];
        assert!(direct(&world, &db, from, to));
        world.update([1, 1, 0], 1);
        assert!(can_stand(&world, &db, from) && can_stand(&world, &db, to));
        assert!(!can_step(&world, &db, from, to));
        assert!(!can_step(&world, &db, to, from));
        assert!(!direct(&world, &db, from, to));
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
        let approach = trajectory([0.5, 1., 0.5], [1.5, 1.5, 0.5]);
        assert_eq!(approach.len(), 5);
        assert_eq!(approach[0], [0.7, 1., 0.5]);
        assert!(approach[1..].iter().all(|p| p[1] == 1.5));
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
            let points = trajectory(from, to);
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

//! Tick integration for observed impulses on an unmounted, standing player.
//! Movement is only sent with a move grant. Every step uses current loaded
//! colliders. A correction, respawn or another packet supersedes prediction.
use crate::{
    collision::{Bounds, EPS},
    play::movement,
    registry::Registry,
    state::{Point, State},
    wire::{Input, invalid},
    world::{Blocks, Pos},
};
use serde_json::{Value, json};
use std::io;

mod physics;
mod step;
pub(crate) mod trace;
pub use physics::Physics;

const LIMIT: usize = 128;
const MAX_SPEED: f64 = 4.;

pub fn velocity(r: &mut Input<'_>, protocol: i32) -> io::Result<Point> {
    if protocol < 773 {
        let mut v = [0.; 3];
        for e in &mut v {
            *e = f64::from(r.short()? as i16) / 8000.;
        }
        return Ok(v);
    }
    let low = r.byte()?;
    if low == 0 {
        return Ok([0.; 3]);
    }
    let packed = u64::from(low) | (u64::from(r.byte()?) << 8) | (u64::from(r.int()? as u32) << 16);
    let mut scale = u64::from(low & 3);
    if low & 4 != 0 {
        scale |= u64::from(r.var()? as u32) << 2;
    }
    if scale == 0 {
        return Err(invalid("invalid motion scale"));
    }
    Ok([3, 18, 33].map(|shift| {
        let n = ((packed >> shift) & 32767u64).min(32766) as f64;
        (n / 16383. - 1.) * scale as f64
    }))
}

// Decorations after the impulse (particles and sound) are versioned
// separately. 778+ sends the impulse as a separate entity packet.
pub fn explosion(r: &mut Input<'_>, protocol: i32) -> io::Result<Option<Point>> {
    for _ in 0..3 {
        r.double()?;
    }
    if protocol < 768 {
        r.float()?;
        let n = r.count(r.0.len() / 3)?;
        r.take(n * 3)?;
        return Ok(Some([r.float()?, r.float()?, r.float()?].map(f64::from)));
    }
    if protocol >= 773 {
        r.float()?;
        r.int()?;
    }
    match r.byte()? {
        0 => Ok(None),
        1 => Ok(Some([r.double()?, r.double()?, r.double()?])),
        _ => Err(invalid("explosion flag")),
    }
}

pub fn packet(
    r: &mut Input<'_>,
    s: &mut State,
    db: &Registry,
    allowed: bool,
    add: bool,
) -> io::Result<()> {
    let id = r.var()?;
    let v = velocity(r, db.protocol)?;
    if !r.0.is_empty() {
        return Err(invalid("motion trailer"));
    }
    if Some(id) == s.entity_id {
        start(s, db, v, allowed, if add { "add" } else { "set" });
    }
    Ok(())
}

#[derive(Default)]
pub struct Motion {
    pub physics: Physics,
    pub flying: bool,
    pub check_floor: bool,
    last: Option<Track>,
}

struct Track {
    seq: u64,
    tick: u64,
    kind: &'static str,
    initial: Point,
    from: Point,
    sent: Vec<trace::Sample>,
    peak: f64,
    v: Point,
    grounded: Option<bool>,
    collisions: u16,
    bounces: u16,
    stalled: u8,
    reason: Option<&'static str>,
}

impl Track {
    fn position(&self) -> Point {
        self.sent.last().map_or(self.from, |p| p.at)
    }
}

impl Motion {
    pub fn pending_velocity(&self) -> Point {
        self.last
            .as_ref()
            .filter(|t| t.reason.is_none())
            .map_or([0.; 3], |t| t.v)
    }
    pub fn active(&self) -> bool {
        self.last.as_ref().is_some_and(|t| t.reason.is_none())
    }
    pub fn stop(&mut self, code: &'static str) {
        if let Some(t) = self.last.as_mut()
            && t.reason.is_none()
        {
            t.reason = Some(code);
        }
    }
    pub fn report(&self, budget: Option<usize>) -> Value {
        let Some(t) = &self.last else {
            return Value::Null;
        };
        let mut v = json!({"source":if t.kind=="fall"{"client"}else{"serverPacket"},
           "kind":t.kind,"cursor":t.seq,"startTick":t.tick,"vector":t.initial,
           "from":t.from,"predicted":t.position(),"peakY":t.peak,"steps":t.sent.len(),"collisions":t.collisions,
           "status":t.reason.unwrap_or("moving")});
        if self.active() {
            v["remaining"] = json!(t.v);
        }
        if let Some(budget) = budget {
            trace::sent(&mut v, &t.sent, budget);
        }
        if t.bounces != 0 {
            v["bounces"] = t.bounces.into();
        }
        if t.stalled != 0 {
            v["stalledTicks"] = t.stalled.into();
        }
        v
    }
}

pub fn start(s: &mut State, db: &Registry, vector: Point, allowed: bool, kind: &'static str) {
    let Some(from) = s.position else {
        return;
    };
    if vector == [0.; 3] && !s.motion.active() && kind != "fall" {
        return;
    }
    let prior = s.motion.last.as_ref().filter(|t| t.reason.is_none());
    let current = s.motion.pending_velocity();
    let grounded = prior.and_then(|t| t.grounded);
    let v = if matches!(kind, "add" | "explosion") {
        std::array::from_fn(|i| current[i] + vector[i])
    } else {
        vector
    };
    let reason = if !allowed {
        Some("moveNotGranted")
    } else if !s.ready() || s.motion.flying || s.mode == 3 || s.health.is_some_and(|p| p.0 <= 0.) {
        Some("unsupportedPose")
    } else if v.iter().any(|e| !e.is_finite() || e.abs() > MAX_SPEED) {
        Some("speedLimit")
    } else if v[1] < 0.
        && v[0] == 0.
        && v[2] == 0.
        && !s.motion.active()
        && s.flight.is_none()
        && advance(&s.world.nearby(), db, from, v, None, s.motion.physics)
            .is_ok_and(|step| step.ground && step.at == from && step.v[1] <= 0.)
    {
        // Paper can send negative gravity two ticks after a teleport,
        // even in the middle of a stride. A fully clipped impulse is
        // equivalent to zero. Do not steal a tick or erase a prior hit.
        return;
    } else {
        None
    };
    if let Some(flight) = s.flight.take() {
        flight.interrupt();
    }
    s.event(
        "motion",
        json!({"kind":kind,"vector":vector,"from":from,"stop":reason}),
    );
    s.motion.last = Some(Track {
        seq: s.seq,
        tick: s.tick,
        kind,
        initial: vector,
        from,
        sent: Vec::new(),
        peak: from[1],
        v,
        grounded,
        collisions: 0,
        bounces: 0,
        stalled: 0,
        reason,
    });
}

type Check<T> = Result<T, &'static str>;

// A player can stand on a ledge with their centre over air. Of the
// touching shapes, use the closest supporting block centre, breaking
// ties in reverse BlockPos order (Y, Z, X).
struct Contact {
    cell: Pos,
    distance: f64,
}
impl Contact {
    fn under(body: Bounds, [x, y, z]: Pos) -> Self {
        let dx = f64::from(x) + 0.5 - (body.lo[0] + body.hi[0]) * 0.5;
        let dy = f64::from(y) + 0.5 - body.lo[1];
        let dz = f64::from(z) + 0.5 - (body.lo[2] + body.hi[2]) * 0.5;
        Self {
            cell: [x, y, z],
            distance: dx * dx + dy * dy + dz * dz,
        }
    }
    fn closer(&self, other: &Self) -> bool {
        let rank = |[x, y, z]: Pos| [y, z, x];
        self.distance < other.distance
            || (self.distance == other.distance && rank(self.cell) > rank(other.cell))
    }
}
// Sweep one axis. Empty collision is not proof of an ordinary dry cell.
// Check the row below too: a fence or wall can extend into the next voxel.
fn clip(
    world: &impl Blocks,
    db: &Registry,
    body: Bounds,
    axis: usize,
    mut step: f64,
) -> Check<(f64, Option<Contact>)> {
    let check_contact = axis == 1 && step < 0.;
    let mut support = None;
    let mut delta = [0.; 3];
    delta[axis] = step;
    let region = body.swept(delta);
    let rows = region.cells(1);
    for x in region.cells(0) {
        for z in region.cells(2) {
            for y in rows.start() - 1..=*rows.end() {
                let at = [x, y, z];
                let id = world.get(at).ok_or("unloaded")?;
                if id == 0 {
                    continue;
                }
                let b = db.block(id).ok_or("unknownShape")?;
                if b.through {
                    continue;
                }
                let parts = db.collision(id).ok_or("unknownShape")?;
                if y >= *rows.start()
                    && (parts.is_empty()
                        || b.speed != 1.0
                        || db.medium(id).ok_or("unknownShape")?.fluid().is_some()
                        || matches!(
                            b.name.as_str(),
                            "powder_snow" | "cobweb" | "scaffolding" | "honey_block"
                        ))
                {
                    return Err("unsupportedMedium");
                }
                for part in parts {
                    let obstacle = Bounds::part(at, part);
                    if (0..3).any(|k| k != axis && !body.overlaps(obstacle, k)) {
                        continue;
                    }
                    if body.overlaps(obstacle, axis) {
                        return Err("obstructed");
                    }
                    if check_contact && (body.lo[1] - obstacle.hi[1]).abs() < EPS {
                        let cell = Contact::under(body, at);
                        if support.as_ref().is_none_or(|old| cell.closer(old)) {
                            support = Some(cell)
                        }
                    }
                    if step > 0. && body.hi[axis] <= obstacle.lo[axis] + EPS {
                        step = step.min((obstacle.lo[axis] - body.hi[axis]).max(0.));
                    } else if step < 0. && body.lo[axis] + EPS >= obstacle.hi[axis] {
                        step = step.max((obstacle.hi[axis] - body.lo[axis]).min(0.));
                    }
                }
            }
        }
    }
    Ok((step, support))
}

struct Footing {
    friction: f32,
    bounce: f32,
    slime: bool,
}
fn footing(world: &impl Blocks, db: &Registry, p: Point) -> Check<Option<Footing>> {
    let Some(Contact {
        cell: [x, _, z], ..
    }) = clip(world, db, Bounds::body(p), 1, -1e-4)?.1
    else {
        return Ok(None);
    };
    // A carpet or a lower slab can put the movement-affecting block
    // below the supporting shape. Walls and closed gates have ordinary
    // ground friction, identical to the empty cell above them.
    let y = (p[1] - f64::from(0.500001_f32)).floor() as i32;
    let b = db
        .block(world.get([x, y, z]).ok_or("unloaded")?)
        .ok_or("unknownShape")?;
    if b.speed != 1. {
        return Err("unsupportedMedium");
    }
    // The block beneath the player's feet for landing effects is
    // sampled at a different depth than the movement friction.
    let y = (p[1] - f64::from(0.2_f32)).floor() as i32;
    let surface = db
        .block(world.get([x, y, z]).ok_or("unloaded")?)
        .ok_or("unknownShape")?;
    Ok(Some(Footing {
        friction: b.friction,
        bounce: surface.bounce,
        slime: surface.name == "slime_block",
    }))
}

fn dead_zone(v: &mut Point, protocol: i32) {
    if protocol >= 770 {
        // Since 1.21.5, the player dead zone is a disc, not a square.
        if v[0] * v[0] + v[2] * v[2] < 9e-6 {
            v[0] = 0.;
            v[2] = 0.;
        }
    } else {
        for k in [0, 2] {
            if v[k].abs() < 0.003 {
                v[k] = 0.;
            }
        }
    }
    if v[1].abs() < 0.003 {
        v[1] = 0.;
    }
}

struct Step {
    at: Point,
    v: Point,
    ground: bool,
    wall: bool,
}
fn advance(
    world: &impl Blocks,
    db: &Registry,
    mut at: Point,
    mut v: Point,
    prior: Option<bool>,
    physics: Physics,
) -> Check<Step> {
    if physics.scale != 1. {
        return Err("unsupportedScale");
    }
    if v.iter().any(|e| !e.is_finite() || e.abs() > MAX_SPEED) {
        return Err("speedLimit");
    }
    // At the start we infer support from the loaded floor. Subsequent
    // ticks use the contact actually reported by the previous move. A
    // step up during an ascending impulse can still be an air tick.
    let support = footing(world, db, at)?;
    let grounded = prior != Some(false) && support.is_some();
    let drag = physics.horizontal(support.filter(|_| grounded).map_or(1., |s| s.friction));
    dead_zone(&mut v, db.protocol);
    let delta = step::resolve(world, db, at, v, grounded, f64::from(physics.step))?;
    let incoming = v[1];
    let landing = v[1] < 0. && delta[1] != v[1];
    let mut wall = false;
    for k in 0..3 {
        if (delta[k] - v[k]).abs() > EPS {
            v[k] *= -physics.bounce;
            wall |= k != 1;
        }
        at[k] += delta[k];
    }
    let support = if landing {
        footing(world, db, at)?
    } else {
        None
    };
    let ground = support.is_some();
    if let Some(b) = &support {
        v[1] = physics.rebound(db.protocol, incoming, delta[1], b.bounce);
    }
    v[0] *= drag;
    v[2] *= drag;
    v[1] = (v[1] - physics.gravity) * physics.vertical();
    if support.is_some_and(|s| s.slime) && v[1].abs() < 0.1 {
        let factor = 0.4 + v[1].abs() * 0.2;
        v[0] *= factor;
        v[2] *= factor;
    }
    dead_zone(&mut v, db.protocol);
    Ok(Step {
        at,
        v,
        ground,
        wall,
    })
}

// The socket task is the only publisher of predicted coordinates. Never
// advance the cursor before the write has completed.
pub struct Frame {
    pub bytes: Vec<u8>,
    next: Step,
}
impl Frame {
    pub fn prepare(s: &mut State, db: &Registry, allowed: bool) -> io::Result<Option<Self>> {
        if std::mem::take(&mut s.motion.check_floor)
            && allowed
            && !s.motion.active()
            && s.flight.is_none()
            && !s.motion.flying
            && s.mode != 3
            && let Some(at) = s.position
            && matches!(footing(&s.world.nearby(), db, at), Ok(None))
        {
            start(s, db, [0.; 3], true, "fall");
        }
        if s.last_motion == Some(s.tick) || !s.motion.active() {
            return Ok(None);
        }
        let t = s.motion.last.as_mut().unwrap();
        if s.position != Some(t.position())
            || s.mode == 3
            || s.motion.flying
            || s.health.is_some_and(|p| p.0 <= 0.)
        {
            t.reason = Some("interrupted");
            return Ok(None);
        }
        let result = advance(
            &s.world.nearby(),
            db,
            t.position(),
            t.v,
            t.grounded,
            s.motion.physics,
        );
        let next = match result {
            Ok(step) => step,
            Err("unloaded") if t.stalled < 10 => {
                t.stalled += 1;
                return Ok(None);
            }
            Err(e) => {
                t.reason = Some(e);
                s.event("motionStopped", json!({"reason":e}));
                return Ok(None);
            }
        };
        let mut bytes = movement(db, next.at, s.rotation, next.ground)?;
        if db.protocol >= 768 && next.wall {
            *bytes.last_mut().unwrap() |= 2;
        }
        Ok(Some(Self { bytes, next }))
    }
    pub fn sent(self, s: &mut State) {
        let Some(t) = &mut s.motion.last else {
            return;
        };
        let next = self.next;
        s.position = Some(next.at);
        s.estimated = true;
        s.last_motion = Some(s.tick);
        s.last_write = Some(s.tick);
        t.sent.push(trace::Sample {
            at: next.at,
            tick: s.tick,
        });
        t.peak = t.peak.max(next.at[1]);
        t.v = next.v;
        t.grounded = Some(next.ground);
        t.collisions += u16::from(next.wall);
        t.bounces += u16::from(next.ground && next.v[1] > 0.);
        if next.ground && next.v[1] <= 0. && next.v[0] == 0. && next.v[2] == 0. {
            t.reason = Some("settled");
        } else if t.sent.len() >= LIMIT {
            t.reason = Some("tickLimit");
        }
        if let Some(reason) = t.reason {
            let end =
                json!({"reason":reason,"predicted":next.at,"start":t.seq,"steps":t.sent.len()});
            s.event("motionStopped", end);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn field() -> (Registry, State) {
        let db = Registry::load("26.3").unwrap();
        let mut s = State::new(&db, 0, 1);
        s.position = Some([4.5, 2., 4.5]);
        s.connected = true;
        s.entity_id = Some(7);
        s.world.reset(0, 16).unwrap();
        let mut buf = vec![0; 9];
        buf.extend([8, 0, 0, 0, 0, 0, 0, 0, 1]);
        s.world.load(&mut Input(&buf), 779, [0, 0]).unwrap();
        for x in 0..16 {
            for z in 0..16 {
                s.world.update([x, 1, z], 1);
            }
        }
        (db, s)
    }
    #[test]
    fn wire_versions_and_identity_before_publication() {
        let (mut db, mut s) = field();
        let legacy = [7, 0xf3, 0x80, 0x0c, 0x80, 0, 0]; // -3200, 3200, 0
        let vec = [-0.4, 0.4, 0.];
        assert_eq!(velocity(&mut Input(&legacy[1..]), 772).unwrap(), vec);
        let packed = (32766u64 << 33) | (16383 << 18) | 1;
        let mut modern = vec![7, packed as u8, (packed >> 8) as u8];
        modern.extend(((packed >> 16) as u32).to_be_bytes());
        assert_eq!(
            velocity(&mut Input(&modern[1..]), 773).unwrap(),
            [-1., 0., 1.]
        );
        assert_eq!(velocity(&mut Input(&[0]), 778).unwrap(), [0.; 3]);
        let mut extended = modern.clone();
        extended[1] |= 4;
        extended.push(1);
        assert_eq!(
            velocity(&mut Input(&extended[1..]), 778).unwrap(),
            [-5., 0., 5.]
        );
        for (frame, version) in [(&legacy[..], 772), (&modern, 773), (&extended, 778)] {
            db.protocol = version;
            for n in 0..frame.len() {
                assert!(packet(&mut Input(&frame[..n]), &mut s, &db, true, false).is_err());
            }
            let mut other = frame.to_vec();
            other[0] = 6;
            packet(&mut Input(&other), &mut s, &db, true, false).unwrap();
            assert!(s.motion.report(None).is_null());
            let mut extra = frame.to_vec();
            extra.push(0);
            assert!(packet(&mut Input(&extra), &mut s, &db, true, false).is_err());
            assert!(s.motion.report(None).is_null());
        }
        db.protocol = 772;
        packet(&mut Input(&legacy), &mut s, &db, false, false).unwrap();
        assert_eq!(s.motion.report(None)["status"], "moveNotGranted");
        assert!(!s.motion.active());
        db.protocol = 778;
        packet(&mut Input(&extended), &mut s, &db, true, false).unwrap();
        assert_eq!(s.motion.report(None)["status"], "speedLimit");
        packet(&mut Input(&modern), &mut s, &db, true, false).unwrap();
        packet(&mut Input(&modern), &mut s, &db, true, true).unwrap();
        assert_eq!(s.motion.report(None)["remaining"], json!([-2., 0., 2.]));
    }
    #[test]
    fn gravity_on_a_supported_stride_cannot_cancel_the_route() {
        let (db, mut s) = field();
        let gravity = [0., -0.0783739241897089, 0.];
        s.position = Some([4.5 + 1. / 7., 2., 4.5 - 1. / 7.]);
        s.last_motion = Some(s.tick);
        start(&mut s, &db, gravity, true, "set");
        assert!(s.motion.report(None).is_null());
        start(&mut s, &db, [0.01, gravity[1], 0.], true, "set");
        assert!(s.motion.active());
        start(&mut s, &db, gravity, true, "set");
        assert_eq!(s.motion.report(None)["remaining"], json!(gravity));
        s.motion.stop("correction");
        s.position = Some([4.5, 2.01, 4.5]);
        start(&mut s, &db, gravity, true, "set");
        assert!(s.motion.active());
        s.motion.stop("correction");
        s.position = Some([-1., 2., 4.5]);
        start(&mut s, &db, gravity, true, "set");
        assert!(s.motion.active());
    }
    #[test]
    fn material_friction_ledge_and_player_dead_zone() {
        let (db, mut s) = field();
        let id = |name| db.blocks.iter().find(|b| b.name == name).unwrap().default;
        let p = s.position.unwrap();
        let v = [0.4, 0.3608, 0.];
        assert_eq!(
            advance(&s.world.nearby(), &db, p, v, None, Physics::default())
                .unwrap()
                .v[0],
            0.4 * f64::from(0.6_f32 * 0.91_f32)
        );
        s.world.update([4, 1, 4], id("blue_ice"));
        assert_eq!(
            advance(&s.world.nearby(), &db, p, v, None, Physics::default())
                .unwrap()
                .v[0],
            0.4 * f64::from(0.989_f32 * 0.91_f32)
        );
        let friction = |s: &State, at| {
            footing(&s.world.nearby(), &db, at)
                .unwrap()
                .map(|b| b.friction)
        };
        assert_eq!(friction(&s, [5., 2., 4.5]), Some(0.6)); // stone wins tie
        s.world.update([5, 1, 4], 0);
        assert_eq!(friction(&s, [5.2, 2., 4.5]), Some(0.989));
        assert_eq!(friction(&s, [5.4, 2., 4.5]), None);
        s.world.update([4, 2, 4], id("white_carpet"));
        assert_eq!(friction(&s, [4.5, 2.0625, 4.5]), Some(0.989));
        s.world.update([4, 2, 4], 0);
        for b in ["honey_block", "soul_sand", "water"] {
            s.world.update([4, 1, 4], id(b));
            assert!(footing(&s.world.nearby(), &db, p).is_err());
        }
        let mut d = [0.0025, 0.001, -0.0025];
        dead_zone(&mut d, 770);
        assert_eq!(d, [0.0025, 0., -0.0025]);
        dead_zone(&mut d, 769);
        assert_eq!(d, [0.; 3]);
    }
    #[test]
    fn only_a_reachable_ledge_can_extend_the_sweep() {
        let (db, mut s) = field();
        let id = |name| db.blocks.iter().find(|b| b.name == name).unwrap().default;
        let p = s.position.unwrap();
        s.world.update([5, 2, 4], id("oak_slab"));
        let hit = [0.4, 0.439, 0.];
        let raised = advance(&s.world.nearby(), &db, p, hit, None, Physics::default()).unwrap();
        assert_eq!(raised.at, [4.9, 2.5, 4.5]);
        assert!(!raised.wall && !raised.ground);
        let landed = advance(
            &s.world.nearby(),
            &db,
            raised.at,
            raised.v,
            Some(false),
            Physics::default(),
        )
        .unwrap();
        assert!(landed.ground && !landed.wall);
        assert!(landed.v[0] > 0.19); // first tick on top still used air drag
        let air = advance(
            &s.world.nearby(),
            &db,
            [4.5, 2.04, 4.5],
            hit,
            Some(false),
            Physics::default(),
        )
        .unwrap();
        assert!(air.wall);
        let down = advance(
            &s.world.nearby(),
            &db,
            [4.5, 2.1, 4.5],
            [0.4, -0.2, 0.],
            Some(false),
            Physics::default(),
        )
        .unwrap();
        assert_eq!(down.at, raised.at);
        assert!(down.ground);
        s.world.update([4, 4, 4], 1);
        let roof = advance(&s.world.nearby(), &db, p, hit, None, Physics::default()).unwrap();
        assert!(roof.wall && roof.at[1] < 2.21);
        s.world.update([4, 4, 4], 0);
        s.world.update([5, 2, 4], id("white_carpet"));
        let low = advance(
            &s.world.nearby(),
            &db,
            p,
            [0.4, -0.0784, 0.],
            None,
            Physics::default(),
        )
        .unwrap();
        assert!(low.ground && !low.wall);
        assert_eq!(low.at[1], 2.0625);
        // Full block heights and raised fences exceed the default step.
        for b in ["stone", "oak_fence"] {
            s.world.update([5, 2, 4], id(b));
            let out = advance(
                &s.world.nearby(),
                &db,
                p,
                [1., -0.1, 0.],
                None,
                Physics::default(),
            )
            .unwrap();
            assert!(out.wall && out.ground && out.at[1] == 2.);
        }
        let legacy = Registry::load("1.20.6").unwrap();
        let slab = legacy
            .blocks
            .iter()
            .find(|b| b.name == "oak_slab")
            .unwrap()
            .default;
        s.world.update([5, 2, 4], slab);
        let old = advance(&s.world.nearby(), &legacy, p, hit, None, Physics::default()).unwrap();
        assert_eq!(old.at, raised.at);
    }

    #[test]
    fn wall_ceiling_unknown_and_interruption() {
        let (db, mut s) = field();
        for y in 2..6 {
            s.world.update([6, y, 4], 1);
        }
        let from = s.position.unwrap();
        let stop = advance(
            &s.world.nearby(),
            &db,
            from,
            [3., -0.0784, 0.],
            None,
            Physics::default(),
        )
        .unwrap();
        assert!(stop.wall && stop.ground);
        assert!((stop.at[0] - 5.7).abs() < EPS);
        assert!(stop.at[0] + f64::from(0.6f32) * 0.5 <= 6.);
        s.world.update([4, 4, 4], 1);
        let roof = advance(
            &s.world.nearby(),
            &db,
            from,
            [0., 1.5, 0.],
            None,
            Physics::default(),
        )
        .unwrap();
        assert!((roof.at[1] - 2.2).abs() < EPS);
        assert!(
            advance(
                &s.world.nearby(),
                &db,
                [15.5, 2., 1.5],
                [1., 0., 0.],
                None,
                Physics::default()
            )
            .is_err()
        );
        start(&mut s, &db, [0., 0.4, 0.], true, "set");
        let frame = Frame::prepare(&mut s, &db, true).unwrap().unwrap();
        assert_eq!(s.position, Some(from));
        frame.sent(&mut s);
        assert_eq!(s.position, Some(roof.at));
        s.motion.stop("correction");
        s.tick += 1;
        assert!(Frame::prepare(&mut s, &db, true).unwrap().is_none());
    }
    #[test]
    fn explosive_prefix_layouts_do_not_share_lengths() {
        for wire in 766..=777 {
            let mut frame = vec![0; 24];
            if wire < 768 {
                frame.extend([0, 0, 0, 0, 1, 16, 10, 9]);
                frame.extend([0.25f32, 0.5, -0.75].into_iter().flat_map(f32::to_be_bytes));
            } else {
                if wire >= 773 {
                    frame.extend([0; 8]);
                }
                frame.push(1);
                frame.extend([0.25f64, 0.5, -0.75].into_iter().flat_map(f64::to_be_bytes));
            }
            let mut body = Input(&frame);
            assert_eq!(
                explosion(&mut body, wire).unwrap().unwrap(),
                [0.25, 0.5, -0.75]
            );
            assert!(body.0.is_empty());
            assert!(explosion(&mut Input(&frame[..frame.len() - 1]), wire).is_err());
        }
    }
}

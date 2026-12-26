//! Intersections for actions use reviewed interaction shapes and the actual
//! f32 look angles sent on the wire. Unknown cells are opaque. An illustrative
//! render is never accepted as permission to interact.
use crate::{
    navigation,
    ray::{self, End, Ray},
    registry::Registry,
    server::{Fault, Outcome},
    state::{Point, State},
    world::{Grid, Pos, UNKNOWN},
};
use serde::Deserialize;
use serde_json::{Value, json};

mod fragment;

#[derive(Deserialize, Clone, Copy, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Aim {
    // Older placement requests use the named anchor without promising a
    // particular crosshair. An explicit visibility request is always strict.
    #[default]
    #[serde(skip)]
    Implicit,
    Visible,
    Current,
    Auto,
    /// Explicit lateral placement from a checked stationary foothold.
    Edge,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Contact {
    pub face: u8,
    pub cursor: [f32; 3],
    pub rotation: [f32; 2],
    distance: f64,
    require_look: bool,
    anchor: Option<u8>,
}
impl Contact {
    pub fn packet(self) -> (u8, [f32; 3]) {
        if let Some(face) = self.anchor {
            let mut cursor = [0.5; 3];
            cursor[[1, 2, 0][usize::from(face / 2)]] = f32::from(face % 2);
            (face, cursor)
        } else {
            (self.face, self.cursor)
        }
    }
    pub fn report(self) -> Value {
        let (face, cursor) = self.packet();
        let method = if self.anchor.is_some() {
            "anchorOnly"
        } else if self.require_look {
            "aimed"
        } else {
            "visible"
        };
        json!({"method":method,"face":(["down","up","north","south","west","east"][usize::from(face)]),
            "cursor":cursor,"distance":(self.distance*1000.).round()/1000.})
    }
    pub fn valid(self, s: &State, db: &Registry, at: Pos) -> bool {
        if self.require_look && self.rotation != s.rotation {
            return false;
        }
        let Ok(scene) = Target::new(s, db, at) else {
            return false;
        };
        let Ok(hit) = scene.cast(self.rotation) else {
            return false;
        };
        self.face == hit.face && self.cursor == hit.cursor && self.distance == hit.distance
    }
}

pub fn direction([yaw, pitch]: [f32; 2]) -> Point {
    let (sy, cy) = f64::from(yaw).to_radians().sin_cos();
    let (sp, cp) = f64::from(pitch).to_radians().sin_cos();
    [-sy * cp, -sp, cy * cp]
}
pub fn rotation(from: Point, to: Point) -> [f32; 2] {
    let [x, y, z]: Point = std::array::from_fn(|i| to[i] - from[i]);
    [
        (-x).atan2(z).to_degrees() as f32,
        (-y).atan2(x.hypot(z)).to_degrees() as f32,
    ]
}

struct Target<'a> {
    db: &'a Registry,
    grid: Grid,
    eye: Point,
    cell: Pos,
    parts: &'a [[u8; 6]],
    reach: f64,
}

fn eye(s: &State) -> Outcome<Point> {
    if s.flight.is_some() || s.motion.active() {
        return Err("LANDING".into());
    }
    let mut at = s.position.ok_or("NOT_CONNECTED")?;
    at[1] += s.motion.physics.eye();
    Ok(at)
}
pub fn reach(s: &State, at: Pos) -> Outcome<Point> {
    let eye = eye(s)?;
    let nearest = std::array::from_fn(|i| {
        let min = f64::from(at[i]);
        eye[i].clamp(min, min + 1.)
    });
    if !navigation::valid(at) || navigation::distance(eye, nearest) > s.motion.physics.block_reach {
        return Err("OUT_OF_REACH".into());
    }
    Ok(eye)
}
fn local(origin: Pos, p: Point) -> Point {
    std::array::from_fn(|i| p[i] - f64::from(origin[i]))
}
fn capture(s: &State, eye: Point, at: Pos) -> Outcome<Grid> {
    if !navigation::valid(at) || (0..3).any(|k| (f64::from(at[k]) + 0.5 - eye[k]).abs() > 6.) {
        return Err("OUT_OF_REACH".into());
    }
    // Include one cell of margin so a quantized look is evaluated through
    // its actual first contact, even at a boundary of the target voxel.
    let start = eye.map(|n| n.floor() as i32);
    let origin = std::array::from_fn(|i| start[i].min(at[i]) - 1);
    let size = std::array::from_fn(|i| start[i].abs_diff(at[i]) as usize + 3);
    Ok(s.world.capture(origin, size))
}

impl<'a> Target<'a> {
    fn new(s: &State, db: &'a Registry, at: Pos) -> Outcome<Self> {
        let eye = reach(s, at)?;
        let grid = capture(s, eye, at)?;
        let id = s.world.get(at).ok_or("UNLOADED")?;
        let parts = db
            .outline(id)
            .filter(|v| !v.is_empty())
            .ok_or("UNKNOWN_OUTLINE")?;
        let eye = local(grid.origin, eye);
        let cell = std::array::from_fn(|i| at[i] - grid.origin[i]);
        Ok(Self {
            db,
            grid,
            eye,
            cell,
            parts,
            reach: s.motion.physics.block_reach,
        })
    }
    fn cast(&self, rotation: [f32; 2]) -> Result<Contact, Option<Pos>> {
        let ray = Ray::new(self.eye, direction(rotation));
        let End::Block(hit) = ray::select(&self.grid, self.db, &ray) else {
            return Err(None);
        };
        if hit.id == UNKNOWN || hit.cell != self.cell {
            return Err(Some(std::array::from_fn(|i| {
                hit.cell[i] + self.grid.origin[i]
            })));
        }
        self.contact(&ray, hit, rotation).ok_or(None)
    }
    fn contact(&self, ray: &Ray, hit: ray::Surface, rotation: [f32; 2]) -> Option<Contact> {
        if hit.id == UNKNOWN || hit.cell != self.cell {
            return None;
        }
        let distance = ray.distance(hit.t);
        if !(1e-5..=self.reach).contains(&distance) {
            return None;
        }
        let cursor = local(self.cell, ray.at(hit.t)).map(|n| n.clamp(0., 1.) as f32);
        // Reject tangencies at two shape faces: the server and client can
        // legitimately break such a tie differently.
        if !self.parts.iter().any(|b| {
            (0..3).all(|k| {
                if k == hit.axis {
                    let face = b[k + if ray.dir[k] < 0. { 3 } else { 0 }];
                    (cursor[k] - f32::from(face) / 32.).abs() < 1e-5
                } else {
                    cursor[k] > f32::from(b[k]) / 32. + 1e-5
                        && cursor[k] < f32::from(b[k + 3]) / 32. - 1e-5
                }
            })
        }) {
            return None;
        }
        let face = [4, 0, 2][hit.axis] + u8::from(ray.dir[hit.axis] < 0.);
        Some(Contact {
            face,
            cursor,
            rotation,
            distance,
            require_look: true,
            anchor: None,
        })
    }
    fn choose(&self, current: [f32; 2], mode: Aim, face: Option<u8>) -> Outcome<Contact> {
        let matches = |c: &Contact| face.is_none_or(|f| c.face == f);
        let initial = self.cast(current);
        if let Ok(hit) = initial
            && matches(&hit)
        {
            return Ok(hit);
        }
        let mut failure = json!({"ok":false,"error":"NO_CLEAR_HIT"});
        let probe = if mode == Aim::Current {
            initial
        } else {
            self.cast(rotation(self.eye, self.cell.map(|n| f64::from(n) + 0.5)))
        };
        if let Err(Some(at)) = probe {
            failure["first"] = json!({"at":at,"state":self.grid.index(at).and_then(|i|self.db.label(self.grid.ids[i]))});
        }
        if mode == Aim::Current {
            return Err(Fault(failure));
        }
        if let Some(mut hit) = probe.ok().filter(matches).or_else(|| self.exposed(face)) {
            hit.require_look = matches!(mode, Aim::Auto | Aim::Edge);
            return Ok(hit);
        }
        if mode == Aim::Implicit
            && face.is_some()
            && let Some(mut hit) = initial
                .ok()
                .or_else(|| probe.ok())
                .or_else(|| self.exposed(None))
        {
            hit.require_look = hit.rotation == current;
            hit.anchor = face;
            let packet = hit.packet().1;
            let point = std::array::from_fn(|i| f64::from(self.cell[i]) + f64::from(packet[i]));
            if navigation::distance(self.eye, point) <= self.reach {
                return Ok(hit);
            }
        }
        Err(Fault(failure))
    }
}

pub fn solve(s: &State, db: &Registry, at: Pos, mode: Aim, face: Option<u8>) -> Outcome<Contact> {
    Target::new(s, db, at)?.choose(s.rotation, mode, face)
}

pub fn probe(s: &State, db: &Registry, at: Pos, face: Option<crate::action::Side>) -> Outcome {
    let scene = Target::new(s, db, at)?;
    let hit = scene.choose(s.rotation, Aim::Auto, face.map(|f| f as u8))?;
    let mut out = hit.report();
    out["at"] = json!(at);
    out["method"] = "proposal".into();
    out["current"] = json!(hit.rotation == s.rotation);
    out["rotation"] = json!(hit.rotation);
    Ok(out)
}

// This only rules out intervening blocks, not other moving actors.
pub fn visible_actor(s: &State, db: &Registry, at: Point) -> bool {
    let Ok(eye) = eye(s) else {
        return false;
    };
    let Ok(grid) = capture(s, eye, [at[0], at[1] + 1., at[2]].map(|n| n.floor() as i32)) else {
        return false;
    };
    let origin = local(grid.origin, eye);
    [1.32, 0.7, 1.58].into_iter().any(|height| {
        let target = [at[0], at[1] + height, at[2]];
        let dir = std::array::from_fn(|i| target[i] - eye[i]);
        let ray = Ray::new(origin, dir);
        match ray::select(&grid, db, &ray) {
            End::Exit(t) => t >= 1.,
            End::Block(hit) => hit.t > 1. + ray::EPS,
            End::Outside => false,
        }
    })
}

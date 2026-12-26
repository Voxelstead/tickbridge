//! Search a face through narrow gaps. The centre of a convex patch is a
//! proposal. A rejected ray supplies an actual foreground rectangle. Cut
//! its shadow out of the remaining patch and try the exposed pieces. Every
//! result still passes the same quantized, first-hit test as a direct look.
use super::{Contact, End, Point, Ray, Target, UNKNOWN, direction, ray, rotation};
use std::collections::VecDeque;

const LIMIT: usize = 128;
const EPS: f64 = 1e-9;

struct Patch {
    axis: usize,
    // Vectors from the eye to one target plane, in cyclic order.
    vertices: Vec<Point>,
}

fn along(a: Point, b: Point, t: f64) -> Point {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
}
fn square(v: Point) -> f64 {
    v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
}

impl Patch {
    fn edges(&self) -> impl Iterator<Item = (Point, Point)> + '_ {
        self.vertices
            .iter()
            .copied()
            .zip(self.vertices.iter().cycle().skip(1).copied())
    }

    fn sample(&self, reach: f64) -> Option<Point> {
        let centre: Point = std::array::from_fn(|i| {
            self.vertices.iter().map(|p| p[i]).sum::<f64>() / self.vertices.len() as f64
        });
        let distance = square(centre).sqrt();
        if distance <= reach {
            return Some(centre);
        }
        // A corner can be within reach when the face centre is not.
        // Project the eye onto the polygon, then move toward its interior.
        let u = (self.axis + 1) % 3;
        let v = (self.axis + 2) % 3;
        let mut nearest = centre;
        let mut inside = true;
        for (a, b) in self.edges() {
            inside &= a[u] * b[v] >= a[v] * b[u];
            let d: Point = std::array::from_fn(|i| b[i] - a[i]);
            let len = square(d);
            if len > EPS * EPS {
                let t = -(a[u] * d[u] + a[v] * d[v]) / len;
                let p = along(a, b, t.clamp(0., 1.));
                if square(p) < square(nearest) {
                    nearest = p;
                }
            }
        }
        if inside {
            nearest[u] = 0.;
            nearest[v] = 0.;
        }
        let min = square(nearest).sqrt();
        (min < reach).then(|| along(nearest, centre, 0.5 * (reach - min) / (distance - min)))
    }

    fn cut(&mut self, side: impl Fn(Point) -> f64, queue: &mut VecDeque<Self>) -> bool {
        // Keep the interior to test the next half-space. The part outside
        // this half-space is already clear of this particular rectangle.
        if self.vertices.iter().all(|&p| side(p) >= -EPS) {
            return true;
        }
        if self.vertices.iter().all(|&p| side(p) <= EPS) {
            return false;
        }
        let mut inner = Vec::with_capacity(self.vertices.len() + 1);
        let mut outer = Vec::with_capacity(self.vertices.len() + 1);
        for (a, b) in self.edges() {
            let (da, db) = (side(a), side(b));
            if da >= 0. {
                inner.push(a);
            }
            if da <= 0. {
                outer.push(a);
            }
            if da * db < 0. {
                let p = along(a, b, da / (da - db));
                inner.push(p);
                outer.push(p);
            }
        }
        if outer.len() >= 3 && queue.len() < LIMIT {
            queue.push_back(Self {
                axis: self.axis,
                vertices: outer,
            });
        }
        self.vertices = inner;
        self.vertices.len() >= 3
    }

    fn subtract(
        mut self,
        beam: &Ray,
        h: ray::Surface,
        parts: &[[u8; 6]],
        queue: &mut VecDeque<Self>,
    ) {
        if h.t <= EPS || self.vertices.len() >= 32 {
            return;
        }
        let k = h.axis;
        let sign = beam.dir[k].signum();
        let depth = h.t * beam.dir[k].abs();
        if depth <= EPS {
            return;
        }
        for b in parts {
            let at = |i: usize, j: usize| f64::from(h.cell[i]) + f64::from(b[i + j]) / 32.;
            let lo: Point = std::array::from_fn(|i| at(i, 0));
            let hi: Point = std::array::from_fn(|i| at(i, 3));
            if !beam
                .span(lo, hi)
                .is_some_and(|(t, _, axis)| axis == k && (t - h.t).abs() < EPS)
            {
                continue;
            }
            // A ray to p intersects this face at t=depth/(sign*p[k]).
            // Require 0<t<=1 and clamp both other coordinates. Multiplying
            // by the positive denominator gives five linear half-spaces.
            if !self.cut(|p| sign * p[k] - depth, queue) {
                return;
            }
            for i in [(k + 1) % 3, (k + 2) % 3] {
                let a = lo[i] - beam.eye[i];
                let b = hi[i] - beam.eye[i];
                if !self.cut(|p| depth * p[i] - a * sign * p[k], queue)
                    || !self.cut(|p| b * sign * p[k] - depth * p[i], queue)
                {
                    return;
                }
            }
            return;
        }
    }
}

impl Target<'_> {
    pub(super) fn exposed(&self, face: Option<u8>) -> Option<Contact> {
        let mut queue = VecDeque::new();
        for b in self.parts {
            let edge = |i: usize, j: usize| {
                f64::from(self.cell[i]) + f64::from(b[i + j]) / 32. - self.eye[i]
            };
            for axis in 0..3 {
                let high = if edge(axis, 0) > 0. {
                    false
                } else if edge(axis, 3) < 0. {
                    true
                } else {
                    continue;
                };
                let normal = [4, 0, 2][axis] + u8::from(high);
                if face.is_some_and(|f| f != normal) {
                    continue;
                }
                let mut vertices = Vec::with_capacity(4);
                for [i, j] in [[0, 0], [3, 0], [3, 3], [0, 3]] {
                    let mut p = [0.; 3];
                    p[axis] = edge(axis, 3 * usize::from(high));
                    p[(axis + 1) % 3] = edge((axis + 1) % 3, i);
                    p[(axis + 2) % 3] = edge((axis + 2) % 3, j);
                    vertices.push(p);
                }
                queue.push_back(Patch { axis, vertices });
            }
        }
        for _ in 0..LIMIT {
            let patch = queue.pop_front()?;
            let Some(point) = patch.sample(self.reach) else {
                continue;
            };
            let angles = rotation([0.; 3], point);
            let beam = Ray::new(self.eye, direction(angles));
            let End::Block(hit) = ray::select(&self.grid, self.db, &beam) else {
                continue;
            };
            if let Some(result) = self.contact(&beam, hit, angles)
                && face.is_none_or(|f| result.face == f)
            {
                return Some(result);
            }
            let boxes = if hit.id == UNKNOWN {
                &[[0, 0, 0, 32, 32, 32]][..]
            } else {
                self.db.outline(hit.id)?
            };
            patch.subtract(&beam, hit, boxes, &mut queue);
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{aim::Aim, model::state, registry::Registry, world::Grid};

    #[test]
    fn reach_can_clip_every_face_centre() {
        let db = Registry::load("26.3").unwrap();
        let mut grid = Grid {
            origin: [0; 3],
            size: [6, 3, 2],
            ids: vec![0; 36],
        };
        let cell = [5, 1, 0];
        let index = grid.index(cell).unwrap();
        let id = state(&db, "stone").unwrap();
        grid.ids[index] = id;
        let mut target = Target {
            db: &db,
            grid,
            eye: [0.6, 0.2, 0.2],
            cell,
            parts: db.outline(id).unwrap(),
            reach: 4.5,
        };
        let hit = target.choose([0., 0.], Aim::Auto, Some(4)).unwrap();
        assert!((4.47..=4.5).contains(&hit.distance));
        assert_eq!(target.cast(hit.rotation).unwrap(), hit);
        target.reach = 4.47;
        assert!(target.exposed(None).is_none());
    }

    #[test]
    fn adaptive_face_search_retains_dense_witnesses() {
        let db = Registry::load("26.3").unwrap();
        let cell = [4, 1, 1];
        let mut grid = Grid {
            origin: [0; 3],
            size: [6, 5, 4],
            ids: vec![0; 120],
        };
        let dest = grid.index(cell).unwrap();
        let id = state(&db, "stone").unwrap();
        grid.ids[dest] = id;
        let mut target = Target {
            db: &db,
            grid,
            eye: [0.5, 1.4, 1.5],
            cell,
            parts: db.outline(id).unwrap(),
            reach: 4.5,
        };
        let names = [
            "air",
            "white_carpet",
            "stone",
            "oak_slab",
            "oak_slab[type=top]",
            "stone_button",
            "oak_fence",
            "glass_pane",
            "oak_stairs[facing=west]",
            "anvil",
            "cobblestone_wall",
            "oak_trapdoor[open=true]",
        ];
        let obstacles = names.map(|name| state(&db, name).unwrap());
        let mut seed = 17_u32;
        let mut draw = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed as usize
        };
        let mut witnessed = 0;
        for i in 0..512 {
            target.eye = [
                0.5,
                0.5 + (draw() % 255) as f64 / 100.,
                0.15 + (draw() % 271) as f64 / 100.,
            ];
            let mut field = Vec::new();
            for at in [[2, 1, 1], [3, 1, 1], [2, 2, 1]] {
                let key = draw() % obstacles.len();
                let index = target.grid.index(at).unwrap();
                target.grid.ids[index] = obstacles[key];
                field.push(names[key]);
            }
            let candidate = target.exposed(Some(4));
            if let Some(hit) = candidate {
                assert_eq!(hit.face, 4);
                assert_eq!(target.cast(hit.rotation).unwrap(), hit);
            }
            let witness = (0..256).find(|n| {
                let p = [
                    4.,
                    1. + ((n % 16) as f64 + 0.5) / 16.,
                    1. + ((n / 16) as f64 + 0.5) / 16.,
                ];
                target
                    .cast(rotation(target.eye, p))
                    .is_ok_and(|h| h.face == 4)
            });
            if witness.is_some() {
                witnessed += 1;
                assert!(
                    candidate.is_some(),
                    "case {i} {:?} {:?} {:?}",
                    target.eye,
                    field,
                    witness
                );
            }
        }
        assert!(witnessed > 50);
        target.eye = [0.5, 1.6, 1.5];
        let index = target.grid.index([3, 1, 1]).unwrap();
        target.grid.ids[index] = UNKNOWN;
        assert!(target.exposed(None).is_none());
    }
}

//! Annotations use the same local frame as the blocks. They carry no
//! world access, observations, construction targets or action authority.
use crate::{
    config::identifier,
    navigation::valid,
    region::Capture,
    server::{Fault, Outcome},
    state::Point,
    world::{Grid, Pos},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

pub type Marks = BTreeMap<String, Mark>;
const MAX: usize = 64;

#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Mark {
    Cell(Pos),
    Area([Pos; 2]),
    Camera(Shot),
}

#[derive(Deserialize, Serialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub struct Shot {
    pub eye: Point,
    pub focus: Point,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fov: Option<f64>,
}
impl Shot {
    fn valid(self) -> bool {
        (1e-6..=4096.).contains(&crate::navigation::distance(self.eye, self.focus))
            && self.fov.is_none_or(|v| (20.0..=115.0).contains(&v))
    }
    pub fn camera(self, grid: &Grid) -> Outcome<(Point, [f32; 2])> {
        let local: Point = std::array::from_fn(|i| self.eye[i] - f64::from(grid.origin[i]));
        if local.iter().any(|n| n.abs() > 2048.) || !self.valid() {
            return Err("INVALID_CAMERA".into());
        }
        Ok((local, crate::aim::rotation(self.eye, self.focus)))
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
pub enum Named<T> {
    Name(String),
    Raw(T),
}
impl<T: Default> Default for Named<T> {
    fn default() -> Self {
        Self::Raw(T::default())
    }
}
impl<T> Named<T> {
    pub fn resolve(self, owner: &Capture, pose: Pose, select: fn(Mark) -> Option<T>) -> Outcome<T> {
        match self {
            Self::Raw(value) => Ok(value),
            Self::Name(name) => {
                let mark = owner
                    .marks()
                    .and_then(|bank| bank.get(&name))
                    .ok_or_else(|| problem("UNKNOWN_MARK", &name))?;
                select(pose.map(*mark)).ok_or_else(|| problem("MARK_TYPE", &name))
            }
        }
    }
}

fn problem(error: &str, key: &str) -> Fault {
    Fault(json!({"ok":false,"error":error,"name":key.chars().take(48).collect::<String>()}))
}

#[derive(Default, Clone, Copy)]
pub struct Pose {
    pub pivot: Pos,
    pub at: Pos,
    pub mirror: bool,
    pub rotate: u16,
}
impl Pose {
    pub fn transform(&self, local: Pos) -> Pos {
        let [mut x, y, mut z]: Pos = std::array::from_fn(|i| local[i] - self.pivot[i]);
        if self.mirror {
            x = -x;
        }
        for _ in 0..self.rotate / 90 {
            (x, z) = (-z, x);
        }
        [x + self.at[0], y + self.at[1], z + self.at[2]]
    }

    pub fn bounds(&self, size: [usize; 3]) -> Outcome<(Pos, [usize; 3])> {
        if self.rotate > 270
            || !self.rotate.is_multiple_of(90)
            || !valid(self.at)
            || (0..3).any(|i| self.pivot[i] < 0 || self.pivot[i] as usize >= size[i])
        {
            return Err("INVALID_TRANSFORM".into());
        }
        let lo = self.transform([0; 3]);
        let hi = self.transform(size.map(|x| x as i32 - 1));
        if !valid(lo) || !valid(hi) {
            return Err("MODEL_BOUNDS".into());
        }
        Ok((
            std::array::from_fn(|i| lo[i].min(hi[i])),
            std::array::from_fn(|i| lo[i].abs_diff(hi[i]) as usize + 1),
        ))
    }

    fn point(&self, local: Point) -> Point {
        // Blocks turn about the centre of the pivot, not its lower corner.
        let [mut x, y, mut z]: Point =
            std::array::from_fn(|i| local[i] - f64::from(self.pivot[i]) - 0.5);
        if self.mirror {
            x = -x
        }
        for _ in 0..self.rotate / 90 {
            (x, z) = (-z, x)
        }
        std::array::from_fn(|i| [x, y, z][i] + 0.5 + f64::from(self.at[i]))
    }
    pub fn map(&self, mark: Mark) -> Mark {
        match mark {
            Mark::Cell(p) => Mark::Cell(self.transform(p)),
            Mark::Area([a, b]) => {
                let (a, b) = (self.transform(a), self.transform(b));
                Mark::Area([
                    std::array::from_fn(|i| a[i].min(b[i])),
                    std::array::from_fn(|i| a[i].max(b[i])),
                ])
            }
            Mark::Camera(c) => Mark::Camera(Shot {
                eye: self.point(c.eye),
                focus: self.point(c.focus),
                ..c
            }),
        }
    }
}
impl Mark {
    pub fn pivot(self) -> Option<Pos> {
        if let Self::Cell(p) = self {
            Some(p)
        } else {
            None
        }
    }
    pub fn area(self) -> Option<[Pos; 2]> {
        match self {
            Self::Cell(p) => Some([p, p]),
            Self::Area(a) => Some(a),
            _ => None,
        }
    }
    pub fn camera(self) -> Option<Shot> {
        if let Self::Camera(c) = self {
            Some(c)
        } else {
            None
        }
    }
    fn valid(self) -> bool {
        let bounded = |p: Pos| p.iter().all(|i| i.unsigned_abs() <= 2048);
        match self {
            Self::Cell(p) => bounded(p),
            Self::Area([a, b]) => bounded(a) && bounded(b) && (0..3).all(|i| a[i] <= b[i]),
            Self::Camera(c) => c.eye.iter().chain(&c.focus).all(|v| v.abs() <= 2048.) && c.valid(),
        }
    }
}

pub fn validate(marks: &Marks) -> Outcome<()> {
    if marks.len() > MAX {
        return Err("MARK_LIMIT".into());
    }
    for (name, mark) in marks {
        if name.len() > 48 || !name.split('.').all(|v| identifier(v, 48)) || !mark.valid() {
            return Err(problem("INVALID_MARK", name));
        }
    }
    Ok(())
}

pub fn merge(
    marks: &mut Marks,
    source: &Capture,
    as_name: Option<&str>,
    pose: Pose,
) -> Outcome<()> {
    let bank = source.marks().ok_or("TEMPLATE_REQUIRED")?;
    if as_name.is_some_and(|s| !identifier(s, 48)) {
        return Err("INVALID_PREFIX".into());
    }
    if marks.len() + bank.len() > MAX {
        return Err("MARK_LIMIT".into());
    }
    for (name, mark) in bank {
        let key = as_name.map_or_else(|| name.clone(), |prefix| format!("{prefix}.{name}"));
        if marks.insert(key.clone(), pose.map(*mark)).is_some() {
            return Err(problem("DUPLICATE_MARK", &key));
        }
    }
    Ok(())
}

impl Capture {
    pub(crate) fn marks(&self) -> Option<&Marks> {
        self.plan
            .as_ref()
            .map(|plan| &plan.marks)
            .or_else(|| self.scene.as_ref().map(|scene| &scene.marks))
    }
    pub fn world_pose(&self) -> Pose {
        Pose {
            at: self.grid.origin,
            ..Pose::default()
        }
    }
    pub fn list_marks(&self, offset: usize, limit: usize) -> Value {
        let mut out = self.meta();
        let pose = self.world_pose();
        let mut page = Marks::new();
        let mut total = 0;
        if let Some(bank) = self.marks() {
            total = bank.len();
            for (name, mark) in bank.iter().skip(offset).take(limit) {
                page.insert(name.clone(), pose.map(*mark));
            }
        }
        if offset + page.len() < total {
            out["next"] = (offset + page.len()).into();
        }
        out["total"] = total.into();
        out["marks"] = json!(page);
        out
    }
}

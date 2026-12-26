//! An instance transforms only its authored cells. Empty margins still define
//! the local frame. Air in the footprint is an edit, unlike a missing target.
use super::{
    Capture, Fault, Grid, Outcome, Player, Pos, Region, Registry, State,
    marks::{self, Mark, Marks, Named, Pose},
    selector,
};
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Template {
    r#ref: String,
    at: Pos,
    #[serde(default)]
    pivot: Named<Pos>,
    #[serde(rename = "as")]
    alias: Option<String>,
    #[serde(default)]
    rotate: u16,
    #[serde(default)]
    mirror: bool,
    #[serde(default)]
    replace: Vec<[String; 2]>,
}

pub(super) struct Instance {
    pose: Pose,
    alias: Option<String>,
    source: Capture,
    replace: BTreeMap<State, State>,
    pub origin: Pos,
    pub size: [usize; 3],
}

pub(super) fn detached(p: &Player, id: String) -> Outcome<Capture> {
    let source = Region {
        r#ref: Some(id),
        ..Default::default()
    }
    .capture(p)?;
    if source
        .plan
        .as_ref()
        .ok_or("TEMPLATE_REQUIRED")?
        .baseline
        .is_some()
    {
        return Err("DETACHED_TEMPLATE_REQUIRED".into());
    }
    Ok(source)
}

impl Template {
    pub fn resolve(self, p: &Player) -> Outcome<Instance> {
        let source = detached(p, self.r#ref)?;
        let pivot = self.pivot.resolve(&source, Pose::default(), Mark::pivot)?;
        let pose = Pose {
            at: self.at,
            pivot,
            rotate: self.rotate,
            mirror: self.mirror,
        };
        let (origin, size) = pose.bounds(source.grid.size)?;
        if self.replace.len() > 32 {
            return Err("REMAP_LIMIT".into());
        }
        let mut replace = BTreeMap::new();
        for [from, to] in &self.replace {
            let source = selector::select(&p.db, from)?;
            if source.len() + replace.len() > selector::LIMIT {
                return Err("REMAP_LIMIT".into());
            }
            let dest = selector::replacement(&p.db, &source, to)?;
            for (a, b) in source.into_iter().zip(dest) {
                if replace.insert(a, b).is_some() {
                    return Err("DUPLICATE_STATE".into());
                }
            }
        }
        Ok(Instance {
            source,
            pose,
            alias: self.alias,
            origin,
            size,
            replace,
        })
    }
}

impl Instance {
    // Stamps append opt-in, namespaced annotations to the parent's
    // local frame. A template carries its annotations by default.
    pub fn stamp_marks(&self, bank: &mut Marks) -> Outcome<()> {
        if self.alias.is_some() {
            marks::merge(bank, &self.source, self.alias.as_deref(), self.pose)?;
        }
        Ok(())
    }
    pub fn template_marks(&self, bank: &mut Marks) -> Outcome<()> {
        marks::merge(bank, &self.source, self.alias.as_deref(), Pose::default())?;
        let relative = Pose {
            at: std::array::from_fn(|i| self.pose.at[i] - self.origin[i]),
            ..self.pose
        };
        for mark in bank.values_mut() {
            *mark = relative.map(*mark)
        }
        Ok(())
    }

    pub fn len(&self) -> usize {
        self.source.grid.ids.len()
    }

    // Resolve only the authored cells. Remap once before orientation or any
    // local edits. Coordinates in a detached plan are relative to its frame.
    pub fn cells(&self) -> impl Iterator<Item = (usize, State)> {
        self.source
            .plan
            .as_ref()
            .unwrap()
            .targets
            .iter()
            .map(|&idx| {
                let i = usize::from(idx);
                let id = self.source.grid.ids[i];
                (i, self.replace.get(&id).copied().unwrap_or(id))
            })
    }

    // Only templates with local overrides need a writable staging grid.
    pub fn local(&self) -> (Grid, Vec<bool>) {
        let src = &self.source.grid;
        let mut out = Grid {
            origin: [0; 3],
            size: src.size,
            ids: src.ids.clone(),
        };
        let mut mask = vec![false; out.ids.len()];
        for (i, id) in self.cells() {
            out.ids[i] = id;
            mask[i] = true;
        }
        (out, mask)
    }

    pub fn place(
        &self,
        db: &Registry,
        cells: impl Iterator<Item = (usize, State)>,
        dst: &mut Grid,
        set: &mut [bool],
        origin: Pos,
    ) -> Outcome<()> {
        for (i, v) in cells {
            let local = self.source.grid.local(i);
            let at = self.pose.transform(local);
            let [x, y, z]: [usize; 3] = std::array::from_fn(|k| (at[k] - origin[k]) as usize);
            if x >= dst.size[0] || y >= dst.size[1] || z >= dst.size[2] {
                return Err(Fault(
                    json!({"ok":false,"error":"OUTSIDE_MODEL","at":at,"local":local}),
                ));
            }
            let j = (y * dst.size[2] + z) * dst.size[0] + x;
            dst.ids[j]=db.orient(v,self.pose.rotate/90,self.pose.mirror)
                .ok_or_else(||Fault(json!({"ok":false,"error":"UNSUPPORTED_ORIENTATION","local":local,"state":db.label(v)})))?;
            set[j] = true;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pivot_and_padding_follow_all_eight_poses() {
        for mirror in [false, true] {
            for rotate in [0, 90, 180, 270] {
                let pose = Pose {
                    at: [-7, 97, 5],
                    pivot: [7, 0, 3],
                    rotate,
                    mirror,
                };
                assert_eq!(pose.transform(pose.pivot), pose.at);
                let (origin, size) = pose.bounds([15, 14, 7]).unwrap();
                assert_eq!(
                    size,
                    if rotate % 180 == 0 {
                        [15, 14, 7]
                    } else {
                        [7, 14, 15]
                    }
                );
                assert_eq!(
                    origin,
                    [
                        pose.at[0] - size[0] as i32 / 2,
                        97,
                        pose.at[2] - size[2] as i32 / 2
                    ]
                );
                let mut unique = std::collections::HashSet::new();
                for x in 0..15 {
                    for z in 0..7 {
                        let p = pose.transform([x, 13, z]);
                        assert!(unique.insert(p));
                        assert!(
                            (0..3).all(|k| p[k] >= origin[k] && p[k] < origin[k] + size[k] as i32)
                        );
                    }
                }
            }
        }
    }
}

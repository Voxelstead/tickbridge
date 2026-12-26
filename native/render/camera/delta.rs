//! Compare the first geometric surface on identical rays. Absolute area
//! counts cannot distinguish a moved silhouette from a preserved one.
//! An unknown hit on either side makes the comparison inconclusive.
use super::{Class, End, MISSING, Stats, Surface, Target};
use serde_json::{Value, json};

#[derive(Default)]
pub(super) struct Change {
    gained: usize,
    lost: usize,
    replaced: usize,
    uncertain: usize,
    first: Option<[usize; 2]>,
}

impl Change {
    pub(super) fn report(&self) -> Value {
        let mut v = json!({"gained":self.gained,"lost":self.lost,"replaced":self.replaced,"uncertain":self.uncertain});
        if let Some(at) = self.first {
            v["first"] = json!(at);
        }
        v
    }

    fn observe(&mut self, old: Option<Surface>, new: Option<Surface>, at: [usize; 2]) -> Class {
        if old.iter().chain(&new).any(|s| s.id == MISSING) {
            self.uncertain += 1;
            return Class::Uncertain;
        }
        let (counter, label) = match (old, new) {
            (None, None) => return Class::Context,
            (Some(_), None) => (&mut self.lost, Class::Loss),
            (None, Some(_)) => (&mut self.gained, Class::Gain),
            (Some(a), Some(b)) if a.cell == b.cell && a.id == b.id && a.axis == b.axis => {
                return Class::Context;
            }
            _ => (&mut self.replaced, Class::Replacement),
        };
        *counter += 1;
        self.first.get_or_insert(at);
        label
    }
}

impl Stats {
    pub(super) fn compare(
        &mut self,
        old: End,
        new: End,
        regions: &[Target],
        at: [usize; 2],
    ) -> Class {
        let hit = |end| {
            if let End::Block(h) = end {
                Some(h)
            } else {
                None
            }
        };
        let (old, new) = (hit(old), hit(new));
        let global = self.delta.observe(old, new, at);
        if regions.is_empty() || matches!(global, Class::Context) {
            return global;
        }
        let mut focus = Class::Context;
        for (target, area) in regions.iter().zip(&mut self.areas) {
            let inside = |h: &Surface| target.contains(h);
            // Unknown in front of a previously visible target is not a
            // confirmed loss, even when outside the target box.
            if old.iter().chain(&new).any(inside) {
                let relevant = |h: &Surface| h.id == MISSING || inside(h);
                focus = area
                    .delta
                    .observe(old.filter(relevant), new.filter(relevant), at);
            }
        }
        focus
    }
}

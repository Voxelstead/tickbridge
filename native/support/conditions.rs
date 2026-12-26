//! Compile local survival conditions once per state. One complete set of
//! providers suffices. A set with a known failure cannot be saved by another
//! unknown, whereas a still possible alternative prevents a false refusal.
use super::{
    AXES, DOWN, UP,
    rules::{self, Need, Rule},
    shift,
};
use crate::{
    registry::Registry,
    world::{Grid, Pos, State, UNKNOWN},
};

type Clause = Vec<Rule>;

fn choices(db: &Registry, id: State) -> Vec<Clause> {
    use Need::*;
    let Some(b) = db.block(id) else {
        return Vec::new();
    };
    let at = |delta, kind| Rule { delta, kind };
    let sides = &AXES[2..];
    let mut groups = Vec::new();
    match b.name.as_str() {
        "scaffolding" => {
            groups.push(vec![at(DOWN, SupportPost)]);
            for &d in sides {
                groups.push(vec![at(d, Cantilever)])
            }
        }
        "vine" => {
            let names = ["up", "west", "east", "north", "south"];
            for (&d, key) in AXES[1..].iter().zip(names) {
                if b.property(id, key) == Some("true") {
                    groups.push(vec![at(d, Attach)])
                }
            }
            if groups.is_empty() {
                groups.push(vec![at([0; 3], Faceless)])
            } else if groups.iter().any(|g| g[0].delta != UP) {
                groups.push(vec![at(UP, Vine)])
            }
        }
        "sugar_cane" => {
            groups.push(vec![at(DOWN, Cane)]);
            for &d in sides {
                groups.push(vec![
                    at(DOWN, Tag("supports_sugar_cane")),
                    at(shift(d, DOWN), Water),
                ])
            }
        }
        "chorus_flower" => {
            groups.push(vec![at(DOWN, Chorus)]);
            groups.push(vec![at(DOWN, Tag("supports_chorus_flower"))]);
            for &d in sides {
                let mut row = vec![at(DOWN, Air)];
                row.extend(
                    sides
                        .iter()
                        .map(|&s| at(s, if s == d { Chorus } else { Air })),
                );
                groups.push(row)
            }
        }
        "chorus_plant" => {
            // A lateral branch needs its own base. A branch point cannot
            // also be enclosed by both an upper and a lower neighbour.
            let mut column = vec![at(DOWN, Branch)];
            column.extend(sides.iter().map(|&d| at(d, NotChorus)));
            groups.push(column);
            groups.push(vec![at(DOWN, Branch), at(UP, Air)]);
            for &d in sides {
                for space in [UP, DOWN] {
                    groups.push(vec![
                        at(d, Chorus),
                        at(shift(d, DOWN), Branch),
                        at(space, Air),
                    ])
                }
            }
        }
        _ => {
            let all: Clause = rules::dependencies(db, id).collect();
            if !all.is_empty() {
                groups.push(all)
            }
        }
    }
    groups
}

pub(super) struct Table<'a> {
    db: &'a Registry,
    // At most one entry per registered state, with zero meaning uncompiled.
    // Avoid allocating a separate vector for every known release state.
    index: Vec<u16>,
    entries: Vec<Vec<Clause>>,
}
impl<'a> Table<'a> {
    pub fn new(db: &'a Registry) -> Self {
        Self {
            db,
            index: vec![0; db.states],
            entries: vec![Vec::new()],
        }
    }
    pub fn get(&mut self, id: State) -> &[Clause] {
        if matches!(id, 0 | UNKNOWN) {
            return &[];
        }
        let Some(slot) = self.index.get_mut(usize::from(id)) else {
            return &[];
        };
        if *slot == 0 {
            // The registry verifies that even the largest release has fewer
            // than u16::MAX states.
            *slot = self.entries.len() as u16;
            self.entries.push(choices(self.db, id));
        }
        &self.entries[usize::from(*slot)]
    }
}

pub(super) fn holds(db: &Registry, grid: &Grid, id: State, p: Pos, r: Rule) -> Option<bool> {
    let j = grid.index(r.provider(p))?;
    r.check(db, id, grid.ids[j])
}

// Prefer a complete witness which still works before the edit. If none is
// known, choose an open candidate, then the most informative failed one.
pub(super) fn select<'a>(
    groups: &'a [Clause],
    db: &Registry,
    id: State,
    grid: &Grid,
    p: Pos,
    prior: Option<&Grid>,
) -> &'a [Rule] {
    if groups.len() <= 1 {
        return groups.first().map_or(&[], Vec::as_slice);
    }
    let mut best = None;
    for set in groups {
        let mut rank = 2;
        let mut met = 0;
        for &r in set {
            match holds(db, grid, id, p, r) {
                Some(true) => met += 1,
                Some(false) => rank = 0,
                None => rank = rank.min(1),
            }
        }
        if rank == 2
            && prior.is_none_or(|g| set.iter().all(|&r| holds(db, g, id, p, r) == Some(true)))
        {
            return set;
        }
        if best.is_none_or(|(key, _)| (rank, met) > key) {
            best = Some(((rank, met), set.as_slice()))
        }
    }
    best.map_or(&[], |(_, set)| set)
}

pub(super) fn valid(groups: &[Clause], db: &Registry, id: State, grid: &Grid, p: Pos) -> bool {
    groups
        .iter()
        .any(|set| set.iter().all(|&r| holds(db, grid, id, p, r) == Some(true)))
}

// The supported cell need not itself change. When switching providers,
// install the new ones before withdrawing any old ones. Unloaded space
// is never evidence for a new support.
pub(super) fn switches(
    db: &Registry,
    table: &mut Table<'_>,
    before: &Grid,
    after: &Grid,
    mut edge: impl FnMut(usize, usize),
) {
    for (i, &id) in after.ids.iter().enumerate() {
        if matches!(id, 0 | UNKNOWN) || before.ids[i] != id {
            continue;
        }
        let options = table.get(id);
        if options.len() < 2 {
            continue;
        }
        let p = after.pos(i);
        let changed = |grid: &Grid, other: &Grid| {
            let set = select(options, db, id, grid, p, Some(other));
            if !set.iter().all(|&r| holds(db, grid, id, p, r) == Some(true)) {
                return vec![];
            }
            set.iter()
                .filter_map(|&r| {
                    let j = grid.index(r.provider(p))?;
                    (grid.ids[j] != other.ids[j] && r.check(db, id, other.ids[j]) != Some(true))
                        .then_some(j)
                })
                .collect::<Vec<_>>()
        };
        let build = changed(after, before);
        if !build.is_empty() {
            for withdraw in changed(before, after) {
                for &provider in &build {
                    edge(provider, withdraw)
                }
            }
        }
    }
}

//! Directional support estimates, independent of Studio write permissions.
//! Build edges from the final materials across layers. Unloaded space and
//! missing shape data never prove air or a support. Paper remains the oracle.
use crate::{
    region::Capture,
    registry::{Block, Registry},
    world::{Grid, Pos, UNKNOWN},
};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const DOWN: Pos = [0, -1, 0];
const UP: Pos = [0, 1, 0];
const AXES: [Pos; 6] = [DOWN, UP, [-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1]];
fn shift(p: Pos, d: Pos) -> Pos {
    std::array::from_fn(|k| p[k] + d[k])
}
mod conditions;
mod rules;
use conditions::{Table, select, valid};
pub(crate) use rules::partners;

// A failed multi-packet edit cannot be atomically rolled back across
// ticks. Before the first write, reject known broken dependencies in the
// complete plan. Leave unresolved or cross-boundary facts to Paper.
pub(crate) fn preflight(db: &Registry, base: &Grid, grid: &Grid) -> crate::server::Outcome<()> {
    let mut table = Table::new(db);
    for (i, &id) in grid.ids.iter().enumerate() {
        if id == 0 || id == UNKNOWN {
            continue;
        }
        let at = grid.pos(i);
        let choices = table.get(id);
        for &check in select(choices, db, id, grid, at, Some(base)) {
            let provider = check.provider(at);
            let Some(j) = grid.index(provider) else {
                continue;
            };
            if check.check(db, id, grid.ids[j]) == Some(false)
                && (id != base.ids[i] || valid(choices, db, id, base, at))
            {
                return Err(crate::server::Fault(
                    json!({"ok":false,"error":"UNSUPPORTED_PLAN","phase":"plan",
                  "source":"estimatedVanilla","changed":0,"at":at,"requires":check.label(),"provider":provider,
                  "state":db.label(id),"actual":db.label(grid.ids[j])}),
                ));
            }
        }
    }
    Ok(())
}

/// Stable Kahn ordering. Keep the original spatial locality among equally
/// ready pieces. A cycle requires regrouping, never a partial schedule.
// Both the signed packet layout and a two-scene comparison use the same
// dependency graph. A support that is valid in both states needs no edge.
// Build providers first. Remove dependents before their providers.
pub(crate) fn schedule(
    db: &Registry,
    before: &Grid,
    after: &Grid,
    count: usize,
    items: impl Iterator<Item = (usize, Pos)> + Clone,
) -> Option<Vec<usize>> {
    graph(db, before, after, count, items)?.order(count)
}

pub(crate) fn graph(
    db: &Registry,
    before: &Grid,
    after: &Grid,
    count: usize,
    items: impl Iterator<Item = (usize, Pos)> + Clone,
) -> Option<Edges> {
    if count < 2 {
        return Some(Edges::default());
    }
    let mut group = vec![u8::MAX; after.ids.len()];
    for (i, p) in items.clone() {
        let j = after.index(p)?;
        if before.ids[j] != after.ids[j] {
            group[j] = i.try_into().ok()?;
        }
    }
    let mut edges = Edges::default();
    dependencies(db, before, after, items.map(|(_, p)| p), |a, b| {
        let (a, b) = (group[a], group[b]);
        if a != u8::MAX && b != u8::MAX {
            edges.add(usize::from(a), usize::from(b))
        }
    })?;
    Some(edges)
}

// A grouped schedule may be cyclic even when separate attachments have
// no cycle. Keep the underlying cell edges available for repacking.
pub(crate) fn dependencies(
    db: &Registry,
    before: &Grid,
    after: &Grid,
    items: impl Iterator<Item = Pos>,
    mut edge: impl FnMut(usize, usize),
) -> Option<()> {
    let mut table = Table::new(db);
    for p in items {
        let at = after.index(p)?;
        if after.ids[at] == before.ids[at] {
            continue;
        }
        for (next, prior, build) in [(after, before, true), (before, after, false)] {
            let id = next.ids[at];
            for &rule in select(table.get(id), db, id, next, p, Some(prior)) {
                let Some(j) = next.index(rule.provider(p)) else {
                    continue;
                };
                if next.ids[j] == prior.ids[j] || rule.check(db, id, prior.ids[j]) == Some(true) {
                    continue;
                }
                if build { edge(j, at) } else { edge(at, j) }
            }
        }
    }
    conditions::switches(db, &mut table, before, after, edge);
    Some(())
}

#[derive(Default)]
pub(crate) struct Edges(BTreeMap<(usize, usize), usize>);
impl Edges {
    pub fn add(&mut self, provider: usize, child: usize) {
        if provider != child {
            *self.0.entry((provider, child)).or_default() += 1;
        }
    }
    pub fn prerequisites(&self, order: &[usize]) -> Vec<u64> {
        debug_assert!(order.len() <= 64);
        let mut rank = vec![0; order.len()];
        for (i, &id) in order.iter().enumerate() {
            rank[id] = i
        }
        let mut masks = vec![0; order.len()];
        for &(from, to) in self.0.keys() {
            masks[rank[to]] |= 1u64 << rank[from]
        }
        masks
    }
    pub fn order(&self, n: usize) -> Option<Vec<usize>> {
        let mut waiting = vec![0usize; n];
        for &(_, to) in self.0.keys() {
            waiting[to] += 1;
        }
        let mut order = Vec::with_capacity(n);
        while order.len() < n {
            let i = waiting.iter().position(|&v| v == 0)?;
            waiting[i] = usize::MAX;
            order.push(i);
            for (&(_, to), _) in self.0.range((i, 0)..=(i, usize::MAX)) {
                waiting[to] -= 1;
            }
        }
        Some(order)
    }
}

pub fn review(c: &Capture, db: &Registry, offset: usize, limit: usize) -> Value {
    let grid = &c.grid;
    let labels = c.scene.as_deref().map_or(&[][..], |s| &s.labels);
    let mut table = Table::new(db);
    let mut checked = 0;
    let mut intrinsic = 0;
    let mut ticking = 0usize;
    let mut missing = BTreeMap::new();
    let mut count = 0;
    let mut unknown = 0;
    let mut unstable = 0;
    let mut newly = 0;
    let mut examples = Vec::new();
    let mut edges = Edges::default();
    let mut kinds = BTreeMap::new();
    for (i, &id) in grid.ids.iter().enumerate() {
        if id == UNKNOWN || id == 0 {
            continue;
        }
        let Some(b) = db.block(id) else {
            continue;
        };
        if b.air() {
            continue;
        }
        count += 1;
        let choices = table.get(id);
        let properties = b.features(id);
        ticking += usize::from(properties.random_ticks());
        if choices.is_empty() {
            if properties.intrinsic_survival() {
                intrinsic += 1
            } else {
                *missing.entry(&b.name).or_insert(0usize) += 1;
            }
            continue;
        }
        checked += 1;
        let at = grid.pos(i);
        let mut problem = None;
        for &check in select(choices, db, id, grid, at, None) {
            let provider = check.provider(at);
            let j = grid.index(provider);
            let other = j.map_or(UNKNOWN, |k| grid.ids[k]);
            let support = check.check(db, id, other);
            if let Some(k) = j
                && !labels.is_empty()
                && labels[k] != 0
                && labels[i] != 0
                && other != 0
                && other != UNKNOWN
                && check.check(db, id, 0) != Some(true)
            {
                edges.add(usize::from(labels[k] - 1), usize::from(labels[i] - 1));
            }
            if support == Some(false) || support.is_none() && problem.is_none() {
                problem = Some((check, provider, other, support));
            }
        }
        let Some((check, provider, other, support)) = problem else {
            continue;
        };
        let index = unstable + unknown;
        let status = if support.is_none() {
            unknown += 1;
            "unknown"
        } else {
            unstable += 1;
            *kinds.entry(check.label()).or_insert(0usize) += 1;
            if let Some(base) = c.plan.as_ref().and_then(|p| p.baseline.as_ref())
                && base.ids[i] == id
                && valid(choices, db, id, base, at)
            {
                newly += 1;
            }
            "unstable"
        };
        if index >= offset && examples.len() < limit {
            examples.push(json!([
                at,
                db.label(id),
                check.label(),
                provider,
                db.label(other),
                status
            ]));
        }
    }
    let mut out = c.meta();
    out["support"] = json!({"basis":"estimatedVanilla","blocks":count,"checked":checked,"intrinsic":intrinsic,"noRule":count-checked-intrinsic,"randomTicks":ticking,
        "unstable":unstable,"unresolved":unknown,"byRule":kinds});
    if !missing.is_empty() {
        let mut missing: Vec<_> = missing.into_iter().collect();
        missing.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
        missing.truncate(8);
        out["support"]["unclassified"] = json!(missing);
    }
    if c.plan.as_ref().is_some_and(|p| p.baseline.is_some()) {
        out["support"]["newlyUnsupportedNeighbours"] = newly.into();
    }
    if !examples.is_empty() {
        out["columns"] = json!(["at", "state", "requires", "provider", "actual", "risk"]);
        out["risks"] = json!(examples);
    }
    if offset + limit < unstable + unknown {
        out["next"] = (offset + limit).into();
    }
    if let Some(s) = &c.scene
        && s.layers > 1
    {
        let order = edges.order(s.layers);
        let cross: usize = edges.0.values().sum();
        let backward: usize = edges
            .0
            .iter()
            .filter(|((a, b), _)| a > b)
            .map(|(_, n)| n)
            .sum();
        let schedule = if order.is_some() {
            "indices"
        } else {
            "regroupCycle"
        };
        out["layers"] =
            json!({"order":order,"status":schedule,"dependencies":cross,"outOfOrder":backward});
        if edges.0.len() <= 64 {
            out["layers"]["edges"] = json!(
                edges
                    .0
                    .iter()
                    .map(|(&(a, b), &n)| [a, b, n])
                    .collect::<Vec<_>>()
            );
        }
    }
    out
}

// Geometry only. Limit memory even on a checkerboard of tiny components.
// Components touch through faces. Unknown neighbours can merge them later.
pub fn components(c: &Capture, db: &Registry, offset: usize, limit: usize) -> Value {
    let grid = &c.grid;
    let mut seen: Vec<bool> = grid
        .ids
        .iter()
        .map(|&id| db.block(id).is_none_or(Block::air))
        .collect();
    let mut total = 0;
    let mut rows = Vec::new();
    let mut stack = Vec::<u32>::new();
    let mut singletons = 0;
    let mut largest = 0;
    let mut blocks = 0;
    for start in 0..seen.len() {
        if seen[start] {
            continue;
        }
        seen[start] = true;
        let mut min = grid.pos(start);
        let mut max = min;
        let (mut n, mut boundary, mut gap) = (0usize, false, false);
        stack.push(start as u32);
        while let Some(i) = stack.pop() {
            let pos = grid.pos(i as usize);
            n += 1;
            for k in 0..3 {
                min[k] = min[k].min(pos[k]);
                max[k] = max[k].max(pos[k]);
            }
            for d in AXES {
                match grid.index(shift(pos, d)) {
                    None => boundary = true,
                    Some(j) if grid.ids[j] == UNKNOWN => gap = true,
                    Some(j) if !seen[j] => {
                        seen[j] = true;
                        stack.push(j as u32);
                    }
                    _ => {}
                }
            }
        }
        singletons += usize::from(n == 1);
        largest = largest.max(n);
        blocks += n;
        if total >= offset && rows.len() < limit {
            rows.push(json!([n, min, max, boundary, gap]));
        }
        total += 1;
    }
    let mut out = c.meta();
    out["connectivity"] = json!({"adjacency":6,"count":total,"largest":largest,"singletons":singletons,"blocks":blocks});
    out["components"] = rows.into();
    out["columns"] = json!(["blocks", "min", "max", "touchesBoundary", "touchesUnknown"]);
    if offset + limit < total {
        out["next"] = (offset + limit).into();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::rules::rule;
    use super::*;
    use crate::{model::state, registry::RELEASES};

    #[test]
    fn supported_pairs_follow_versions_and_directions() {
        for &(version, ..) in RELEASES {
            let db = Registry::load(version).unwrap();
            let check = |name, material| {
                let id = state(&db, name).unwrap();
                rule(&db, id)
                    .unwrap()
                    .check(&db, id, state(&db, material).unwrap())
            };
            assert_eq!(check("dandelion", "grass_block"), Some(true), "{version}");
            assert_eq!(check("poppy", "stone"), Some(false));
            assert_eq!(check("rail", "oak_fence"), Some(false));
            assert_eq!(check("rail", "oak_slab[type=top]"), Some(true));
            assert_eq!(check("oak_wall_sign", "oak_leaves"), Some(true));
            assert_eq!(check("wall_torch", "oak_leaves"), Some(false));
            assert_eq!(check("sand", "torch"), Some(true));
            assert_eq!(check("sand", "water"), Some(false));
            assert_eq!(
                check(
                    "oak_door[half=upper,facing=west]",
                    "oak_door[half=lower,facing=east]"
                ),
                Some(false)
            );
            assert_eq!(
                check("red_bed[part=foot]", "blue_bed[part=head]"),
                Some(false)
            );
            assert_eq!(check("lantern", "oak_slab[type=top]"), Some(true));
            assert_eq!(check("lantern", "oak_slab[type=bottom]"), Some(false));
            assert_eq!(
                check("lantern[hanging=true]", "oak_slab[type=bottom]"),
                Some(true)
            );
            assert_eq!(
                check(
                    "lantern[hanging=true]",
                    if db.protocol >= 773 {
                        "iron_chain"
                    } else {
                        "chain"
                    }
                ),
                Some(true),
                "{version}"
            );
            let id = state(&db, "wall_torch[facing=east]").unwrap();
            let r = rule(&db, id).unwrap();
            assert_eq!(r.provider([0, 5, 0]), [-1, 5, 0]);
            assert_eq!(r.check(&db, id, UNKNOWN), None);
        }
    }
    #[test]
    fn disjunctions_require_one_complete_witness() {
        use crate::world::State;
        let db = Registry::load("26.3").unwrap();
        let name = |s| state(&db, s).unwrap();
        let mut table = Table::new(&db);
        let mut judge = |id: State, floor: State, wet: State| {
            let at = [1, 1, 1];
            let mut g = Grid {
                origin: [0; 3],
                size: [3; 3],
                ids: vec![0; 27],
            };
            let choices = table.get(id);
            g.ids[13] = id;
            g.ids[4] = floor;
            g.ids[3] = wet;
            let set = select(choices, &db, id, &g, at, None);
            assert!(!set.is_empty());
            let mut evidence = Some(true);
            for &r in set {
                let result = conditions::holds(&db, &g, id, at, r);
                if result == Some(false) {
                    return result;
                }
                if result.is_none() {
                    evidence = None
                }
            }
            evidence
        };
        let cane = name("sugar_cane");
        let dirt = name("dirt");
        assert_eq!(judge(cane, dirt, 0), Some(false));
        assert_eq!(judge(cane, dirt, UNKNOWN), None);
        assert_eq!(judge(cane, name("stone"), UNKNOWN), Some(false));
        assert_eq!(judge(cane, cane, UNKNOWN), Some(true));
        for n in [
            "water",
            "water[level=5]",
            "frosted_ice",
            "oak_slab[waterlogged=true]",
        ] {
            assert_eq!(judge(cane, dirt, name(n)), Some(true), "{n}");
        }
        let lily = name("lily_pad");
        assert_eq!(judge(lily, name("water"), 0), Some(true));
        assert_eq!(judge(lily, name("water[level=2]"), 0), Some(false));
        assert_eq!(judge(name("brown_mushroom"), name("stone"), 0), None);
        assert_eq!(judge(name("red_mushroom"), name("glass"), 0), Some(false));
        assert_eq!(judge(name("red_mushroom"), name("podzol"), 0), Some(true));
    }

    #[test]
    fn install_new_support_first_even_if_the_supported_cell_does_not_change() {
        let db = Registry::load("26.3").unwrap();
        let cane = state(&db, "sugar_cane").unwrap();
        let water = state(&db, "water").unwrap();
        let mut a = Grid {
            origin: [0; 3],
            size: [3; 3],
            ids: vec![0; 27],
        };
        a.ids[13] = cane;
        a.ids[4] = state(&db, "dirt").unwrap();
        a.ids[3] = water;
        let mut b = a.clone();
        b.ids[3] = 0;
        b.ids[5] = water;
        let parts = [(0, a.pos(3)), (1, a.pos(5))];
        assert_eq!(
            schedule(&db, &a, &b, 2, parts.into_iter()),
            Some(vec![1, 0])
        );
        assert_eq!(
            schedule(&db, &b, &a, 2, parts.into_iter()),
            Some(vec![0, 1])
        );
        b.ids[5] = 0;
        assert_eq!(
            preflight(&db, &a, &b).unwrap_err().0["error"],
            "UNSUPPORTED_PLAN"
        );
        a.ids[1] = water;
        b.ids[1] = water;
        preflight(&db, &a, &b).unwrap();
        assert_eq!(
            schedule(&db, &a, &b, 2, parts.into_iter()),
            Some(vec![0, 1])
        );
    }

    #[test]
    fn stable_order_with_shared_edges_and_cycles() {
        let mut edges = Edges::default();
        edges.add(1, 0);
        edges.add(1, 0);
        edges.add(2, 1);
        assert_eq!(edges.order(4), Some(vec![2, 1, 0, 3]));
        edges.add(0, 2);
        assert!(edges.order(4).is_none());
    }
}

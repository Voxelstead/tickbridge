//! Choose a small set of work positions for reviewed regions. A visit can
//! process everything within Studio's per-axis range whose supports are
//! ready. The order never authorizes a move, assumes loaded chunks or
//! turns several commits into one atomic operation.
use crate::{
    registry::Registry,
    server::Outcome,
    world::{Grid, Pos},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, VecDeque};

pub(super) type Span = [Pos; 2];
const RANGE: i32 = 48;
const MAX_MASKS: usize = 2048;
const SEARCH_BUDGET: usize = 65536;

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum Request {
    Find(bool),
    Positions(Vec<Pos>),
}

impl Request {
    pub fn enabled(&self) -> bool {
        !matches!(self, Self::Find(false))
    }
    pub fn validate(&self) -> Outcome<()> {
        if let Self::Positions(list) = self
            && (!(1..=64).contains(&list.len())
                || !list.iter().copied().all(crate::navigation::valid))
        {
            return Err("INVALID_WORK_POSITIONS".into());
        }
        Ok(())
    }
}

fn range(spans: &[Span], axis: usize, coord: i32) -> u64 {
    let mut mask = 0;
    for (i, [min, max]) in spans.iter().enumerate() {
        if max[axis] - RANGE <= coord && coord <= min[axis] + RANGE {
            mask |= 1u64 << i
        }
    }
    mask
}

fn standing(db: &Registry, a: &Grid, b: &Grid, idx: usize, plane: usize) -> bool {
    let floor = a.ids[idx];
    if floor == 0 || b.ids[idx] != floor || !db.block(floor).is_some_and(|v| v.floor(floor) == 16) {
        return false;
    }
    [idx + plane, idx + 2 * plane]
        .into_iter()
        .all(|j| a.ids[j] == 0 && b.ids[j] == 0)
}

// Keep one representative per reachable subset. Precompute independent
// x,y,z masks once. The scan is linear even for a four-million cell grid.
fn candidates(
    db: &Registry,
    a: &Grid,
    b: &Grid,
    spans: &[Span],
    mode: &Request,
) -> (Vec<(u64, Pos)>, bool) {
    if let Request::Positions(list) = mode {
        let candidates = list
            .iter()
            .copied()
            .filter_map(|at| {
                let mut mask = (0..3).fold(u64::MAX, |m, k| m & range(spans, k, at[k]));
                // No assumptions about the approach, including operator-provided
                // flying stations. Reject a known change through the avatar.
                for dy in 0..=1 {
                    if let Some(i) = a.index([at[0], at[1] + dy, at[2]])
                        && a.ids[i] != b.ids[i]
                    {
                        mask = 0
                    }
                }
                (mask != 0).then_some((mask, at))
            })
            .collect();
        return (candidates, true);
    }
    let [w, _, d] = a.size;
    let plane = w * d;
    let axes: [Vec<u64>; 3] = std::array::from_fn(|k| {
        (0..a.size[k])
            .map(|v| range(spans, k, a.origin[k] + v as i32))
            .collect()
    });
    let mut sites = BTreeMap::<u64, (usize, Pos)>::new();
    let mut seen = 0;
    let mut complete = true;
    for i in 0..a.ids.len().saturating_sub(2 * plane) {
        if !standing(db, a, b, i, plane) {
            continue;
        }
        let x = i % w;
        let z = i / w % d;
        let mask = axes[0][x] & axes[1][i / plane + 1] & axes[2][z];
        if mask == 0 {
            continue;
        }
        if sites.len() >= MAX_MASKS && mask & !seen == 0 && !sites.contains_key(&mask) {
            complete = false;
            continue;
        }
        seen |= mask;
        let at = a.pos(i + plane);
        // Prefer a broad platform to the top of an isolated column.
        let mut neighbours = 0;
        for dz in z.saturating_sub(1)..=(z + 1).min(d - 1) {
            for dx in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                let j = i / plane * plane + dz * w + dx;
                neighbours += usize::from(standing(db, a, b, j, plane));
            }
        }
        let best = sites.entry(mask).or_insert((0, at));
        if neighbours > best.0 {
            *best = (neighbours, at)
        }
    }
    (
        sites.into_iter().map(|(mask, (_, p))| (mask, p)).collect(),
        complete,
    )
}

// Regions are already in topological order, so one pass computes the
// closure. Completing an available region can only unlock more work.
fn advance(mut done: u64, mut mask: u64, requires: &[u64]) -> u64 {
    mask &= !done;
    while mask != 0 {
        let i = mask.trailing_zeros() as usize;
        if requires[i] & !done == 0 {
            done |= 1u64 << i
        }
        mask &= mask - 1;
    }
    done
}

type Visit = (Pos, u64);
fn choose(sites: &[(u64, Pos)], requires: &[u64], all: u64, budget: usize) -> (Vec<Visit>, bool) {
    if all == 0 {
        return (Vec::new(), true);
    }
    let mut previous = HashMap::from([(0u64, (0u64, [0; 3]))]);
    let mut queue = VecDeque::from([0u64]);
    let mut remaining = budget;
    'search: while let Some(done) = queue.pop_front() {
        for &(mask, at) in sites {
            if remaining == 0 {
                break 'search;
            }
            remaining -= 1;
            let mut next = advance(done, mask, requires);
            if let std::collections::hash_map::Entry::Vacant(slot) = previous.entry(next) {
                slot.insert((done, at));
                if next == all {
                    let mut visits = Vec::new();
                    while next != 0 {
                        let (prior, site) = previous[&next];
                        visits.push((site, next ^ prior));
                        next = prior;
                    }
                    visits.reverse();
                    return (visits, true);
                }
                queue.push_back(next)
            }
        }
    }
    // A wide dependency frontier can have exponentially many subsets.
    // Always return a bounded feasible schedule when every part is covered.
    let mut route = Vec::new();
    let mut done = 0;
    while done != all {
        let mut best = ([0; 3], 0u64);
        for &(mask, at) in sites {
            let gain = advance(done, mask, requires) ^ done;
            if gain.count_ones() > best.1.count_ones() {
                best = (at, gain)
            }
        }
        if best.1 == 0 {
            break;
        }
        done |= best.1;
        route.push(best);
    }
    (route, false)
}

fn indices(mask: u64) -> Vec<usize> {
    (0..64).filter(|i| mask & (1u64 << i) != 0).collect()
}

pub(super) fn plan(
    db: &Registry,
    a: &Grid,
    b: &Grid,
    spans: &[Span],
    mode: &Request,
    requires: &[u64],
) -> Value {
    let source = match mode {
        Request::Find(_) => "unchangedFloor",
        Request::Positions(_) => "supplied",
    };
    let mut report = json!({"basis":source,"axisRange":RANGE});
    let all = if spans.len() == 64 {
        u64::MAX
    } else {
        (1u64 << spans.len()) - 1
    };
    let (sites, complete) = candidates(db, a, b, spans, mode);
    let covered = sites.iter().fold(0, |m, v| m | v.0);
    if covered != all {
        report["uncovered"] = json!(indices(all & !covered));
        return report;
    }
    let (route, optimal) = choose(&sites, requires, all, SEARCH_BUDGET);
    report["minimum"] = (complete && optimal).into();
    report["route"] = Value::Array(
        route
            .into_iter()
            .map(|(at, parts)| json!({"at":at,"regions":indices(parts)}))
            .collect(),
    );
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_cover_avoids_greedy_trap_and_respects_prerequisites() {
        let sites = [(0b001111, [0; 3]), (0b010011, [1; 3]), (0b101100, [2; 3])];
        let (route, exact) = choose(&sites, &[0; 6], 63, 100);
        assert!(exact);
        assert_eq!(route.len(), 2);
        let (greedy, exact) = choose(&sites, &[0; 6], 63, 0);
        assert!(!exact);
        assert_eq!(greedy.len(), 3);
        let (route, exact) = choose(&[(5, [1; 3]), (2, [2; 3])], &[0, 1, 2], 7, 100);
        assert!(exact);
        assert_eq!(route, vec![([1; 3], 1), ([2; 3], 2), ([1; 3], 4)]);
        assert_eq!(advance(0, u64::MAX, &[0; 64]), u64::MAX);
    }
}

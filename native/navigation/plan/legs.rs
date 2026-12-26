//! Partition a frozen route into short goto goals, preserving the route's
//! search bounds. The live client rechecks and replans every leg. A goal
//! does not commit it to using the frozen path or promise an arrival.
use super::{Grid, Registry, Value, Waypoint, json};
use crate::{
    motion::Physics,
    navigation::{MAX_TICKS, MAX_WAYPOINTS, RADIUS, direct, ticks, window},
};

// The graph is acyclic in path order. Minimise leg count, then the
// longest leg in ticks. Balancing the legs avoids tiny tail segments.
// At most MAX_WAYPOINTS edges per node, no additional world queries.
fn split(from: Waypoint, path: &[Waypoint], elapsed: &[usize]) -> Option<Vec<usize>> {
    let n = path.len();
    let mut best = vec![(usize::MAX, usize::MAX, 0); n + 1];
    best[0] = (0, 0, 0);
    for start in 0..n {
        let (legs, longest, _) = best[start];
        if legs == usize::MAX {
            continue;
        }
        let [x, y, z] = if start == 0 { from } else { path[start - 1] }.cell();
        let (mut width, mut climb) = (0, 0);
        for end in start + 1..=(start + MAX_WAYPOINTS).min(n) {
            let t = elapsed[end] - elapsed[start];
            let [u, v, w] = path[end - 1].cell();
            width = width.max((u - x).abs()).max((w - z).abs());
            climb = climb.max((v - y).abs());
            if width > RADIUS || climb > RADIUS || t > MAX_TICKS {
                break;
            }
            let (rise, limit) = window(v - y);
            if climb <= rise && width <= limit {
                best[end] = best[end].min((legs + 1, longest.max(t), start));
            }
        }
    }
    if best[n].0 == usize::MAX {
        return None;
    }
    let mut ends = Vec::with_capacity(best[n].0);
    let mut end = n;
    while end > 0 {
        ends.push(end);
        end = best[end].2;
    }
    ends.reverse();
    Some(ends)
}

pub(super) fn describe(
    grid: &Grid,
    db: &Registry,
    from: Waypoint,
    path: &[Waypoint],
    elapsed: &[usize],
    out: &mut Value,
) {
    let Some(ends) = split(from, path, elapsed) else {
        out["routeOmitted"] = true.into();
        return;
    };
    let mut via = Vec::with_capacity(ends.len());
    let mut costs = Vec::with_capacity(ends.len());
    let mut current = from.center();
    let mut start = 0;
    let pace = Physics::default().pace().expect("default walking pace");
    for end in ends {
        let goal = path[end - 1];
        // An exact level goto first tries a swept straight segment.
        let t = if direct(grid, db, current, goal.center(), pace) {
            ticks(current, goal.center(), pace)
        } else {
            elapsed[end] - elapsed[start]
        };
        via.push(goal);
        costs.push(t);
        start = end;
        current = goal.center();
    }
    out["via"] = json!(via);
    out["legTicks"] = json!(costs);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn balances_horizontal_legs_and_limits_total_ticks() {
        let start = Waypoint(0, 0., 0);
        let path = (1..=58).map(|i| Waypoint(i, 0., 0)).collect::<Vec<_>>();
        let times = |rate: usize| (0..=58usize).map(|n| rate * n).collect::<Vec<usize>>();
        assert_eq!(split(start, &path, &times(5)).unwrap(), [29, 58]);
        assert_eq!(split(start, &path, &times(30)).unwrap().len(), 3);
        assert!(split(start, &path, &times(601)).is_none());
    }
    #[test]
    fn smaller_vertical_window_must_contain_the_entire_detour() {
        // A climb followed by a descent to the start level
        // cannot be represented by one shallow horizontal search.
        let start = Waypoint(0, 0., 0);
        let path = (1..=8)
            .chain((0..8).rev())
            .enumerate()
            .map(|(i, y)| Waypoint(i as i32 + 1, f64::from(y), 0))
            .collect::<Vec<_>>();
        let times = (0..=16).map(|n| n * 12).collect::<Vec<_>>();
        assert_eq!(split(start, &path, &times).unwrap(), [8, 16]);
        assert_eq!(split(start, &[], &[0]).unwrap(), Vec::<usize>::new());
    }
}

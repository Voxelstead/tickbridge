//! Analyse a frozen design without joining, teleporting or reading the live world.
//! A batch shares a capture and one expansion budget. Results stay in request order.
use super::{Destination, Waypoint, find, floor, route, through, walk_cost};
use crate::{
    config::Focus,
    jobs,
    model::marks::Named,
    region::{Capture, Region},
    registry::Registry,
    scene,
    server::{Fault, Outcome, parse},
    state::Player,
    world::{Grid, Pos},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{cmp::Reverse, collections::BinaryHeap};

pub(super) const BUDGET: usize = 131_072;
const MAX_ROUTE: usize = 1024;
type Endpoint = Named<Destination>;
mod legs;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Detail {
    Full,
    Compact,
    Route,
}

impl Detail {
    fn select(value: Option<Value>, batch: bool, bridge: bool) -> Outcome<Self> {
        match value {
            Some(Value::Bool(b)) => Ok(if b { Self::Compact } else { Self::Full }),
            Some(Value::String(s)) if s == "route" && !bridge => Ok(Self::Route),
            None => Ok(if batch { Self::Compact } else { Self::Full }),
            _ => Err("INVALID_ARGUMENTS".into()),
        }
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Goals {
    One(Endpoint),
    Many(Vec<Endpoint>),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Request {
    at: Goals,
    radius: Option<u8>,
    wait_ms: Option<u64>,
    r#ref: Option<String>,
    from: Option<Endpoint>,
    bridge: Option<bool>,
    summary: Option<Value>,
}

pub async fn plan(p: &Player, args: Value, focus: Focus) -> Outcome {
    let Request {
        at,
        radius,
        wait_ms,
        r#ref,
        from,
        bridge,
        summary,
    } = parse(args)?;
    let Some(key) = r#ref else {
        if focus == Focus::Design || from.is_some() || bridge.is_some() || summary.is_some() {
            return Err("REF_REQUIRED".into());
        }
        let Goals::One(Named::Raw(at)) = at else {
            return Err("REF_REQUIRED".into());
        };
        let g = p.state().generation;
        let path = route(p, g, at.resolve(p)?, radius.unwrap_or(1), wait_ms).await?;
        let state = p.state();
        state.check(g)?;
        return Ok(
            json!({"path":path.path,"expanded":path.expanded,"ticks":path.ticks,"source":"plan","marker":state.marker()}),
        );
    };
    let radius = radius.unwrap_or(0);
    let bridge = bridge.unwrap_or(false);
    if focus == Focus::Play || wait_ms.is_some() || radius > 4 || bridge && radius != 0 {
        return Err("INVALID_ARGUMENTS".into());
    }
    let capture = scene::read(
        Region {
            r#ref: Some(key),
            ..Default::default()
        },
        p,
    )?;
    let g = capture.generation;
    let resolve = |at: Endpoint| {
        let point = at
            .resolve(&capture, capture.world_pose(), |m| {
                m.pivot().map(|pos| Destination::Point(pos.into()))
            })?
            .resolve(p)?;
        if !point.valid() {
            return Err(Fault::from("INVALID_DESTINATION"));
        }
        Ok(point)
    };
    let from = resolve(from.ok_or("FROM_REQUIRED")?)?;
    let (goals, batch) = match at {
        Goals::One(one) => (vec![resolve(one)?], false),
        Goals::Many(many) if (1..=16).contains(&many.len()) => (
            many.into_iter().map(resolve).collect::<Outcome<Vec<_>>>()?,
            true,
        ),
        _ => return Err("INVALID_ARGUMENTS".into()),
    };
    let detail = Detail::select(summary, batch, bridge)?;
    let permit = capture.scene.as_ref().map(|_| jobs::media()).transpose()?;
    let db = p.db.clone();
    let result = jobs::compute("SEARCH_FAILED", move || -> Outcome {
        let _slot = permit;
        let mut expanded = 0;
        let grid = capture.grid.as_ref();
        let from = surface(grid, &db, from)?;
        let mut paths = if bridge {
            bridges(
                grid,
                &db,
                from,
                &goals,
                detail == Detail::Compact,
                &mut expanded,
            )?
        } else {
            goals
                .into_iter()
                .map(|goal| walk(grid, &db, from, goal, radius, detail, &mut expanded))
                .collect()
        };
        let mut out = if batch {
            let reached = paths.iter().filter(|v| v["ok"] == true).count();
            json!({"paths": paths, "reached": reached})
        } else {
            paths.pop().ok_or("INVALID_DESTINATION")?
        };
        provenance(&capture, &mut out, from, expanded, bridge);
        if out["ok"] == false {
            Err(Fault(out))
        } else {
            Ok(out)
        }
    })
    .await?;
    if p.state().generation != g {
        return Err("STALE_MARKER".into());
    }
    result
}

struct Walk {
    path: Vec<Waypoint>,
    ticks: usize,
    elapsed: Vec<usize>,
}

// Share the dry-body preflight with the actual path tool. Viewpoints
// are standing positions, including both endpoints of the frozen walk.
pub(crate) fn viewpoints(
    grid: &Grid,
    db: &Registry,
    from: Waypoint,
    goal: Waypoint,
) -> Outcome<(Vec<Waypoint>, usize)> {
    if !from.valid() || !goal.valid() {
        return Err("INVALID_DESTINATION".into());
    }
    let start = surface(grid, db, from)?;
    let Walk {
        mut path, ticks, ..
    } = checked(grid, db, start, goal, 0, Detail::Compact, &mut 0)?;
    if path.is_empty() || path.len() >= 192 {
        return Err("WALK_LENGTH".into());
    }
    path.insert(0, start);
    Ok((path, ticks))
}

fn checked(
    grid: &Grid,
    db: &Registry,
    from: Waypoint,
    goal: Waypoint,
    radius: u8,
    detail: Detail,
    expanded: &mut usize,
) -> Outcome<Walk> {
    if *expanded >= BUDGET {
        return Err("SEARCH_LIMIT".into());
    }
    let path = find(
        grid,
        db,
        Some(from),
        goal,
        radius,
        expanded,
        Default::default(),
    )?
    .ok_or("NO_KNOWN_PATH")?;
    let suggest = detail == Detail::Route && path.len() <= MAX_ROUTE;
    let mut elapsed = Vec::new();
    if suggest {
        elapsed.reserve_exact(path.len() + 1);
        elapsed.push(0);
    }
    let ticks = walk_cost(grid, db, from.center(), &path, Default::default(), |t| {
        if suggest {
            elapsed.push(t)
        }
    })?;
    Ok(Walk {
        path,
        ticks,
        elapsed,
    })
}

fn walk(
    grid: &Grid,
    db: &Registry,
    from: Waypoint,
    goal: Waypoint,
    radius: u8,
    detail: Detail,
    expanded: &mut usize,
) -> Value {
    let mut search = || -> Outcome {
        let Walk {
            path,
            ticks,
            elapsed,
        } = checked(grid, db, from, goal, radius, detail, expanded)?;
        let suggest = !elapsed.is_empty();
        let mut out = json!({"ok":true,"at":goal,"end":path.last().unwrap_or(&from),
            "steps":path.len(),"ticks":ticks});
        if suggest {
            legs::describe(grid, db, from, &path, &elapsed, &mut out)
        } else {
            include_path(&mut out, &path, detail == Detail::Compact);
        }
        Ok(out)
    };
    search().unwrap_or_else(|Fault(mut row)| {
        // Keep the failed stride. Source belongs to the enclosing capture.
        if let Some(obj) = row.as_object_mut() {
            obj.remove("source");
        }
        row["goal"] = json!(goal);
        row
    })
}

fn provenance(c: &Capture, out: &mut Value, from: Waypoint, expanded: usize, bridge: bool) {
    out["source"] = c.source().into();
    out["ref"] = json!(c.id);
    out["from"] = json!(from);
    out["expanded"] = expanded.into();
    if let Some(info) = &c.scene {
        out["assumedAir"] = info.assumed.into();
        out["unknown"] = info.unknown.into();
    }
    if bridge {
        out["hypothetical"] = true.into();
    }
}

fn surface(grid: &Grid, db: &Registry, point: Waypoint) -> Outcome<Waypoint> {
    use crate::world::Blocks;
    let [x, y, z] = point.cell();
    let at = |h| grid.get([x, h, z]).unwrap_or(crate::world::UNKNOWN);
    let top = floor(db, at(y - 1), at(y))
        .filter(|n| (0..16).contains(n))
        .ok_or("UNKNOWN_OR_UNSAFE_START")?;
    let start = Waypoint(x, f64::from(y) + f64::from(top) / 16., z);
    if point.1.fract() != 0. && point != start {
        return Err("START_HEIGHT".into());
    }
    if !super::can_stand(grid, db, start.center()) {
        return Err("UNKNOWN_OR_UNSAFE_START".into());
    }
    Ok(start)
}

fn include_path(out: &mut Value, path: &[Waypoint], summary: bool) {
    if !summary {
        if path.len() <= MAX_ROUTE {
            out["path"] = json!(path);
        } else {
            out["pathOmitted"] = true.into();
        }
    }
}

// A single Dijkstra pass over the selected floor answers all objectives.
// The tuple orders material first, then travel. A scalar penalty can prefer a
// wasteful shortcut on large maps. Unknown, fluids and partial floors stay blocked.
fn bridges(
    grid: &Grid,
    db: &Registry,
    from: Waypoint,
    goals: &[Waypoint],
    summary: bool,
    expanded: &mut usize,
) -> Outcome<Vec<Value>> {
    let [width, _, depth] = grid.size;
    let [x, y, z] = from.cell();
    if from.1.fract() != 0. || goals.iter().any(|g| g.1 != from.1) {
        return Err("LEVEL_FLOOR_REQUIRED".into());
    }
    let area = width * depth;
    let ground = grid
        .index([grid.origin[0], y - 1, grid.origin[2]])
        .ok_or("START_OUT_OF_RANGE")?;
    if ground + area * 3 > grid.ids.len() {
        return Err("LEVEL_FLOOR_REQUIRED".into());
    }
    let cost = |i: usize| -> Option<u32> {
        let id = grid.ids[ground + i];
        if !through(db, grid.ids[ground + i + area])
            || !through(db, grid.ids[ground + i + 2 * area])
        {
            return None;
        }
        let b = db.block(id)?;
        if b.air() {
            Some(1)
        } else if b.floor(id) == 16 {
            Some(0)
        } else {
            None
        }
    };
    let slot = |x, z| grid.index([x, y - 1, z]).map(|k| k - ground);
    let start = slot(x, z).ok_or("START_OUT_OF_RANGE")?;
    if cost(start) != Some(0) {
        return Err("LEVEL_FLOOR_REQUIRED".into());
    }
    let mut pending = goals
        .iter()
        .filter_map(|g| slot(g.0, g.2))
        .filter(|&i| cost(i) == Some(0))
        .collect::<Vec<_>>();
    let mut dist = vec![(u32::MAX, u32::MAX); area];
    let mut prev = vec![u32::MAX; area];
    let mut queue = BinaryHeap::new();
    dist[start] = (0, 0);
    queue.push(Reverse((0, 0, start)));
    while let Some(Reverse((blocks, steps, i))) = queue.pop() {
        if dist[i] != (blocks, steps) {
            continue;
        }
        pending.retain(|&j| j != i);
        if pending.is_empty() || *expanded >= BUDGET {
            break;
        }
        *expanded += 1;
        let (x, z) = (i % width, i / width);
        for (dx, dz) in [(0, -1), (-1, 0), (1, 0), (0, 1)] {
            let nx = x.wrapping_add_signed(dx);
            let nz = z.wrapping_add_signed(dz);
            if nx >= width || nz >= depth {
                continue;
            }
            let j = nz * width + nx;
            let Some(extra) = cost(j) else {
                continue;
            };
            let next = (blocks + extra, steps + 1);
            if next < dist[j] {
                dist[j] = next;
                prev[j] = i as u32;
                queue.push(Reverse((next.0, next.1, j)));
            }
        }
    }
    Ok(goals
        .iter()
        .map(|&goal| {
            let fail =
                |reason| json!({"ok":false,"at":goal,"error":"NO_KNOWN_PATH","reason":reason});
            let Some(mut i) = slot(goal.0, goal.2) else {
                return fail("bounds");
            };
            if cost(i) != Some(0) {
                return fail("landing");
            }
            if pending.contains(&i) {
                if *expanded >= BUDGET {
                    return json!({"ok":false,"at":goal,"error":"SEARCH_LIMIT"});
                }
                return fail("disconnected");
            }
            let (blocks, steps) = dist[i];
            let mut path = (!summary && steps as usize <= MAX_ROUTE)
                .then(|| Vec::with_capacity(steps as usize));
            let mut runs = Vec::<[Pos; 2]>::new();
            let mut last = None;
            while i != start && (path.is_some() || blocks != 0) {
                let pos = grid.pos(ground + i);
                if cost(i) == Some(1) {
                    if let Some([a, b]) = runs.last_mut()
                        && Some(*a) == last
                        && (a == b || (a[0] == b[0]) == (pos[0] == a[0]))
                    {
                        *a = pos;
                    } else {
                        runs.push([pos, pos]);
                    }
                    last = Some(pos);
                } else {
                    last = None;
                }
                if let Some(path) = &mut path {
                    path.push(Waypoint(pos[0], from.1, pos[2]));
                }
                i = prev[i] as usize;
            }
            let mut out = json!({"ok":true,"at":goal,"steps":steps,"missing":blocks});
            if !runs.is_empty() {
                runs.reverse();
                if runs.len() > 64 {
                    out["runsOmitted"] = runs.len().into();
                } else {
                    out["runs"] = json!(runs);
                }
            }
            if let Some(mut path) = path {
                path.reverse();
                out["path"] = json!(path);
            } else if !summary {
                out["pathOmitted"] = true.into();
            }
            out
        })
        .collect())
}

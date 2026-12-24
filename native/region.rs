//! Small immutable per-player snapshots. Capture once, summarize, compare
//! and render after releasing the session lock.
use crate::{
    expect::name_valid,
    navigation::valid,
    registry::Registry,
    server::{Outcome, parse},
    state::{Player, Snapshot, State},
    world::{Grid, Pos, UNKNOWN},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

const MAX_SNAPSHOTS: usize = 8;
const TTL: Duration = Duration::from_secs(300);

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Region {
    pub origin: Option<Pos>,
    pub size: Option<[usize; 3]>,
    pub r#ref: Option<String>,
}

pub struct Capture {
    pub id: String,
    pub grid: Arc<Grid>,
    pub generation: u64,
    pub time: Instant,
    pub plan: Option<Arc<crate::model::Plan>>,
}

impl Region {
    pub fn capture(self, p: &Player) -> Outcome<Capture> {
        let mut s = p.state();
        self.capture_locked(&mut s)
    }
    pub(crate) fn capture_locked(self, s: &mut State) -> Outcome<Capture> {
        let generation = s.generation;
        if let Some(id) = self.r#ref {
            if self.origin.is_some() || self.size.is_some() {
                return Err("REF_OR_BOUNDS".into());
            }
            let index = s
                .snapshots
                .iter()
                .position(|e| e.id == id && e.time.elapsed() <= TTL)
                .ok_or("STALE_REGION")?;
            // Comparing the same baseline against fresh captures must not
            // evict it. Promote by use without renewing its original age.
            let hit = s.snapshots.remove(index).ok_or("STALE_REGION")?;
            let capture = Capture {
                id,
                grid: hit.grid.clone(),
                generation,
                time: hit.time,
                plan: hit.plan.clone(),
            };
            s.snapshots.push_back(hit);
            return Ok(capture);
        }
        let grid = self.live(s)?;
        Ok(Capture::store(s, grid, None))
    }

    pub fn live(&self, s: &State) -> Outcome<Arc<Grid>> {
        if !s.ready() {
            return Err("NOT_CONNECTED".into());
        }
        let (origin, size) = self.bounds(s)?;
        Ok(Arc::new(s.world.capture(origin, size)))
    }

    fn bounds(&self, s: &State) -> Outcome<(Pos, [usize; 3])> {
        let size = self.size.unwrap_or([17, 9, 17]);
        if size.iter().any(|&v| !(1..=128).contains(&v)) || size.iter().product::<usize>() > 65536 {
            return Err("REGION_LIMIT".into());
        }
        let pos = s.feet().ok_or("NOT_CONNECTED")?;
        let origin = self
            .origin
            .unwrap_or_else(|| std::array::from_fn(|i| pos[i] - (size[i] / 2) as i32));
        if !valid(origin) || !valid(std::array::from_fn(|i| origin[i] + size[i] as i32 - 1)) {
            return Err("INVALID_BOUNDS".into());
        }
        Ok((origin, size))
    }

    pub async fn wait(&mut self, p: &Player, ms: u64) -> Outcome<(u64, bool)> {
        if self.r#ref.is_some() {
            return Err("WAIT_REQUIRES_BOUNDS".into());
        }
        let ((origin, size), g) = {
            let s = p.state();
            (self.bounds(&s)?, s.generation)
        };
        self.origin = Some(origin);
        let wait = p
            .until(
                Duration::from_millis(crate::expect::timeout(Some(ms))?),
                |s| {
                    s.check(g)?;
                    Ok(s.world.covers(origin, size).then_some(()))
                },
            )
            .await;
        if let Err(code) = wait
            && code != "TIMEOUT"
        {
            return Err(code.into());
        }
        Ok((g, wait.is_err()))
    }
}

impl Capture {
    pub fn store(s: &mut State, grid: Arc<Grid>, plan: Option<Arc<crate::model::Plan>>) -> Self {
        let time = Instant::now();
        let id = uuid::Uuid::new_v4().to_string();
        if s.snapshots.len() >= MAX_SNAPSHOTS {
            s.snapshots
                .retain(|entry| time.duration_since(entry.time) <= TTL);
            if s.snapshots.len() >= MAX_SNAPSHOTS {
                s.snapshots.pop_front();
            }
        }
        s.snapshots.push_back(Snapshot {
            id: id.clone(),
            grid: grid.clone(),
            time,
            plan: plan.clone(),
        });
        Self {
            id,
            grid,
            generation: s.generation,
            time,
            plan,
        }
    }
    pub fn source(&self) -> &'static str {
        if self.plan.is_some() {
            "simulation"
        } else {
            "client"
        }
    }
    pub fn meta(&self) -> Value {
        let unknown = self.grid.ids.iter().filter(|&&id| id == UNKNOWN).count();
        json!({"ref":self.id,"source":self.source(),"ageMs":self.time.elapsed().as_millis(),"origin":self.grid.origin,
            "size":self.grid.size,"known":self.grid.ids.len()-unknown,"unknown":unknown})
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Survey {
    #[serde(rename = "waitMs")]
    wait_ms: Option<u64>,
    origin: Option<Pos>,
    size: Option<[usize; 3]>,
    r#ref: Option<String>,
    points: Option<Vec<Pos>>,
    find: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
    format: Option<Format>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Format {
    Palette,
    Runs,
    Heights,
}

fn bounds(offset: Option<usize>, limit: Option<usize>) -> Outcome<(usize, usize)> {
    let (offset, limit) = (offset.unwrap_or(0), limit.unwrap_or(32));
    if offset > 65536 || !(1..=128).contains(&limit) {
        return Err("INVALID_PAGE".into());
    }
    Ok((offset, limit))
}

pub async fn survey(p: &Player, args: Value) -> Outcome {
    let Survey {
        wait_ms,
        origin,
        size,
        r#ref,
        points,
        find,
        offset,
        limit,
        format,
    } = parse(args)?;
    if let Some(points) = points {
        if points.is_empty()
            || points.len() > 128
            || !points.iter().copied().all(valid)
            || origin.is_some()
            || size.is_some()
            || r#ref.is_some()
            || find.is_some()
            || format.is_some()
            || offset.is_some()
            || limit.is_some()
            || wait_ms.is_some()
        {
            return Err("INVALID_POINTS".into());
        }
        let s = p.state();
        if !s.ready() {
            return Err("NOT_CONNECTED".into());
        }
        let names: Vec<_> = points
            .into_iter()
            .map(|pos| s.world.get(pos).and_then(|id| p.db.label(id)))
            .collect();
        return Ok(json!({"source":"client","states":names,"marker":s.marker(),"cursor":s.seq}));
    }
    let (offset, limit) = bounds(offset, limit)?;
    if find
        .as_ref()
        .is_some_and(|v| !name_valid(v) || format.is_some())
    {
        return Err("INVALID_FILTER".into());
    }
    let mut region = Region {
        origin,
        size,
        r#ref,
    };
    let (capture, timed_out) = if let Some(ms) = wait_ms {
        let (g, timed_out) = region.wait(p, ms).await?;
        let mut s = p.state();
        s.check(g)?;
        (region.capture_locked(&mut s)?, timed_out)
    } else {
        (region.capture(p)?, false)
    };
    let db = p.db.clone();
    let g = capture.generation;
    let mut result = crate::jobs::compute("SURVEY_FAILED", move || {
        summarize(
            &capture,
            &db,
            format.unwrap_or(Format::Palette),
            find.as_deref(),
            offset,
            limit,
        )
    })
    .await?;
    let s = p.state();
    if s.generation != g {
        return Err("STALE_MARKER".into());
    }
    result["marker"] = s.marker();
    if timed_out {
        result["timedOut"] = true.into()
    }
    Ok(result)
}

pub fn summary(c: &Capture, db: &Registry) -> Value {
    summarize(c, db, Format::Palette, None, 0, 24)
}

fn summarize(
    c: &Capture,
    db: &Registry,
    format: Format,
    find: Option<&str>,
    offset: usize,
    limit: usize,
) -> Value {
    let grid = &c.grid;
    let mut out = c.meta();
    let mut rows = Vec::with_capacity(limit);
    let mut total = 0;
    let mut emit = |v: &dyn Fn() -> Value| {
        if total >= offset && rows.len() < limit {
            rows.push(v())
        }
        total += 1;
    };
    let key = if let Some(name) = find {
        for (i, &id) in grid.ids.iter().enumerate() {
            if db.block(id).is_some_and(|b| b.name == name) {
                emit(&|| json!(grid.pos(i)))
            }
        }
        "matches"
    } else {
        match format {
            Format::Palette => {
                let mut counts = vec![0u32; db.states];
                let mut unique = Vec::new();
                for &id in &grid.ids {
                    if id == UNKNOWN {
                        continue;
                    }
                    let n = &mut counts[id as usize];
                    if *n == 0 {
                        unique.push(id)
                    }
                    *n += 1;
                }
                unique.sort_unstable_by_key(|&id| (std::cmp::Reverse(counts[id as usize]), id));
                for id in unique {
                    emit(&|| json!([db.label(id), counts[id as usize]]))
                }
                "palette"
            }
            Format::Runs => {
                let mut index = 0;
                while index < grid.ids.len() {
                    let state = grid.ids[index];
                    let n = grid.ids[index..]
                        .iter()
                        .take_while(|&&id| id == state)
                        .count();
                    emit(&|| json!([index, n, db.label(state)]));
                    index += n;
                }
                "runs"
            }
            Format::Heights => {
                let [w, h, d] = grid.size;
                for z in 0..d {
                    emit(&|| {
                        let heights: Vec<_> = (0..w)
                            .map(|x| {
                                for y in (0..h).rev() {
                                    let Some(b) = db.block(grid.at(x, y, z)) else {
                                        return Value::Null;
                                    };
                                    if !b.air() {
                                        return Value::from(grid.origin[1] + y as i32);
                                    }
                                }
                                Value::from("air")
                            })
                            .collect();
                        Value::Array(heights)
                    })
                }
                "heights"
            }
        }
    };
    if offset + rows.len() < total {
        out["next"] = (offset + rows.len()).into()
    }
    out["total"] = total.into();
    out[key] = Value::Array(rows);
    out
}

pub async fn compare(p: &Player, args: Value) -> Outcome {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Request {
        r#ref: String,
        against: Option<String>,
        offset: Option<usize>,
        limit: Option<usize>,
    }
    let Request {
        r#ref,
        against,
        offset,
        limit,
    } = parse(args)?;
    let (offset, limit) = bounds(offset, limit)?;
    let old = Region {
        r#ref: Some(r#ref),
        ..Region::default()
    }
    .capture(p)?;
    let new = if let Some(id) = against {
        Region {
            r#ref: Some(id),
            ..Region::default()
        }
    } else {
        Region {
            origin: Some(old.grid.origin),
            size: Some(old.grid.size),
            r#ref: None,
        }
    }
    .capture(p)?;
    if old.generation != new.generation
        || old.grid.origin != new.grid.origin
        || old.grid.size != new.grid.size
    {
        return Err("REGION_MISMATCH".into());
    }
    let db = p.db.clone();
    let g = new.generation;
    let result=crate::jobs::compute("COMPARISON_FAILED",move||{
        let mut changes=Vec::new();
        let (mut changed,mut known,mut lost,mut gained)=(0,0,0,0);
        for (i,(&a,&b)) in old.grid.ids.iter().zip(&new.grid.ids).enumerate(){
            if a==UNKNOWN||b==UNKNOWN{
                if a!=b{if a==UNKNOWN{gained+=1}else{lost+=1}}
                continue
            }
            known+=1;
            if a==b{continue}
            if changed>=offset&&changes.len()<limit{changes.push(json!([old.grid.pos(i),db.label(a),db.label(b)]))}
            changed+=1;
        }
        let mut result=json!({"ref":old.id,"against":new.id,"sources":[old.source(),new.source()],"compared":known,"lost":lost,"gained":gained,
            "unknown":old.grid.ids.len()-known,"changed":changed,"changes":changes,
            "equal":if changed>0{Value::Bool(false)}else if known==old.grid.ids.len(){Value::Bool(true)}else{Value::Null}});
        if offset+changes.len()<changed{result["next"]=(offset+changes.len()).into()}
        result
    }).await?;
    if p.state().generation != g {
        return Err("STALE_MARKER".into());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reuse_preserves_the_original_lifetime_and_drops_unused_entries() {
        let db = Registry::load("26.4.1").unwrap();
        let mut s = State::new(&db, 0, 1);
        let g = Arc::new(Grid {
            origin: [0; 3],
            size: [1; 3],
            ids: vec![0],
        });
        let baseline = Capture::store(&mut s, g.clone(), None);
        let old = Capture::store(&mut s, g.clone(), None);
        let select = |id: &str| Region {
            r#ref: Some(id.to_owned()),
            ..Default::default()
        };
        for _ in 0..3 * MAX_SNAPSHOTS {
            let active = select(&baseline.id).capture_locked(&mut s).unwrap();
            assert_eq!(baseline.time, active.time);
            Capture::store(&mut s, g.clone(), None);
        }
        assert_eq!(s.snapshots.len(), MAX_SNAPSHOTS);
        assert!(select(&old.id).capture_locked(&mut s).is_err());
        if let Some(expired) = baseline.time.checked_sub(TTL + Duration::from_secs(1)) {
            s.snapshots
                .iter_mut()
                .find(|e| e.id == baseline.id)
                .unwrap()
                .time = expired;
            assert!(select(&baseline.id).capture_locked(&mut s).is_err());
        }
    }
    #[test]
    fn coverage_and_pages() {
        let db = Registry::load("26.4.1").unwrap();
        let c = Capture {
            id: "a".into(),
            grid: Arc::new(Grid {
                origin: [-1, 2, 3],
                size: [3, 2, 1],
                ids: vec![0, 1, 1, 0, 0, UNKNOWN],
            }),
            generation: 1,
            plan: None,
            time: Instant::now(),
        };
        let result = summarize(&c, &db, Format::Runs, None, 1, 1);
        assert_eq!(result["runs"], json!([[1, 2, "stone"]]));
        assert_eq!(result["next"], 2);
        assert_eq!(result["unknown"], 1);
        assert_eq!(
            summarize(&c, &db, Format::Heights, None, 0, 10)["heights"],
            json!([["air", 2, null]])
        );
        assert_eq!(
            summarize(&c, &db, Format::Palette, Some("stone"), 1, 1)["matches"],
            json!([[1, 2, 3]])
        );
    }
}

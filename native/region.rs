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

pub(crate) mod materials;
mod reader;
pub(crate) use reader::Readback;

const MAX_SNAPSHOTS: usize = 8;
const TTL: Duration = Duration::from_secs(300);
const KEEP: Duration = Duration::from_secs(3600);
const LIBRARY_CELLS: usize = 1 << 20;
const LIBRARY_SIZE: usize = 32;

pub fn library(p: &Player, key: &str) -> Outcome {
    let mut s = p.state();
    s.templates.retain(|t| t.time.elapsed() < KEEP);
    if key != "list" {
        if uuid::Uuid::parse_str(key).is_err() {
            return Err("INVALID_TEMPLATE_REF".into());
        }
        let n = s.templates.len();
        s.templates.retain(|e| e.id != key);
        return Ok(json!({"released":n != s.templates.len()}));
    }
    let entries: Vec<_> = s
        .templates
        .iter()
        .map(|t| {
            json!({"ref":t.id,"size":t.grid.size,
        "targets":t.plan.as_ref().map(|m|m.targets.len()),
        "remainingMs":KEEP.saturating_sub(t.time.elapsed()).as_millis()})
        })
        .collect();
    Ok(
        json!({"source":"simulation","cells":s.templates.iter().map(|t|t.grid.ids.len()).sum::<usize>(),
        "maxCells":LIBRARY_CELLS,"maxTemplates":LIBRARY_SIZE,"templates":entries}),
    )
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Region {
    pub origin: Option<Pos>,
    pub size: Option<[usize; 3]>,
    pub r#ref: Option<String>,
}

#[derive(Clone)]
pub struct Capture {
    pub scene: Option<Arc<crate::scene::Info>>,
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
            if let Some(t) = s
                .templates
                .iter()
                .find(|t| t.id == id && t.time.elapsed() < KEEP)
            {
                return Ok(Capture {
                    scene: None,
                    id,
                    grid: t.grid.clone(),
                    generation,
                    time: t.time,
                    plan: t.plan.clone(),
                });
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
                scene: None,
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
        Self::wait_at(p, ms, g, origin, size).await
    }
    pub(crate) async fn wait_at(
        p: &Player,
        ms: u64,
        g: u64,
        origin: Pos,
        size: [usize; 3],
    ) -> Outcome<(u64, bool)> {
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
    // A held design has no baseline or world ownership. Never silently evict
    // earlier explicit assets, or push them through the observation LRU.
    pub fn retain(s: &mut State, grid: Arc<Grid>, plan: Arc<crate::model::Plan>) -> Outcome<Self> {
        if plan.baseline.is_some() {
            return Err("DETACHED_TEMPLATE_REQUIRED".into());
        }
        s.templates.retain(|t| t.time.elapsed() < KEEP);
        if s.templates.len() >= LIBRARY_SIZE
            || grid.ids.len() + s.templates.iter().map(|t| t.grid.ids.len()).sum::<usize>()
                > LIBRARY_CELLS
        {
            return Err("TEMPLATE_LIBRARY_FULL".into());
        }
        let time = Instant::now();
        let id = uuid::Uuid::new_v4().to_string();
        s.templates.push(Snapshot {
            edited: false,
            id: id.clone(),
            grid: grid.clone(),
            time,
            plan: Some(plan.clone()),
        });
        Ok(Self {
            scene: None,
            id,
            grid,
            generation: s.generation,
            time,
            plan: Some(plan),
        })
    }
    pub fn store(s: &mut State, grid: Arc<Grid>, plan: Option<Arc<crate::model::Plan>>) -> Self {
        Self::store_at(s, grid, plan, Instant::now())
    }

    fn store_at(
        s: &mut State,
        grid: Arc<Grid>,
        plan: Option<Arc<crate::model::Plan>>,
        time: Instant,
    ) -> Self {
        let id = uuid::Uuid::new_v4().to_string();
        if s.snapshots.len() >= MAX_SNAPSHOTS {
            s.snapshots
                .retain(|entry| time.duration_since(entry.time) <= TTL);
            if s.snapshots.len() >= MAX_SNAPSHOTS {
                s.snapshots.pop_front();
            }
        }
        s.snapshots.push_back(Snapshot {
            edited: false,
            id: id.clone(),
            grid: grid.clone(),
            time,
            plan: plan.clone(),
        });
        Self {
            scene: None,
            id,
            grid,
            generation: s.generation,
            time,
            plan,
        }
    }
    pub fn source(&self) -> &'static str {
        if let Some(s) = &self.scene {
            return s.source;
        }
        if self.plan.is_some() {
            "simulation"
        } else {
            "client"
        }
    }
    pub fn meta(&self) -> Value {
        let unknown = self.scene.as_ref().map_or_else(
            || self.grid.ids.iter().filter(|&&id| id == UNKNOWN).count(),
            |s| s.unknown,
        );
        let mut v = json!({"ref":self.id,"source":self.source(),"ageMs":self.time.elapsed().as_millis(),"origin":self.grid.origin,
            "size":self.grid.size,"known":self.grid.ids.len()-unknown,"unknown":unknown});
        if let Some(s) = &self.scene {
            v["scene"] = json!({"readOnly":true,"layers":s.layers,"newestMs":s.newest.elapsed().as_millis(),"assumedAir":s.assumed});
        }
        v
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Survey {
    scene: Option<crate::scene::Input>,
    #[serde(default, rename = "assumeAir")]
    assume_air: bool,
    #[serde(rename = "waitMs")]
    wait_ms: Option<u64>,
    origin: Option<Pos>,
    size: Option<[usize; 3]>,
    r#ref: Option<String>,
    points: Option<Vec<Pos>>,
    find: Option<String>,
    pattern: Option<crate::model::instances::Pattern>,
    offset: Option<usize>,
    limit: Option<usize>,
    format: Option<Format>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Format {
    Marks,
    Brief,
    Palette,
    Materials,
    Orientation,
    Runs,
    Heights,
    Support,
    Components,
    Light,
}

fn bounds(offset: Option<usize>, limit: Option<usize>) -> Outcome<(usize, usize)> {
    let (offset, limit) = (offset.unwrap_or(0), limit.unwrap_or(32));
    if offset > crate::scene::VOLUME || !(1..=128).contains(&limit) {
        return Err("INVALID_PAGE".into());
    }
    Ok((offset, limit))
}

pub async fn survey(p: &Player, files: &crate::schematic::Files, args: Value) -> Outcome {
    let Survey {
        scene,
        assume_air,
        wait_ms,
        origin,
        size,
        r#ref,
        points,
        find,
        pattern,
        offset,
        limit,
        format,
    } = parse(args)?;
    if scene.is_none() && assume_air
        || scene.is_some()
            && wait_ms.is_some()
            && !matches!(scene, Some(crate::scene::Input::Live(true)))
    {
        return Err("INVALID_SCENE".into());
    }
    if pattern.is_some() && (format.is_some() || points.is_some() || find.is_some() || assume_air) {
        return Err("INVALID_FILTER".into());
    }
    let pattern = pattern.map(|spec| spec.resolve(p)).transpose()?;
    let lighting = matches!(format, Some(Format::Light));
    if lighting && points.is_none() {
        return Err("LIGHT_POINTS_REQUIRED".into());
    }
    if let Some(points) = &points {
        if points.is_empty()
            || points.len() > 128
            || !points.iter().copied().all(valid)
            || find.is_some()
            || format.is_some() && !lighting
            || offset.is_some()
            || limit.is_some()
        {
            return Err("INVALID_POINTS".into());
        }
        if origin.is_none() && size.is_none() && r#ref.is_none() && scene.is_none() {
            if lighting || wait_ms.is_some() {
                return Err("POINTS_NEED_BOUNDS".into());
            }
            let s = p.state();
            if !s.ready() {
                return Err("NOT_CONNECTED".into());
            }
            let names: Vec<_> = points
                .iter()
                .copied()
                .map(|pos| s.world.get(pos).and_then(|id| p.db.label(id)))
                .collect();
            return Ok(
                json!({"source":"client","states":names,"marker":s.marker(),"cursor":s.seq}),
            );
        }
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
    let (capture, timed_out) = if let Some(input) = scene {
        if matches!(input, crate::scene::Input::Live(true)) && !assume_air {
            crate::scene::live(p, region, wait_ms).await?
        } else {
            (
                crate::scene::capture(p, files, input, region, assume_air).await?,
                false,
            )
        }
    } else if let Some(ms) = wait_ms {
        let (g, timed_out) = region.wait(p, ms).await?;
        let mut s = p.state();
        s.check(g)?;
        (region.capture_locked(&mut s)?, timed_out)
    } else {
        (crate::scene::read(region, p)?, false)
    };
    let db = p.db.clone();
    let g = capture.generation;
    let permit = if capture.scene.is_some() || pattern.is_some() {
        Some(crate::jobs::media()?)
    } else {
        None
    };
    let mut result = crate::jobs::compute("SURVEY_FAILED", move || {
        let _slot = permit;
        if let Some(spec) = pattern {
            return spec.report(&capture, &db, offset, limit);
        }
        if let Some(points) = points {
            return Ok(crate::light::report(&capture, &db, &points, lighting));
        }
        Ok(summarize(
            &capture,
            &db,
            format.unwrap_or(Format::Palette),
            find.as_deref(),
            offset,
            limit,
        ))
    })
    .await??;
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
            Format::Light => unreachable!("point query"),
            Format::Marks => return c.list_marks(offset, limit),
            Format::Brief => return out,
            Format::Support => return crate::support::review(c, db, offset, limit),
            Format::Components => return crate::support::components(c, db, offset, limit),
            Format::Palette | Format::Materials | Format::Orientation => {
                return materials::survey(c, db, format, offset, limit, out);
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

// Compare frozen inputs without holding either player lock. A page is a
// sample of differences, never a limit on the equality check.
fn differences(
    db: &Registry,
    old: &Capture,
    new: &Capture,
    targets: Option<&crate::model::Plan>,
    offset: usize,
    limit: usize,
) -> Value {
    let mut changes = Vec::new();
    let (mut changed, mut known, mut lost, mut gained) = (0, 0, 0, 0);
    let mut check = |i: usize| {
        let (a, b) = (old.grid.ids[i], new.grid.ids[i]);
        if a == UNKNOWN || b == UNKNOWN {
            if a != b {
                if a == UNKNOWN { gained += 1 } else { lost += 1 }
            }
            return;
        }
        known += 1;
        if a == b {
            return;
        }
        if changed >= offset && changes.len() < limit {
            changes.push(json!([old.grid.pos(i), db.label(a), db.label(b)]))
        }
        changed += 1;
    };
    let total = if let Some(plan) = targets {
        for &idx in &plan.targets {
            check(usize::from(idx));
        }
        plan.targets.len()
    } else {
        let volume = old.grid.ids.len();
        if let Some(scene) = &old.scene
            && Arc::ptr_eq(&old.grid, &new.grid)
        {
            // A successful live wait checked every cell before sharing this
            // storage. A scene compared with itself can still contain holes.
            known = volume - scene.unknown;
        } else {
            for i in 0..volume {
                check(i);
            }
        }
        volume
    };
    let equal = if changed > 0 {
        Some(false)
    } else {
        (known == total && total > 0).then_some(true)
    };
    let mut result = json!({
        "ref":old.id, "against":new.id, "sources":[old.source(),new.source()],
        "compared":known, "lost":lost, "gained":gained,
        "unknown":total-known,"changed":changed,"changes":changes,"equal":equal
    });
    if limit > 0 && offset + changes.len() < changed {
        result["next"] = (offset + changes.len()).into();
    }
    result
}

// Identical dimension keys alone do not identify a backend. Preserve
// unknown identity when either side has no Paper sample yet.
fn same_backend(owner: &Player, reader: &Player) -> Outcome<bool> {
    let a = owner.state().backend.clone();
    let b = reader.state().backend.clone();
    match (a, b) {
        (Some(a), Some(b)) if a != b => Err("REGION_MISMATCH".into()),
        (Some(_), Some(_)) => Ok(true),
        _ => Ok(false),
    }
}

pub async fn compare(p: &Player, readers: &[Arc<Player>], args: Value) -> Outcome {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields, rename_all = "camelCase")]
    struct Request {
        r#ref: String,
        against: Option<String>,
        reader: Option<String>,
        wait_ms: Option<u64>,
        #[serde(default)]
        targets_only: bool,
        partition: Option<crate::model::delta::Partition>,
        visits: Option<crate::model::delta::visits::Request>,
        progress: Option<Vec<String>>,
        offset: Option<usize>,
        limit: Option<usize>,
    }
    let Request {
        r#ref,
        against,
        reader,
        wait_ms,
        targets_only,
        partition,
        visits,
        progress,
        offset,
        limit,
    } = parse(args)?;
    use crate::model::delta::Partition;
    let (offset, limit) = if (progress.is_some() || matches!(partition, Some(Partition::Batch)))
        && limit.is_none()
        && offset.is_none()
    {
        (0, 0)
    } else {
        bounds(offset, limit)?
    };
    let visits = visits.filter(|v| v.enabled());
    if let Some(v) = &visits {
        v.validate()?
    }
    let partition = match partition {
        Some(Partition::Batch) => Partition::Batch,
        value => {
            Partition::Single(visits.is_some() || matches!(value, Some(Partition::Single(true))))
        }
    };
    let inspect = !matches!(partition, Partition::Single(false)) || progress.is_some();
    if inspect && (against.is_none() || reader.is_some() || targets_only) {
        return Err("PARTITION_REQUIRES_TWO_REFS".into());
    }
    if against.is_some() && wait_ms.is_some() {
        return Err("WAIT_REQUIRES_LIVE".into());
    }
    let witnesses = if let Some(names) = progress {
        let selected = crate::server::select_players(readers, &names)?;
        crate::model::delta::progress::watch(p, selected)?
    } else {
        Vec::new()
    };
    let observer = match reader.as_deref() {
        Some(name) => readers
            .iter()
            .find(|r| r.name == name)
            .map(AsRef::as_ref)
            .ok_or("PLAYER_NOT_CONFIGURED")?,
        None => p,
    };
    let get = |id: String| Region {
        r#ref: Some(id),
        ..Default::default()
    };
    let old = crate::scene::read(get(r#ref), p)?;
    // Hold a scene slot during a large wait too. Otherwise requests for
    // evicted refs could retain unbounded live grids across calls.
    let mut permit = old.scene.is_some().then(crate::jobs::media).transpose()?;
    let cross = reader.is_some();
    let target = if targets_only {
        Some(old.plan.clone().ok_or("MODEL_REQUIRED")?)
    } else {
        None
    };
    let epoch = old.generation;
    let (g, marker, world) = {
        let s = observer.state();
        (s.generation, s.marker(), s.dimension.clone())
    };
    if reader.is_some() && world != p.state().dimension {
        return Err("REGION_MISMATCH".into());
    }
    let confirmed = cross && same_backend(p, observer)?;
    let mut timed_out = false;
    let mut sampled = None;
    let new = if let Some(id) = against {
        crate::scene::read(get(id), observer).map_err(|e| e.connection(observer))?
    } else {
        let row = reader::observe(observer, g, &old, target.as_deref(), wait_ms).await?;
        timed_out = row.timed_out;
        sampled = Some(row.tick);
        row.capture
    };
    if new.generation != g || old.grid.origin != new.grid.origin || old.grid.size != new.grid.size {
        return Err("REGION_MISMATCH".into());
    }
    let db = p.db.clone();
    if new.scene.is_some() && permit.is_none() {
        permit = Some(crate::jobs::media()?);
    }
    let compare = move || -> Outcome {
        let _slot = permit;
        let mut result = differences(&db, &old, &new, target.as_deref(), offset, limit);
        if old.scene.is_some() || new.scene.is_some() {
            result["assumedAir"] = json!([
                old.scene.as_ref().map_or(0, |s| s.assumed),
                new.scene.as_ref().map_or(0, |s| s.assumed)
            ]);
        }
        if cross || wait_ms.is_some() || old.scene.is_some() || new.scene.is_some() {
            result["ageMs"] = json!([
                old.time.elapsed().as_millis(),
                new.time.elapsed().as_millis()
            ]);
            result["readerMarker"] = marker;
        }
        if inspect {
            crate::model::delta::analyse(
                &db,
                &old,
                &new,
                partition,
                visits.as_ref(),
                &witnesses,
                &mut result,
            )?;
        }
        Ok(result)
    };
    let mut result = crate::jobs::compute("COMPARISON_FAILED", compare).await??;
    if p.state().generation != epoch {
        return Err("STALE_MARKER".into());
    }
    if observer.state().generation != g {
        return Err("STALE_MARKER".into());
    }
    if cross {
        result["backendConfirmed"] = (same_backend(p, observer)? && confirmed).into();
        result["independentReader"] = (!std::ptr::eq(p, observer)).into();
        if let Some((client, server)) = sampled {
            result["readerTick"] = json!({"client":client,"server":server});
        }
        result["reader"] = observer.name.as_str().into();
        result["marker"] = p.state().marker();
    }
    if targets_only {
        result["scope"] = "targets".into();
    }
    if timed_out {
        result["timedOut"] = true.into();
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
            scene: None,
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

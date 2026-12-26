//! Read-only scene assembly. Large grids never enter the writable model
//! ring. Sources are immutable. A hole between observations stays unknown.
use crate::{
    model::marks::Marks,
    navigation::valid,
    region::{Capture, Region},
    registry::Registry,
    schematic::Files,
    server::{Fault, Outcome},
    state::Player,
    world::{Grid, Pos, UNKNOWN},
};
use serde::Deserialize;
use serde_json::json;
use std::{
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

mod scan;
pub use scan::{Scan, Tile};

pub const VOLUME: usize = 4 * 1024 * 1024;
pub const SPAN: usize = 384;
const MAX_INPUT: usize = VOLUME * 2;
const TTL: Duration = Duration::from_secs(300);

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Input {
    Uniform { fill: String },
    Live(bool),
    File(String),
    Layers(Vec<Layer>),
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Layer {
    name: Option<String>,
    r#ref: Option<String>,
    origin: Option<Pos>,
    #[serde(default)]
    transparent_air: bool,
    #[serde(default)]
    overlay: bool,
}

pub struct Info {
    pub source: &'static str,
    pub layers: usize,
    pub labels: Vec<u8>,
    pub marks: Marks,
    pub unknown: usize,
    pub newest: Instant,
    pub assumed: usize,
}
enum Data {
    File(PathBuf),
    Frozen(Capture),
}
struct Item {
    data: Data,
    origin: Option<Pos>,
    transparent: bool,
    overlay: bool,
}

fn validate(origin: Pos, size: [usize; 3]) -> Outcome<()> {
    if !valid(origin)
        || size.iter().any(|&v| !(1..=SPAN).contains(&v))
        || size.iter().product::<usize>() > VOLUME
        || !valid(std::array::from_fn(|i| origin[i] + size[i] as i32 - 1))
    {
        return Err("SCENE_BOUNDS".into());
    }
    Ok(())
}

pub fn read(region: Region, p: &Player) -> Outcome<Capture> {
    if let Some(id) = &region.r#ref
        && id.starts_with("scene-")
    {
        if region.origin.is_some() || region.size.is_some() {
            return Err("REF_OR_BOUNDS".into());
        }
        let mut s = p.state();
        let i = s
            .scenes
            .iter()
            .position(|c| &c.id == id && c.time.elapsed() <= TTL)
            .ok_or("STALE_REGION")?;
        let c = s.scenes.remove(i);
        s.scenes.push(c.clone());
        return Ok(c);
    }
    region.capture(p)
}

fn freeze(grid: Arc<Grid>, generation: u64, oldest: Instant, info: Info) -> Capture {
    Capture {
        id: format!("scene-{}", uuid::Uuid::new_v4()),
        grid,
        plan: None,
        generation,
        time: oldest,
        scene: Some(Arc::new(info)),
    }
}

pub fn observed(grid: Arc<Grid>, g: u64, when: Instant) -> Capture {
    let unknown = grid.ids.iter().filter(|&&id| id == UNKNOWN).count();
    freeze(
        grid,
        g,
        when,
        Info {
            source: "client",
            layers: 1,
            labels: vec![],
            marks: Marks::new(),
            unknown,
            newest: when,
            assumed: 0,
        },
    )
}

/// Flatten an edit into a new read-only design, retaining the age of
/// any observations. An edited client sample is necessarily mixed.
pub(crate) fn derived(base: &Capture, grid: Grid, marks: Marks) -> Capture {
    let now = Instant::now();
    let client =
        base.source() != "simulation" || base.plan.as_ref().is_some_and(|p| p.baseline.is_some());
    let oldest = if base.plan.as_ref().is_some_and(|p| p.baseline.is_none()) {
        now
    } else {
        base.time
    };
    let unknown = grid.ids.iter().filter(|&&id| id == UNKNOWN).count();
    freeze(
        Arc::new(grid),
        base.generation,
        oldest,
        Info {
            source: if client { "mixed" } else { "simulation" },
            layers: 1,
            labels: vec![],
            marks,
            unknown,
            newest: now,
            assumed: 0,
        },
    )
}

pub fn store(p: &Player, c: Capture) -> Outcome<Capture> {
    let mut s = p.state();
    if s.generation != c.generation {
        return Err("STALE_MARKER".into());
    }
    if c.time.elapsed() > TTL {
        return Err("STALE_REGION".into());
    }
    if s.scenes.len() >= 2 {
        s.scenes.remove(0);
    }
    s.scenes.push(c.clone());
    Ok(c)
}

// A live extension uses the old ref as an immutable prefix. Retain the
// oldest sample time. Reject conflicts, including a new observation of air.
pub async fn live(p: &Player, region: Region, wait: Option<u64>) -> Outcome<(Capture, bool)> {
    let origin = region.origin.ok_or("ORIGIN_REQUIRED")?;
    let size = region.size.ok_or("SIZE_REQUIRED")?;
    validate(origin, size)?;
    let g = p.state().generation;
    // A caller can retain an otherwise evicted multi-megabyte grid
    // throughout the wait. Charge it to the same budget as assembly.
    let retained = region
        .r#ref
        .as_ref()
        .map(|_| crate::jobs::media())
        .transpose()?;
    let prior = region
        .r#ref
        .map(|id| {
            read(
                Region {
                    r#ref: Some(id),
                    ..Default::default()
                },
                p,
            )
        })
        .transpose()?;
    if prior
        .as_ref()
        .is_some_and(|c| c.source() != "client" || c.generation != g)
    {
        return Err("LIVE_MAP_REQUIRED".into());
    }
    let timed_out = if let Some(ms) = wait {
        Region::wait_at(p, ms, g, origin, size).await?.1
    } else {
        false
    };
    let permit = match retained {
        Some(permit) => permit,
        None => crate::jobs::media()?,
    };
    let (grid, when) = {
        let s = p.state();
        s.check(g)?;
        (Arc::new(s.world.capture(origin, size)), Instant::now())
    };
    let db = p.db.clone();
    let c = crate::jobs::compute("SCENE_FAILED", move || {
        let _slot = permit;
        let latest = observed(grid, g, when);
        if let Some(prior) = prior {
            let inputs = [prior, latest]
                .into_iter()
                .map(|c| Item {
                    data: Data::Frozen(c),
                    origin: None,
                    transparent: false,
                    overlay: false,
                })
                .collect();
            assemble(&db, inputs, g, false)
        } else {
            Ok(latest)
        }
    })
    .await??;
    Ok((store(p, c)?, timed_out))
}

// A scene only consumes the dedicated pair of read slots. Capture large
// live regions at one client instant, never inflate a normal survey.
pub async fn capture(
    p: &Player,
    files: &Files,
    input: Input,
    region: Region,
    air: bool,
) -> Outcome<Capture> {
    if region.r#ref.is_some() {
        return Err("REF_OR_BOUNDS".into());
    }
    let permit = crate::jobs::media()?;
    let layers = match input {
        Input::Uniform { fill } if !air => {
            let origin = region.origin.ok_or("ORIGIN_REQUIRED")?;
            let size = region.size.ok_or("SIZE_REQUIRED")?;
            validate(origin, size)?;
            let id = crate::model::state(&p.db, &fill).ok_or("UNKNOWN_BLOCK")?;
            let g = p.state().generation;
            let grid = crate::jobs::compute("SCENE_FAILED", move || {
                let _slot = permit;
                Arc::new(Grid {
                    origin,
                    size,
                    ids: vec![id; size.iter().product()],
                })
            })
            .await?;
            let now = Instant::now();
            return store(
                p,
                freeze(
                    grid,
                    g,
                    now,
                    Info {
                        source: "simulation",
                        layers: 1,
                        labels: vec![],
                        marks: Marks::new(),
                        unknown: 0,
                        newest: now,
                        assumed: 0,
                    },
                ),
            );
        }
        Input::File(name) if region.size.is_none() => vec![Layer {
            name: Some(name),
            r#ref: None,
            origin: region.origin,
            transparent_air: false,
            overlay: false,
        }],
        Input::Layers(layers)
            if region.origin.is_none()
                && region.size.is_none()
                && (1..=64).contains(&layers.len()) =>
        {
            layers
        }
        _ => return Err("INVALID_SCENE".into()),
    };
    let g = p.state().generation;
    let mut items = Vec::with_capacity(layers.len());
    for Layer {
        name,
        r#ref,
        origin,
        transparent_air: transparent,
        overlay,
    } in layers
    {
        if overlay && (transparent || items.is_empty() || name.is_some()) {
            return Err("OVERLAY_REQUIRES_MODEL".into());
        }
        let data = match (name, r#ref) {
            (Some(key), None) => Data::File(files.input(&key)?),
            (None, Some(id)) => {
                let c = read(
                    Region {
                        r#ref: Some(id),
                        ..Default::default()
                    },
                    p,
                )?;
                if c.generation != g {
                    return Err("STALE_MARKER".into());
                }
                if overlay && c.plan.is_none() {
                    return Err("OVERLAY_REQUIRES_MODEL".into());
                }
                if (origin.is_some() || transparent || air)
                    && !(c.plan.as_ref().is_some_and(|p| p.baseline.is_none())
                        || c.scene.as_ref().is_some_and(|s| s.source == "simulation"))
                {
                    return Err("DETACHED_LAYER_REQUIRED".into());
                }
                if c.scene.as_ref().is_some_and(|s| s.assumed != 0) {
                    return Err("ASSUMED_LAYER".into());
                }
                Data::Frozen(c)
            }
            _ => return Err("INVALID_LAYER".into()),
        };
        items.push(Item {
            data,
            origin,
            transparent,
            overlay,
        });
    }
    let db = p.db.clone();
    let c = crate::jobs::compute("SCENE_FAILED", move || {
        let _permit = permit;
        assemble(&db, items, g, air)
    })
    .await??;
    store(p, c)
}

// The caller has validated the whole bounding box before allocating.
// Equal overlaps contribute once. Known air is a full observation.
fn merge(
    grid: &mut Grid,
    labels: &mut [u8],
    input: &Grid,
    at: Pos,
    layer: usize,
    transparent: bool,
    db: &Registry,
) -> Outcome<usize> {
    let [w, _, d] = grid.size;
    let mut added = 0;
    let [x, y, z]: [usize; 3] = std::array::from_fn(|k| (at[k] - grid.origin[k]) as usize);
    let [sx, _, sz] = input.size;
    for (row, line) in input.ids.chunks_exact(sx).enumerate() {
        let j = ((y + row / sz) * d + z + row % sz) * w + x;
        for (offset, &id) in line.iter().enumerate() {
            if id == UNKNOWN || transparent && db.block(id).is_some_and(|b| b.air()) {
                continue;
            }
            let i = j + offset;
            if grid.ids[i] != UNKNOWN {
                if grid.ids[i] != id {
                    return Err(Fault(
                        json!({"ok":false,"error":"SCENE_CONFLICT","at":grid.pos(i),
                               "layers":[labels[i]-1,layer],"states":[db.label(grid.ids[i]),db.label(id)]}),
                    ));
                }
                continue;
            }
            grid.ids[i] = id;
            added += 1;
            labels[i] = (layer + 1) as u8;
        }
    }
    Ok(added)
}

fn assemble(db: &Registry, items: Vec<Item>, g: u64, air: bool) -> Outcome<Capture> {
    let mut inputs = Vec::new();
    let (mut client, mut model) = (false, false);
    let mut budget = MAX_INPUT;
    let mut origin = [i32::MAX; 3];
    let mut last = [i32::MIN; 3];
    let mut oldest = Instant::now();
    let mut newest = None;
    for item in items {
        let mut overlay = None;
        let (grid, at, time, latest) = match item.data {
            Data::File(path) => {
                let grid = Arc::new(Files::read_scene(&path, db)?);
                let at = item.origin.unwrap_or(grid.origin);
                model = true;
                let now = Instant::now();
                (grid, at, now, now)
            }
            Data::Frozen(c) => {
                let at = item.origin.unwrap_or(c.grid.origin);
                // A retained design can be up to an hour old. Sampling a
                // detached asset starts a new simulation, never a new
                // observation of the world or of a live baseline.
                let time = if c.plan.as_ref().is_some_and(|p| p.baseline.is_none()) {
                    Instant::now()
                } else {
                    c.time
                };
                let latest = c.scene.as_ref().map_or(time, |info| info.newest);
                client |= c.source() != "simulation"
                    || c.plan.as_ref().is_some_and(|p| p.baseline.is_some());
                model |= c.source() != "client";
                if item.overlay {
                    overlay = Some(c.plan.ok_or("OVERLAY_REQUIRES_MODEL")?);
                }
                (c.grid, at, time, latest)
            }
        };
        validate(at, grid.size)?;
        budget = budget
            .checked_sub(grid.ids.len())
            .ok_or("SCENE_WORK_LIMIT")?;
        for k in 0..3 {
            origin[k] = origin[k].min(at[k]);
            last[k] = last[k].max(at[k] + grid.size[k] as i32 - 1);
        }
        oldest = oldest.min(time);
        newest = Some(newest.map_or(latest, |m: Instant| m.max(latest)));
        inputs.push((grid, at, item.transparent, overlay));
    }
    let size = std::array::from_fn(|k| (last[k] - origin[k] + 1) as usize);
    validate(origin, size)?;
    let source = if client && model {
        "mixed"
    } else if client {
        "client"
    } else {
        "simulation"
    };
    let layers = inputs.len();
    let mut labels = Vec::new();
    let mut grid = if layers == 1 && !inputs[0].2 {
        let (mut grid, _, _, _) = inputs.pop().unwrap();
        if grid.origin != origin {
            Arc::make_mut(&mut grid).origin = origin;
        }
        grid
    } else {
        let mut grid = Grid {
            origin,
            size,
            ids: vec![UNKNOWN; size.iter().product()],
        };
        labels.resize(grid.ids.len(), 0);
        for (layer, (input, at, transparent, overlay)) in inputs.into_iter().enumerate() {
            if let Some(plan) = overlay {
                // A model has an explicit footprint. Its margins and
                // observed background do not overwrite the surrounding
                // scene. Even intentional air needs a known original.
                for &j in &plan.targets {
                    let j = usize::from(j);
                    let local = input.pos(j);
                    let p = std::array::from_fn(|k| at[k] + (local[k] - input.origin[k]));
                    let i = grid.index(p).ok_or("SCENE_BOUNDS")?;
                    let actual = grid.ids[i];
                    if actual == UNKNOWN || input.ids[j] == UNKNOWN {
                        return Err(Fault(
                            json!({"ok":false,"error":"UNKNOWN_UNDERLAY","at":p,"layer":layer}),
                        ));
                    }
                    if let Some(base) = &plan.baseline
                        && base.ids[j] != actual
                    {
                        return Err(Fault(
                            json!({"ok":false,"error":"OVERLAY_CONFLICT","at":p,"layer":layer,
                        "expected":db.label(base.ids[j]),"actual":db.label(actual)}),
                        ));
                    }
                    grid.ids[i] = input.ids[j];
                    labels[i] = (layer + 1) as u8;
                }
                continue;
            }
            merge(&mut grid, &mut labels, &input, at, layer, transparent, db)?;
        }
        Arc::new(grid)
    };
    let holes = grid.ids.iter().filter(|&&id| id == UNKNOWN).count();
    let assumed = if air { holes } else { 0 };
    if assumed > 0 {
        if client {
            return Err("DETACHED_LAYER_REQUIRED".into());
        }
        if labels.is_empty() {
            labels = grid.ids.iter().map(|&id| u8::from(id != UNKNOWN)).collect();
        }
        for id in &mut Arc::make_mut(&mut grid).ids {
            if *id == UNKNOWN {
                *id = 0;
            }
        }
    }
    Ok(freeze(
        grid,
        g,
        oldest,
        Info {
            source,
            layers,
            labels,
            marks: Marks::new(),
            unknown: holes - assumed,
            newest: newest.unwrap(),
            assumed,
        },
    ))
}

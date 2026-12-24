//! Build immutable previews from a selected survey or a blank volume. An
//! explicit footprint distinguishes untouched cells from requested air.
use crate::{
    navigation::valid,
    region::{self, Capture, Region},
    registry::{Block, Registry},
    server::{Fault, Outcome, parse},
    state::Player,
    world::{Grid, Pos, State, UNKNOWN},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

impl Block {
    fn resolve(&self, overrides: &str) -> Option<State> {
        if overrides.is_empty() {
            return Some(self.default);
        }
        let mut selected = vec![None; self.props.len()];
        for kv in overrides.split(',') {
            let (k, v) = kv.split_once('=')?;
            let i = self.props.iter().position(|(key, _)| key == k)?;
            let n = self.props[i].1.iter().position(|item| item == v)?;
            if selected[i].replace(n).is_some() {
                return None;
            }
        }
        let mut id = self.default as usize;
        let mut offset = (self.default - self.start) as usize;
        let mut stride = 1;
        for ((_, values), v) in self.props.iter().zip(selected).rev() {
            if let Some(n) = v {
                id = id - (offset % values.len()) * stride + n * stride
            }
            stride *= values.len();
            offset /= values.len();
        }
        id.try_into().ok()
    }
}

pub fn state(db: &Registry, desc: &str) -> Option<State> {
    if desc.len() > 256 {
        return None;
    }
    let s = desc.strip_prefix("minecraft:").unwrap_or(desc);
    let (name, props) = match s.split_once('[') {
        Some((k, v)) => (k, v.strip_suffix(']').filter(|s| !s.is_empty())?),
        None => (s, ""),
    };
    db.blocks.iter().find(|b| b.name == name)?.resolve(props)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Query {
    kind: Option<String>,
    query: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
    color: Option<[u8; 3]>,
    to_color: Option<[u8; 3]>,
    steps: Option<usize>,
}

// Same sRGB -> Oklab transform as src/materials.mjs. Interpolating here
// gives more even lightness changes than taking steps in encoded sRGB.
fn oklab(rgb: [u8; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(|c| {
        let c = f64::from(c) / 255.;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    });
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ]
}

pub fn lookup(db: &Registry, args: Value) -> Outcome {
    let Query {
        kind,
        query,
        limit,
        offset,
        color,
        to_color,
        steps,
    } = parse(args)?;
    let query = query.as_deref().unwrap_or("");
    let query = query.strip_prefix("minecraft:").unwrap_or(query);
    let (limit, offset) = (limit.unwrap_or(16), offset.unwrap_or(0));
    if !(1..=64).contains(&limit) || query.len() > 128 || offset > 65536 {
        return Err("INVALID_QUERY".into());
    }
    let kind = kind.as_deref().unwrap_or("block");
    let mut out = json!({"kind":kind,"protocol":db.protocol});
    if kind == "palette" {
        let start = oklab(color.ok_or("COLOR_REQUIRED")?);
        if steps.is_some() && to_color.is_none() || !(2..=32).contains(&steps.unwrap_or(6)) {
            return Err("INVALID_GRADIENT".into());
        }
        let mut choices: Vec<_> = db
            .blocks
            .iter()
            .filter(|b| b.palette && b.name.contains(query))
            .map(|b| (b, oklab(b.color)))
            .collect();
        let d2 = |a: [f64; 3], b: [f64; 3]| (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>();
        if let Some(end) = to_color.map(oklab) {
            let n = steps.unwrap_or(6);
            let mut blocks = Vec::with_capacity(n);
            for step in 0..n {
                let target = std::array::from_fn(|i| {
                    start[i] + (end[i] - start[i]) * step as f64 / (n - 1) as f64
                });
                let (block, _) = choices
                    .iter()
                    .min_by(|a, b| d2(a.1, target).total_cmp(&d2(b.1, target)))
                    .ok_or("NO_GRADIENT_MATCH")?;
                blocks.push(&block.name);
            }
            out["gradient"] = json!(blocks);
        }
        choices.sort_by(|a, b| d2(a.1, start).total_cmp(&d2(b.1, start)));
        out["total"] = choices.len().into();
        if choices.len() > offset + limit {
            out["next"] = (offset + limit).into();
        }
        out["source"] = "measuredTopSwatches".into();
        out["matches"] = Value::Array(
            choices
                .iter()
                .skip(offset)
                .take(limit)
                .map(|(b, _)| json!([b.name, b.color]))
                .collect(),
        );
        return Ok(out);
    }
    if color.is_some() || to_color.is_some() || steps.is_some() {
        return Err("PALETTE_REQUIRED".into());
    }
    let mut total = 0;
    let mut names = Vec::new();
    let mut add = |name: &str| {
        if name.contains(query) {
            if total >= offset && names.len() < limit {
                names.push(Value::from(name))
            }
            total += 1;
        }
    };
    if kind == "block" {
        for b in &db.blocks {
            add(&b.name);
            if b.name == query {
                out["exact"] = json!({"state":b.label(b.default),"properties":b.props,"rgb":b.color,"studio":b.studio});
            }
        }
    } else {
        let list = match kind {
            "item" => &db.items,
            "entity" => &db.entities,
            "menu" => &db.menus,
            "sound" => &db.sounds,
            "particle" => &db.particles,
            _ => return Err("INVALID_REGISTRY".into()),
        };
        for name in list {
            add(name)
        }
    }
    out["total"] = total.into();
    if total > offset + names.len() {
        out["next"] = (offset + names.len()).into()
    }
    out["names"] = names.into();
    Ok(out)
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Shape {
    #[default]
    Box,
    Shell,
    Line,
    Ellipsoid,
    Cylinder,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Material {
    Single(String),
    Gradient(Vec<String>),
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Piece {
    from: Pos,
    to: Option<Pos>,
    block: Material,
    axis: Option<char>,
    #[serde(default)]
    shape: Shape,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    #[serde(default)]
    live: bool,
    #[serde(rename = "waitMs")]
    wait_ms: Option<u64>,
    r#ref: Option<String>,
    origin: Option<Pos>,
    size: Option<[usize; 3]>,
    pieces: Vec<Piece>,
}

pub struct Plan {
    pub baseline: Option<Arc<Grid>>,
    pub targets: Vec<u16>,
}

fn draw(grid: &mut Grid, pieces: Vec<Piece>, db: &Registry) -> Outcome<Vec<u16>> {
    if !(1..=128).contains(&pieces.len()) {
        return Err("PIECE_LIMIT".into());
    }
    let mut mask = vec![false; grid.ids.len()];
    let mut budget = 1_048_576;
    for (index, piece) in pieces.into_iter().enumerate() {
        let a = piece.from;
        let b = piece.to.unwrap_or(a);
        if (0..3).any(|i| a[i].min(b[i]) < 0 || a[i].max(b[i]) as usize >= grid.size[i]) {
            return Err(Fault(
                json!({"ok":false,"error":"OUTSIDE_MODEL","piece":index}),
            ));
        }
        let lo: Pos = std::array::from_fn(|i| a[i].min(b[i]));
        let hi: Pos = std::array::from_fn(|i| a[i].max(b[i]));
        let axis = match piece.axis.unwrap_or('y') {
            'x' => 0,
            'y' => 1,
            'z' => 2,
            _ => return Err("INVALID_AXIS".into()),
        };
        let span = (hi[axis] - lo[axis]) as usize;
        let blocks = match &piece.block {
            Material::Single(name) if piece.axis.is_none() => std::slice::from_ref(name),
            Material::Gradient(names) if (2..=32).contains(&names.len()) && span > 0 => {
                names.as_slice()
            }
            _ => return Err("INVALID_GRADIENT".into()),
        };
        let ids = blocks
            .iter()
            .map(|name| state(db, name))
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| Fault(json!({"ok":false,"error":"INVALID_STATE","piece":index})))?;
        let mut set = |at @ [x, y, z]: Pos| {
            let i = (y as usize * grid.size[2] + z as usize) * grid.size[0] + x as usize;
            let step = at[axis].abs_diff(a[axis]) as usize;
            grid.ids[i] = ids[(step * (ids.len() - 1) + span / 2) / span.max(1)];
            mask[i] = true;
        };
        if matches!(piece.shape, Shape::Line) {
            let n = (0..3).map(|i| hi[i] - lo[i]).max().unwrap().max(1);
            for j in 0..=n {
                set(std::array::from_fn(|i| {
                    (a[i] * (n - j) + b[i] * j + n / 2) / n
                }));
            }
            continue;
        }
        budget -= (0..3).map(|i| hi[i] - lo[i] + 1).product::<i32>();
        if budget < 0 {
            return Err("MODEL_WORK_LIMIT".into());
        }
        let d2 =
            |v, i: usize| ((2 * v - lo[i] - hi[i]) as f64 / (hi[i] - lo[i] + 1) as f64).powi(2);
        for y in lo[1]..=hi[1] {
            for z in lo[2]..=hi[2] {
                for x in lo[0]..=hi[0] {
                    let at = [x, y, z];
                    let inside = match piece.shape {
                        Shape::Shell => (0..3).any(|i| at[i] == lo[i] || at[i] == hi[i]),
                        Shape::Cylinder => d2(x, 0) + d2(z, 2) <= 1.,
                        Shape::Ellipsoid => d2(x, 0) + d2(y, 1) + d2(z, 2) <= 1.,
                        _ => true,
                    };
                    if inside {
                        set(at)
                    }
                }
            }
        }
    }
    Ok(mask
        .into_iter()
        .enumerate()
        .filter_map(|(i, set)| set.then_some(i as u16))
        .collect())
}

pub async fn preview(p: &Player, args: Value) -> Outcome {
    let Request {
        live,
        wait_ms,
        r#ref,
        origin,
        size,
        pieces,
    } = parse(args)?;
    if !live && wait_ms.is_some() {
        return Err("WAIT_REQUIRES_LIVE".into());
    }
    let mut timed_out = false;
    let (g, grid, baseline) = if live || r#ref.is_some() {
        if live && r#ref.is_some() {
            return Err("REF_OR_BOUNDS".into());
        }
        let mut region = Region {
            r#ref,
            origin,
            size,
        };
        let (g, base) = if live {
            let generation = if let Some(ms) = wait_ms {
                let (g, pending) = region.wait(p, ms).await?;
                timed_out = pending;
                Some(g)
            } else {
                None
            };
            let s = p.state();
            if let Some(g) = generation {
                s.check(g)?;
            }
            (s.generation, region.live(&s)?)
        } else {
            let c = region.capture(p)?;
            if c.plan.is_some() {
                return Err("SURVEY_REQUIRED".into());
            }
            (c.generation, c.grid)
        };
        let grid = Grid {
            origin: base.origin,
            size: base.size,
            ids: base.ids.clone(),
        };
        (g, grid, Some(base))
    } else {
        let origin = origin.unwrap_or([0; 3]);
        let size = size.ok_or("SIZE_REQUIRED")?;
        if size.iter().any(|&v| !(1..=128).contains(&v))
            || size.iter().product::<usize>() > 65536
            || !valid(origin)
            || !valid(std::array::from_fn(|i| origin[i] + size[i] as i32 - 1))
        {
            return Err("MODEL_BOUNDS".into());
        }
        (
            p.state().generation,
            Grid {
                origin,
                size,
                ids: vec![0; size.iter().product()],
            },
            None,
        )
    };
    let db = p.db.clone();
    let (grid, targets) = crate::jobs::compute("MODEL_FAILED", move || -> Outcome<_> {
        let mut grid = grid;
        let targets = draw(&mut grid, pieces, &db)?;
        Ok((grid, targets))
    })
    .await??;
    let mut result = store(p, g, grid, baseline, targets)?;
    if timed_out {
        result["timedOut"] = true.into();
    }
    Ok(result)
}

pub fn store(
    p: &Player,
    g: u64,
    grid: Grid,
    baseline: Option<Arc<Grid>>,
    targets: Vec<u16>,
) -> Outcome {
    let db = &p.db;
    let (mut unsupported, mut unknown, mut conflicts, mut present) = (0, 0, 0, 0);
    for &idx in &targets {
        let i = usize::from(idx);
        let id = grid.ids[i];
        if !db.block(id).is_some_and(|b| b.studio_state(id)) {
            unsupported += 1
        }
        if let Some(base) = &baseline {
            match base.ids[i] {
                UNKNOWN => unknown += 1,
                prev if prev == id => present += 1,
                0 => (),
                _ => conflicts += 1,
            }
        }
    }
    let mut counts = json!({"targeted":targets.len(),"outsideStudioPalette":unsupported});
    if baseline.is_some() {
        counts["diff"] = json!({"matching":present,"conflicts":conflicts,"unknown":unknown,
                "missing":targets.len()-present-conflicts-unknown});
    }
    let grid = Arc::new(grid);
    let plan = Arc::new(Plan { baseline, targets });
    let c = {
        let mut s = p.state();
        if s.generation != g {
            return Err("STALE_MARKER".into());
        }
        Capture::store(&mut s, grid, Some(plan))
    };
    let mut out = region::summary(&c, &p.db);
    out["plan"] = counts;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn measured_gradients_and_studio_restrictions() {
        let db = Registry::load("26.3").unwrap();
        let palette = lookup(
            &db,
            json!({"kind":"palette","color":[126,126,126],
            "toColor":[245,245,245],"steps":3,"limit":1}),
        )
        .unwrap();
        assert_eq!(palette["next"], 1);
        assert_eq!(palette["matches"][0][1], json!([126, 126, 126]));
        assert_eq!(palette["matches"][0][0], palette["gradient"][0]);
        let mut grid = Grid {
            origin: [0; 3],
            size: [3, 1, 1],
            ids: vec![0; 3],
        };
        let input =
            parse(json!([{"from":[2,0,0],"to":[0,0,0],"axis":"x","block":palette["gradient"]}]))
                .unwrap();
        draw(&mut grid, input, &db).unwrap();
        for i in 0..3 {
            let block = db.block(grid.ids[2 - i]).unwrap();
            assert!(block.palette && block.studio_state(grid.ids[2 - i]));
            assert_eq!(block.name, palette["gradient"][i]);
        }
        for label in ["oak_slab[waterlogged=true]", "oak_slab[type=double]"] {
            let id = state(&db, label).unwrap();
            assert!(!db.block(id).unwrap().studio_state(id));
        }
    }
    #[test]
    fn exact_named_states() {
        let db = Registry::load("26.4.1").unwrap();
        for b in &db.blocks {
            assert_eq!(state(&db, &b.name), Some(b.default));
            assert_eq!(state(&db, &b.label(b.default)), Some(b.default));
        }
        let log = state(&db, "minecraft:oak_log[axis=x]").unwrap();
        assert_eq!(db.label(log).unwrap(), "oak_log[axis=x]");
        assert!(state(&db, "oak_log[axis=x,axis=y]").is_none());
        assert!(state(&db, "oak_log[axis=no]").is_none());
        assert!(state(&db, "air[]").is_none());
    }
    #[test]
    fn ordered_shapes_and_edges() {
        let db = Registry::load("26.3").unwrap();
        let mut grid = Grid {
            origin: [0; 3],
            size: [3; 3],
            ids: vec![0; 27],
        };
        let pieces = parse(json!([
            {"shape":"shell","from":[0,0,0],"to":[2,2,2],"block":"stone"},
            {"shape":"line","from":[2,2,2],"to":[0,0,0],"block":"gold_block"}
        ]))
        .unwrap();
        assert_eq!(draw(&mut grid, pieces, &db).unwrap().len(), 27);
        assert_eq!(db.label(grid.at(1, 1, 1)).unwrap(), "gold_block");
        assert_eq!(grid.at(2, 1, 0), 1);
        let invalid = parse(json!([{"from":[-1,0,0],"block":"air"}])).unwrap();
        assert!(draw(&mut grid, invalid, &db).is_err());
    }
}

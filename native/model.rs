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
mod brush;
pub(crate) mod delta;
use brush::Piece;
pub(crate) mod instances;
pub(crate) mod marks;
mod palette;
pub(crate) mod selector;
mod template;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use template::{Instance, Template};

impl Block {
    fn resolve(&self, overrides: &str) -> Option<State> {
        if overrides.is_empty() {
            return Some(self.default);
        }
        let props = self.properties();
        let mut selected = vec![None; props.len()];
        for kv in overrides.split(',') {
            let (k, v) = kv.split_once('=')?;
            let i = props.iter().position(|(key, _)| key == k)?;
            let n = props[i].1.iter().position(|item| item == v)?;
            if selected[i].replace(n).is_some() {
                return None;
            }
        }
        let mut id = self.default as usize;
        let mut offset = (self.default - self.start) as usize;
        let mut stride = 1;
        for ((_, values), v) in props.iter().zip(selected).rev() {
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
    face: Option<String>,
    families: Option<Vec<String>>,
    family_cost: Option<f64>,
    form: Option<String>,
    expanded: Option<bool>,
    details: Option<bool>,
    preview: Option<bool>,
    noise: Option<[f64; 2]>,
    distinct: Option<palette::Distinct>,
}

pub(crate) fn oklab_error(a: [f64; 3], b: [f64; 3]) -> f64 {
    (0..3).map(|k| ((a[k] - b[k]) * 100.).powi(2)).sum()
}

// Same sRGB -> Oklab transform as src/materials.mjs. Interpolating here
// gives more even lightness changes than taking steps in encoded sRGB.
pub(crate) fn oklab(rgb: [u8; 3]) -> [f64; 3] {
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
    let q: Query = parse(args)?;
    let query = q.query.as_deref().unwrap_or("");
    let query = query.strip_prefix("minecraft:").unwrap_or(query);
    let (limit, offset) = (q.limit.unwrap_or(16), q.offset.unwrap_or(0));
    if !(1..=64).contains(&limit) || query.len() > 128 || offset > 65536 {
        return Err("INVALID_QUERY".into());
    }
    let kind = q.kind.as_deref().unwrap_or("block");
    let mut out = json!({"kind":kind,"protocol":db.protocol});
    if kind == "palette" {
        return palette::lookup(db, &q, query, offset, limit, out);
    }
    if q.color.is_some()
        || q.to_color.is_some()
        || q.steps.is_some()
        || q.face.is_some()
        || q.families.is_some()
        || q.family_cost.is_some()
        || q.form.is_some()
        || q.expanded.is_some()
        || q.noise.is_some()
        || q.distinct.is_some()
        || q.details.is_some()
        || q.preview.is_some()
    {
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
                out["exact"] = json!({"state":b.label(b.default),"properties":b.properties(),"rgb":b.color,"studio":b.studio,"side":b.swatch.side,"bottom":b.swatch.bottom,"form":b.swatch.form,"family":b.swatch.family,"source":b.swatch.source,"noise":b.swatch.noise,"collision32":db.collision(b.default),"outline32":db.outline(b.default),"friction":b.friction,"speedFactor":b.speed,"emission":b.features(b.default).emission(),"lightLoss":b.features(b.default).loss(),"lightShape32":db.light_shape(b.default)});
                if let Some(fluid) = db.medium(b.default).and_then(|v| v.fluid()) {
                    out["exact"]["fluid"] = fluid.into();
                }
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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    #[serde(default)]
    live: bool,
    #[serde(default)]
    summary: bool,
    #[serde(rename = "waitMs")]
    wait_ms: Option<u64>,
    r#ref: Option<String>,
    origin: Option<Pos>,
    size: Option<[usize; 3]>,
    #[serde(default)]
    pieces: Vec<Piece>,
    template: Option<Template>,
    #[serde(default)]
    stamps: Vec<Template>,
    #[serde(default)]
    marks: marks::Marks,
    #[serde(default)]
    keep: bool,
    library: Option<String>,
    patch: Option<delta::Patch>,
    extract: Option<delta::Extract>,
    refit: Option<instances::Refit>,
}

pub struct Plan {
    pub marks: marks::Marks,
    pub baseline: Option<Arc<Grid>>,
    pub targets: Vec<u16>,
}

impl Plan {
    pub(crate) fn check(&self, db: &Registry, grid: &Grid, digest: &str) -> Outcome<()> {
        let base = self.baseline.as_deref().ok_or("SURVEY_REQUIRED")?;
        if fingerprint(db, base, grid, &self.targets).as_deref() != Some(digest) {
            return Err("DELTA_MISMATCH".into());
        }
        Ok(())
    }

    pub(crate) fn publish(
        self,
        p: &Player,
        generation: u64,
        grid: Arc<Grid>,
        keep: bool,
    ) -> Outcome<Capture> {
        let mut s = p.state();
        if s.generation != generation {
            return Err("STALE_MARKER".into());
        }
        let plan = Arc::new(self);
        if keep {
            Capture::retain(&mut s, grid, plan)
        } else {
            Ok(Capture::store(&mut s, grid, Some(plan)))
        }
    }
}

fn footprint(mask: Vec<bool>) -> Vec<u16> {
    mask.into_iter()
        .enumerate()
        .filter_map(|(i, set)| set.then_some(i as u16))
        .collect()
}

fn compose(
    db: &Registry,
    dst: &mut Grid,
    template: Option<Instance>,
    stamps: Vec<Instance>,
    pieces: Vec<Piece>,
    baseline: Option<&Grid>,
) -> Outcome<Vec<bool>> {
    let mut mask = vec![false; dst.ids.len()];
    if let Some(t) = &template
        && stamps.is_empty()
        && pieces.is_empty()
    {
        t.place(db, t.cells(), dst, &mut mask, dst.origin)?;
        return Ok(mask);
    }
    let mut copy = template.as_ref().map(Instance::local);
    let (brush, selected) = match copy.as_mut() {
        Some((grid, targets)) => (grid, targets),
        None => (&mut *dst, &mut mask),
    };
    for stamp in stamps {
        stamp.place(db, stamp.cells(), brush, selected, [0; 3])?;
    }
    brush::paint(
        brush,
        selected,
        pieces,
        db,
        if template.is_some() { None } else { baseline },
    )?;
    if let (Some(t), Some((src, targets))) = (template, copy) {
        let cells = targets
            .into_iter()
            .enumerate()
            .filter_map(|(i, set)| if set { Some((i, src.ids[i])) } else { None });
        t.place(db, cells, dst, &mut mask, dst.origin)?;
    }
    Ok(mask)
}

// A scene is larger than a Studio plan. Paint in its local frame, retain
// provenance and annotations, and never narrow a scene index to a u16.
async fn draft(
    p: &Player,
    id: String,
    stamps: Vec<Instance>,
    pieces: Vec<Piece>,
    mut marks: marks::Marks,
) -> Outcome {
    let permit = crate::jobs::media()?;
    let base = delta::get(p, id)?;
    marks::merge(&mut marks, &base, None, marks::Pose::default())?;
    marks::validate(&marks)?;
    let db = p.db.clone();
    let (scene, counts) = crate::jobs::compute("MODEL_FAILED", move || -> Outcome<_> {
        let _slot = permit;
        let mut grid = Grid {
            origin: base.grid.origin,
            size: base.grid.size,
            ids: base.grid.ids.clone(),
        };
        let mask = compose(&db, &mut grid, None, stamps, pieces, Some(&base.grid))?;
        let (mut targeted, mut changed, mut removals) = (0, 0, 0);
        for (i, set) in mask.into_iter().enumerate() {
            if !set {
                continue;
            }
            let old = base.grid.ids[i];
            if old == UNKNOWN {
                return Err(Fault(
                    json!({"ok":false,"error":"UNKNOWN_UNDERLAY","at":grid.pos(i)}),
                ));
            }
            targeted += 1;
            if old != grid.ids[i] {
                changed += 1;
                if grid.ids[i] == 0 {
                    removals += 1
                }
            }
        }
        let counts =
            json!({"targeted":targeted,"changed":changed,"removes":removals,"marks":marks.len()});
        Ok((crate::scene::derived(&base, grid, marks), counts))
    })
    .await??;
    let mut out = crate::scene::store(p, scene)?.meta();
    out["draft"] = counts;
    Ok(out)
}

pub async fn preview(p: &Player, args: Value) -> Outcome {
    let mut request: Request = parse(args)?;
    marks::validate(&request.marks)?;
    if request.patch.is_some() || request.extract.is_some() || request.refit.is_some() {
        if request.r#ref.is_some() && request.refit.is_none()
            || request.template.is_some()
            || request.library.is_some()
            || !request.pieces.is_empty()
            || !request.stamps.is_empty()
        {
            return Err("MODEL_SOURCE_CONFLICT".into());
        }
        if let Some(edit) = request.refit.take() {
            if request.patch.is_some()
                || request.extract.is_some()
                || request.origin.is_some()
                || request.size.is_some()
                || !request.marks.is_empty()
                || request.live
                || request.keep
                || request.wait_ms.is_some()
            {
                return Err("MODEL_SOURCE_CONFLICT".into());
            }
            return instances::refit(p, request.r#ref.ok_or("REF_REQUIRED")?, edit).await;
        }
        if let Some(patch) = request.patch.take() {
            if request.extract.is_some() || !request.live || request.keep {
                return Err("PATCH_REQUIRES_LIVE".into());
            }
            return delta::preview(p, request, patch).await;
        }
        if let Some(spec) = request.extract.take() {
            if request.live || request.wait_ms.is_some() {
                return Err("EXTRACT_IS_DETACHED".into());
            }
            return delta::extract(p, request, spec);
        }
    }
    let Request {
        live,
        summary,
        wait_ms,
        r#ref,
        origin,
        size,
        pieces,
        template,
        stamps,
        keep,
        library,
        mut marks,
        ..
    } = request;
    if let Some(key) = library {
        if live
            || !marks.is_empty()
            || summary
            || keep
            || wait_ms.is_some()
            || origin.is_some()
            || size.is_some()
            || r#ref.is_some()
            || template.is_some()
            || !pieces.is_empty()
            || !stamps.is_empty()
        {
            return Err("LIBRARY_ONLY".into());
        }
        return region::library(p, &key);
    }
    if keep && (live || r#ref.is_some()) {
        return Err("DETACHED_TEMPLATE_REQUIRED".into());
    }
    if pieces.len() > 128
        || stamps.len() > 32
        || (template.is_none() && pieces.is_empty() && stamps.is_empty())
    {
        return Err("PIECE_LIMIT".into());
    }
    if template.is_some() && (r#ref.is_some() || origin.is_some() || size.is_some()) {
        return Err("TEMPLATE_OR_BOUNDS".into());
    }
    let template = template.map(|t| t.resolve(p)).transpose()?;
    let (origin, size) = template
        .as_ref()
        .map_or((origin, size), |t| (Some(t.origin), Some(t.size)));
    let stamps = stamps
        .into_iter()
        .map(|t| t.resolve(p))
        .collect::<Outcome<Vec<_>>>()?;
    for stamp in &stamps {
        stamp.stamp_marks(&mut marks)?;
    }
    if let Some(t) = &template {
        t.template_marks(&mut marks)?;
    }
    marks::validate(&marks)?;
    if stamps.iter().map(Instance::len).sum::<usize>() > 1_048_576 {
        return Err("MODEL_WORK_LIMIT".into());
    }
    if !live && wait_ms.is_some() {
        return Err("WAIT_REQUIRES_LIVE".into());
    }
    if let Some(id) = &r#ref
        && id.starts_with("scene-")
    {
        if live || origin.is_some() || size.is_some() {
            return Err("REF_OR_BOUNDS".into());
        }
        return draft(p, id.clone(), stamps, pieces, marks).await;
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
    let (grid, targets, baseline) = crate::jobs::compute("MODEL_FAILED", move || -> Outcome<_> {
        let mut grid = grid;
        let targets = compose(
            &db,
            &mut grid,
            template,
            stamps,
            pieces,
            baseline.as_deref(),
        )?;
        Ok((grid, footprint(targets), baseline))
    })
    .await??;
    let mut result = store(
        p,
        g,
        grid,
        Plan {
            baseline,
            targets,
            marks,
        },
        summary,
        keep,
    )?;
    if timed_out {
        result["timedOut"] = true.into();
    }
    Ok(result)
}

// Compare an already reviewed, versioned patch without sending its entire
// preimage over stdio. This fingerprint grants no authority. The Studio
// still checks the exact baseline, ownership, proximity and final cells.
pub fn fingerprint(db: &Registry, before: &Grid, after: &Grid, targets: &[u16]) -> Option<String> {
    use sha2::{Digest, Sha256};
    if !(1..=65536).contains(&targets.len())
        || before.origin != after.origin
        || before.size != after.size
    {
        return None;
    }
    let mut h = Sha256::new();
    h.update(b"tickbridge.model.delta.v1\0");
    for n in [db.protocol, db.data_version]
        .into_iter()
        .chain(before.origin)
        .chain(before.size.map(|v| v as i32))
    {
        h.update(n.to_be_bytes());
    }
    for &pos in targets {
        let i = usize::from(pos);
        let (old, new) = (before.ids[i], after.ids[i]);
        if old == UNKNOWN || new == UNKNOWN {
            return None;
        }
        for n in [pos, old, new] {
            h.update(n.to_be_bytes());
        }
    }
    Some(crate::wire::hex(&h.finalize()))
}

pub fn store(p: &Player, g: u64, grid: Grid, plan: Plan, brief: bool, keep: bool) -> Outcome {
    let Plan {
        baseline,
        targets,
        marks,
    } = plan;
    let db = &p.db;
    let (mut unsupported, mut unknown, mut conflicts, mut present) = (0, 0, 0, 0);
    let mut air = 0;
    for &idx in &targets {
        let i = usize::from(idx);
        let id = grid.ids[i];
        if id == 0 {
            air += 1
        } else if !db.block(id).is_some_and(|b| b.studio_state(id)) {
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
    if air > 0 {
        counts["targetAir"] = air.into();
    }
    if baseline.is_some() {
        counts["diff"] = json!({"matching":present,"conflicts":conflicts,"unknown":unknown,
                "missing":targets.len()-present-conflicts-unknown});
    }
    let grid = Arc::new(grid);
    // Asserting pre-existing air does not grant or require removal.
    let revise = conflicts > 0;
    if revise {
        counts["requiresRevision"] = true.into();
    }
    if let Some(limits) = crate::studio::limits(db, &grid, baseline.as_deref(), &targets, revise) {
        counts["limits"] = limits;
    }
    if (p.revisions || brief)
        && let Some(base) = &baseline
    {
        counts["deltaSha256"] = json!(fingerprint(db, base, &grid, &targets));
    }
    if !marks.is_empty() {
        counts["marks"] = marks.len().into()
    }
    let c = Plan {
        baseline,
        targets,
        marks,
    }
    .publish(p, g, grid, keep)?;
    let mut out = if brief {
        c.meta()
    } else {
        region::summary(&c, &p.db)
    };
    out["plan"] = counts;
    if keep {
        out["kept"] = true.into();
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn draw(grid: &mut Grid, pieces: Vec<Piece>, db: &Registry) -> Outcome<Vec<u16>> {
        compose(db, grid, None, Vec::new(), pieces, None).map(footprint)
    }
    #[test]
    fn versioned_model_fingerprint_matches_the_recorder() {
        let db = Registry::load("26.3").unwrap();
        let original = Grid {
            origin: [-2, 96, 11],
            size: [3, 1, 1],
            ids: vec![1, 2, 4],
        };
        let mut revised = Grid {
            origin: original.origin,
            size: original.size,
            ids: vec![5, 2, 0],
        };
        let check = |g: &Grid| fingerprint(&db, &original, g, &[0, 2]);
        let hash = check(&revised).unwrap();
        assert_eq!(
            hash,
            "7a76e712b3f03dd474b4138b2319f488b67daac6621cf24bfdda89d35cad772b"
        );
        revised.ids[1] = 7;
        assert_eq!(check(&revised).unwrap(), hash);
        revised.ids[2] = 6;
        assert_ne!(check(&revised).unwrap(), hash);
        revised.ids[2] = UNKNOWN;
        assert!(check(&revised).is_none());
    }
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
    fn pillar_swatches_follow_all_three_axes() {
        let db = Registry::load("26.3").unwrap();
        for name in ["basalt", "quartz_pillar", "hay_block", "spruce_log"] {
            for (end, axis) in ["x", "y", "z"].into_iter().enumerate() {
                let id = state(&db, &format!("{name}[axis={axis}]")).unwrap();
                let b = db.block(id).unwrap();
                assert_ne!(b.color, b.swatch.side);
                for k in 0..3 {
                    assert_eq!(
                        b.face_color(id, k, true),
                        if k == end { b.color } else { b.swatch.side }
                    );
                    assert_eq!(
                        b.face_color(id, k, false),
                        if k == end {
                            b.swatch.bottom
                        } else {
                            b.swatch.side
                        }
                    );
                }
            }
        }
    }

    #[test]
    fn ordered_palettes_quantify_material_tradeoffs() {
        let db = Registry::load("26.3").unwrap();
        for (start, end, families, raw, changes, rms) in [
            ([55, 70, 88], [232, 193, 138], vec!["stone"], 4, 0, 4.58),
            (
                [41, 71, 81],
                [102, 202, 172],
                vec!["stone", "metal"],
                5,
                2,
                5.06,
            ),
            (
                [94, 39, 55],
                [255, 190, 131],
                vec!["wood", "stone"],
                5,
                0,
                5.09,
            ),
        ] {
            let v=lookup(&db,json!({"kind":"palette","color":start,"toColor":end,"steps":7,"families":families,"familyCost":4,"limit":1})).unwrap();
            assert_eq!(v["nearestBeforeFamilyFilter"]["familyChanges"], raw);
            assert_eq!(v["errorOklab100"]["familyChanges"], changes);
            assert_eq!(v["errorOklab100"]["rms"], rms);
            let ramp = v["gradient"].as_array().unwrap();
            assert_eq!(ramp.len(), 7);
            assert!(ramp.iter().enumerate().all(|(i, x)| !ramp[..i].contains(x)));
        }
        let v=lookup(&db,json!({"kind":"palette","color":[90,53,32],"face":"side","form":"log","query":"spruce_log"})).unwrap();
        let log = &v["matches"][0];
        assert_eq!(log[2], "wood");
        assert_eq!(log[3], "log");
        assert_eq!(log[4], "estimated");
        let equal = lookup(
            &db,
            json!({"kind":"palette","color":[80,80,80],"toColor":[80,80,80],"familyCost":0}),
        );
        assert_eq!(equal.unwrap_err().0["error"], "NO_ORDERED_GRADIENT");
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

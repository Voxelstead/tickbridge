//! Headless schematic renderer. The camera samples the same frozen cells
//! exposed through mc_survey. No client assets or resource packs.
use crate::{
    model::marks::{Mark, Named, Shot},
    region::Region,
    registry::Registry,
    server::{Outcome, parse},
    state::{Player, Point},
    world::{Grid, Pos},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

mod camera;
mod contrast;
mod material;
mod swatch;
pub use swatch::board;
mod overlay;

type Color = [u8; 3];
const EMPTY: Color = [226, 234, 240];
const UNKNOWN: Color = [96, 83, 115];

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum View {
    Map,
    Entities,
    Slots,
    Height,
    Slice,
    Iso,
    Camera,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    scene: Option<crate::scene::Input>,
    coverage: Option<Vec<camera::target::Input>>,
    #[serde(rename = "marksFrom")]
    marks_from: Option<String>,
    before: Option<String>,
    #[serde(default)]
    occlusion: bool,
    #[serde(default)]
    contrast: bool,
    #[serde(default)]
    glass: bool,
    #[serde(default)]
    cutouts: bool,
    samples: Option<u8>,
    materials: Option<usize>,
    blockers: Option<usize>,
    uncover: Option<camera::uncover::Input>,
    extract: Option<camera::extract::Query>,
    #[serde(default)]
    picks: Vec<[f64; 2]>,
    #[serde(default)]
    shots: Vec<Named<Shot>>,
    walk: Option<camera::walk::Input>,
    angle: Option<camera::Angle>,
    #[serde(default)]
    fit: bool,
    #[serde(default, rename = "studioLight")]
    studio_light: camera::Studio,
    image: Option<camera::Image>,
    origin: Option<Pos>,
    size: Option<[usize; 3]>,
    r#ref: Option<String>,
    mode: Option<View>,
    width: Option<usize>,
    x: Option<i32>,
    y: Option<i32>,
    z: Option<i32>,
    eye: Option<Point>,
    focus: Option<Point>,
    fov: Option<f64>,
    pick: Option<[f64; 2]>,
}

fn shade(color: Color, factor: f32) -> Color {
    color.map(|c| (c as f32 * factor) as u8)
}

fn pixel([u, v]: [f64; 2], width: usize, height: usize) -> [usize; 2] {
    [
        ((u * width as f64) as usize).min(width - 1),
        ((v * height as f64) as usize).min(height - 1),
    ]
}

fn encode(width: usize, height: usize, pixels: &[u8]) -> Outcome<String> {
    let mut bytes = Vec::with_capacity(width * height / 4);
    {
        let mut encoder = png::Encoder::new(&mut bytes, width as u32, height as u32);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().map_err(|_| "PNG_HEADER")?;
        writer.write_image_data(pixels).map_err(|_| "PNG_ENCODE")?;
        writer.finish().map_err(|_| "PNG_FINISH")?;
    }
    Ok(STANDARD.encode(bytes))
}

struct Scene<'a> {
    grid: &'a Grid,
    db: &'a Registry,
}
struct Camera {
    eye: Point,
    rotation: [f32; 2],
    iso: bool,
    fov: f64,
    pick: Option<[f64; 2]>,
}

impl Scene<'_> {
    fn probe(&self, pixel: Option<[usize; 2]>, local: Option<Pos>) -> Value {
        let Some(pixel) = pixel else {
            return Value::Null;
        };
        let hit = local.map(|cell| {
            let at: Pos = std::array::from_fn(|i| cell[i] + self.grid.origin[i]);
            let [x, y, z] = cell.map(|v| v as usize);
            json!({"at":at,"state":self.db.label(self.grid.at(x,y,z))})
        });
        json!({"pixel":pixel,"hit":hit})
    }

    fn plan(
        &self,
        mode: View,
        axis: usize,
        layer: usize,
        width: usize,
        pick: Option<[f64; 2]>,
    ) -> (usize, usize, Vec<u8>, Value) {
        let [sx, sy, sz] = self.grid.size;
        let [w, h, d] = match axis {
            0 => [sz, 1, sy],
            2 => [sx, 1, sy],
            _ => [sx, sy, sz],
        };
        let scale = (width / w.max(d)).max(1);
        let (width, height) = (scale * w, scale * d);
        let selected = pick.map(|uv| pixel(uv, width, height));
        let cell = selected.map(|[x, y]| [x / scale, y / scale]);
        let mut hit = None;
        let mut pixels = vec![0; width * height * 3];
        let mut north = vec![None; w];
        for z in 0..d {
            for (x, previous) in north.iter_mut().enumerate() {
                let mut color = EMPTY;
                let mut level = None;
                let top = if axis == 1 && matches!(mode, View::Slice) {
                    layer
                } else {
                    h - 1
                };
                let bottom = if matches!(mode, View::Slice) { top } else { 0 };
                for y in (bottom..=top).rev() {
                    let [i, j, k] = match axis {
                        0 => [layer, sy - 1 - z, x],
                        2 => [x, sy - 1 - z, layer],
                        _ => [x, y, z],
                    };
                    let block = self.db.block(self.grid.at(i, j, k));
                    // A slice selects an exact cell, including air. A column
                    // hits the first visible or unknown cell from above.
                    if cell == Some([x, z])
                        && (matches!(mode, View::Slice) || !block.is_some_and(|b| b.air()))
                    {
                        hit = Some([i as i32, j as i32, k as i32])
                    }
                    let Some(block) = block else {
                        color = UNKNOWN;
                        break;
                    };
                    if block.air() {
                        continue;
                    }
                    level = Some(y);
                    color = if matches!(mode, View::Height) {
                        let t = y as f32 / h.max(2).saturating_sub(1) as f32;
                        [
                            (45. + 195. * t) as u8,
                            (74. + 151. * t) as u8,
                            (126. + 34. * t) as u8,
                        ]
                    } else {
                        let f = match *previous {
                            Some(a) if a > y => 0.78,
                            Some(a) if a < y => 1.15,
                            _ => 1.,
                        };
                        shade(block.face_color(self.grid.at(i, j, k), axis, true), f)
                    };
                    break;
                }
                *previous = level;
                let edge = shade(color, 0.87);
                for dy in 0..scale {
                    let start = ((z * scale + dy) * width + x * scale) * 3;
                    for (dx, pixel) in pixels[start..start + scale * 3]
                        .as_chunks_mut::<3>()
                        .0
                        .iter_mut()
                        .enumerate()
                    {
                        pixel.copy_from_slice(if scale >= 10 && (dy == 0 || dx == 0) {
                            &edge
                        } else {
                            &color
                        });
                    }
                }
            }
        }
        (width, height, pixels, self.probe(selected, hit))
    }
}

pub async fn view(p: &Player, files: &crate::schematic::Files, args: Value) -> Outcome {
    let Request {
        scene,
        coverage,
        marks_from,
        before,
        mut occlusion,
        contrast,
        glass,
        cutouts,
        samples,
        materials,
        blockers,
        uncover,
        extract,
        picks,
        shots,
        walk,
        angle,
        fit,
        studio_light,
        image,
        origin,
        size,
        r#ref,
        mode,
        width,
        x,
        y,
        z,
        eye,
        focus,
        fov,
        pick,
    } = parse(args)?;
    let mode = mode.unwrap_or(View::Map);
    let width = width.unwrap_or(if matches!(mode, View::Slots) {
        432
    } else if walk.is_some() {
        128
    } else {
        320
    });
    let projection = matches!(mode, View::Camera | View::Iso);
    let antialias = samples == Some(4);
    if !matches!(samples, None | Some(1 | 4)) {
        return Err("INVALID_SAMPLES".into());
    }
    if !(96..=if projection { 1024 } else { 512 }).contains(&width) {
        return Err("INVALID_WIDTH".into());
    }
    if !projection
        && (coverage.is_some()
            || extract.is_some()
            || image.is_some()
            || materials.is_some()
            || before.is_some()
            || !picks.is_empty()
            || glass
            || cutouts
            || samples.is_some()
            || studio_light != camera::Studio::Off
            || angle.is_some()
            || !shots.is_empty())
    {
        return Err("CAMERA_OR_ISO_REQUIRED".into());
    }
    if !shots.is_empty() && (!matches!(mode, View::Camera) || eye.is_some() || !picks.is_empty())
        || (fit || angle.is_some()) && !matches!(mode, View::Iso)
    {
        return Err("INVALID_CAMERA".into());
    }
    if walk.is_some() {
        if !matches!(mode, View::Camera)
            || eye.is_some()
            || !shots.is_empty()
            || !picks.is_empty()
            || extract.is_some()
            || width > 512
            || glass
            || cutouts
        {
            return Err("INVALID_WALK".into());
        }
        if coverage.as_ref().map(Vec::len) != Some(1) {
            return Err("ONE_TARGET_REQUIRED".into());
        }
        occlusion = true;
    }
    if let Some(q) = &extract {
        q.validate(shots.len())?;
        if glass || cutouts {
            return Err("OPAQUE_VIEW_REQUIRED".into());
        }
    }
    if let Some(q) = &uncover {
        if !(1..=camera::uncover::DEPTH).contains(&q.max) {
            return Err("BLOCKER_LIMIT".into());
        }
        occlusion = true;
    }
    if materials.is_some_and(|n| !(1..=16).contains(&n)) {
        return Err("MATERIAL_LIMIT".into());
    }
    if let Some(n) = blockers {
        if !(1..=16).contains(&n) {
            return Err("BLOCKER_LIMIT".into());
        }
        occlusion = true;
    }
    if (occlusion || contrast) && coverage.as_ref().is_none_or(Vec::is_empty) {
        return Err("COVERAGE_REQUIRED".into());
    }
    let image = image.unwrap_or(
        if antialias
            || extract.is_none()
                && materials.is_none()
                && coverage.is_none()
                && picks.is_empty()
                && before.is_none()
        {
            camera::Image::Normal
        } else {
            camera::Image::Off
        },
    );
    image.validate(coverage.as_ref().map_or(0, Vec::len), before.is_some())?;
    occlusion |= image == camera::Image::Visibility;
    if antialias && !image.enabled() {
        return Err("IMAGE_REQUIRED".into());
    }
    // Same total raster bound as eight 512 x 288 tiles. Reserve space
    // for the unused tile of an odd-sized two-column contact sheet.
    if shots.len().next_multiple_of(2) * width * (width * 9 / 16) > 8 * 512 * 288 {
        return Err("CAMERA_LIMIT".into());
    }
    if marks_from.is_some()
        && !walk.as_ref().is_some_and(camera::walk::Input::named)
        && !shots.iter().any(|v| matches!(v, Named::Name(_)))
        && !coverage.iter().flatten().any(camera::target::Input::named)
        && !uncover
            .as_ref()
            .and_then(|q| q.within.as_ref())
            .is_some_and(camera::target::Input::named)
    {
        return Err("UNUSED_MARKS".into());
    }
    if shots.len() > 8 || picks.len() > 32 {
        return Err("CAMERA_LIMIT".into());
    }
    if coverage.as_ref().is_some_and(|v| v.len() > 12) {
        return Err("COVERAGE_LIMIT".into());
    }
    let planes = [x, y, z];
    if planes.iter().flatten().count() != usize::from(matches!(mode, View::Slice)) {
        return Err("SLICE_REQUIRES_ONE_AXIS".into());
    }
    if eye.is_some() != focus.is_some()
        || (!matches!(mode, View::Camera) && (eye.is_some() || fov.is_some()))
        || fov.is_some_and(|v| !(20.0..=115.0).contains(&v))
        || pick.is_some_and(|uv| uv.iter().any(|v| !(0.0..=1.0).contains(v)))
    {
        return Err("INVALID_CAMERA".into());
    }
    if matches!(scene, Some(crate::scene::Input::Uniform { .. })) {
        return Err("INVALID_SCENE".into());
    }
    if scene.is_some() && matches!(mode, View::Slots | View::Entities) {
        return Err("LIVE_MAP_REQUIRED".into());
    }
    if matches!(mode, View::Slots) {
        if origin.is_some() || size.is_some() || r#ref.is_some() {
            return Err("SLOTS_USE_CURRENT_WINDOW".into());
        }
        return overlay::slots(p, width, pick).await;
    }
    let region = Region {
        origin,
        size,
        r#ref,
    };
    let guide = marks_from
        .map(|id| {
            crate::scene::read(
                Region {
                    r#ref: Some(id),
                    ..Default::default()
                },
                p,
            )
        })
        .transpose()?;
    let before = before
        .map(|id| {
            crate::scene::read(
                Region {
                    r#ref: Some(id),
                    ..Default::default()
                },
                p,
            )
        })
        .transpose()?;
    let (c, actors) = if matches!(mode, View::Entities) {
        if region.r#ref.is_some() {
            return Err("LIVE_MAP_REQUIRED".into());
        }
        let mut s = p.state();
        let c = region.capture_locked(&mut s)?;
        let actors = overlay::Actors::capture(&s, &c.grid)?;
        (c, Some(actors))
    } else if let Some(input) = scene {
        (
            crate::scene::capture(p, files, input, region, false).await?,
            None,
        )
    } else {
        (crate::scene::read(region, p)?, None)
    };
    let owner = guide.as_ref().unwrap_or(&c);
    if let Some(b) = &before
        && (b.grid.origin != c.grid.origin || b.grid.size != c.grid.size)
    {
        return Err("VIEW_BOUNDS_MISMATCH".into());
    }
    if owner.generation != c.generation
        || before
            .as_ref()
            .is_some_and(|b| b.generation != c.generation)
    {
        return Err("STALE_MARKER".into());
    }
    if (walk.is_some() || extract.is_some() || uncover.is_some())
        && c.scene.as_ref().is_some_and(|s| s.assumed != 0)
    {
        return Err("ASSUMED_LAYER".into());
    }
    let uncover = if let Some(q) = uncover {
        let height = if matches!(mode, View::Iso) {
            width.max(512)
        } else {
            width * 9 / 16
        };
        let variants = q.replacements(&p.db)?;
        if walk.is_none()
            && (1 + variants.len()) * shots.len().max(1) * width * height > camera::uncover::PIXELS
        {
            return Err("OCCLUSION_LIMIT".into());
        }
        Some(camera::uncover::Query {
            variants,
            max: q.max,
            within: q
                .within
                .map(|t| t.resolve(owner, &c.grid, &p.db))
                .transpose()?,
        })
    } else {
        None
    };
    let pose = owner.world_pose();
    let options = camera::Options {
        materials: materials.unwrap_or_default(),
        probes_only: before.is_none()
            && extract.is_none()
            && materials.is_none()
            && !image.enabled()
            && coverage.is_none()
            && (!picks.is_empty() || pick.is_some()),
        occlusion,
        contrast,
        glass,
        cutouts,
        antialias,
        blockers: blockers.unwrap_or_default(),
        uncover,
        extract,
        coverage: coverage
            .unwrap_or_default()
            .into_iter()
            .map(|target| target.resolve(owner, &c.grid, &p.db))
            .collect::<Outcome<_>>()?,
        picks,
        angle,
        fit,
        studio: studio_light,
        before,
        image,
        walk: walk.map(|q| q.resolve(owner)).transpose()?,
        shots: shots
            .into_iter()
            .map(|shot| shot.resolve(owner, pose, Mark::camera))
            .collect::<Outcome<_>>()?,
    };
    let permit = crate::jobs::media()?;
    let g = c.generation;
    let axis = planes.iter().position(Option::is_some).unwrap_or(1);
    let layer = if let Some(level) = planes[axis] {
        let index = level
            .checked_sub(c.grid.origin[axis])
            .ok_or("INVALID_SLICE")? as usize;
        if index >= c.grid.size[axis] {
            return Err("INVALID_SLICE".into());
        }
        index
    } else {
        0
    };
    let (eye, rotation) = if let (Some(eye), Some(focus)) = (eye, focus) {
        Shot { eye, focus, fov }.camera(&c.grid)?
    } else if matches!(mode, View::Camera) && options.shots.is_empty() && options.walk.is_none() {
        let s = p.state();
        s.check(g)?;
        let mut pos = s.position.ok_or("NOT_CONNECTED")?;
        pos[1] += s.motion.physics.eye();
        let eye: Point = std::array::from_fn(|i| pos[i] - c.grid.origin[i] as f64);
        if (0..3).any(|i| eye[i] < 0. || eye[i] >= c.grid.size[i] as f64) {
            return Err("CAMERA_OUTSIDE_REGION".into());
        }
        (eye, s.rotation)
    } else {
        ([0.; 3], [0.; 2])
    };
    let db = Arc::clone(&p.db);
    let (mut result, part) = crate::jobs::compute("RENDER_FAILED", move || -> Outcome<_> {
        let _slot = permit;
        let scene = Scene {
            grid: &c.grid,
            db: &db,
        };
        let mut part = None;
        let mut value = c.meta();
        let mut report = json!({"kind":"schematic","clientPixels":false,"unknownColor":"#605373"});
        let (w, h, mut pixels) = if matches!(mode, View::Camera | View::Iso) {
            let camera = Camera {
                eye,
                rotation,
                iso: matches!(mode, View::Iso),
                fov: fov.unwrap_or(80.),
                pick,
            };
            if let Some(b) = &options.before {
                report["before"] = b.meta();
            }
            let frame = scene
                .project(&camera, width, &options)
                .map_err(|mut fault| {
                    // A frozen walk can fail in the shared live path planner.
                    // Keep its frontier but attribute it to the actual volume.
                    if options.walk.is_some() && fault.0.get("source").is_some() {
                        fault.0["source"] = c.source().into();
                    }
                    fault
                })?;
            if let Some(q) = options.extract {
                part = frame.hits.finish(q, &scene, &mut report["extract"]);
            }
            if let Value::Object(data) = frame.report {
                report.as_object_mut().unwrap().extend(data);
            }
            if (image.enabled() || contrast) && studio_light != camera::Studio::Off {
                report["blockLight"] = "predictedInVolume".into();
                if studio_light == camera::Studio::Night {
                    report["night"] = true.into();
                }
                report["lighting"] = "illustrative".into();
                report["surfaces"] = "proceduralOpaque".into();
            }
            if glass || cutouts {
                report["surfaces"] = match (glass, cutouts) {
                    (true, true) => "schematicGlassAndCutouts",
                    (_, true) => "schematicCutouts",
                    _ => "schematicGlass",
                }
                .into();
                report["layerLimit"] = camera::MAX_LAYERS.into();
            }
            (frame.width, frame.height, frame.pixels)
        } else {
            let voxel = if actors.is_some() { None } else { pick };
            let (w, h, pixels, probe) = scene.plan(mode, axis, layer, width, voxel);
            if !probe.is_null() {
                report["probe"] = probe;
            }
            (w, h, pixels)
        };
        report["width"] = w.into();
        report["height"] = h.into();
        if let Some(actors) = actors {
            actors.paint(&db, &c.grid, w, &mut pixels, pick, &mut report)?;
        }
        value["render"] = report;
        if !pixels.is_empty() {
            value["_png"] = encode(w, h, &pixels)?.into();
        }
        Ok((value, part))
    })
    .await??;
    if p.state().generation != g {
        return Err("STALE_MARKER".into());
    }
    if let Some((grid, plan)) = part {
        let c = plan.publish(p, g, Arc::new(grid), false)?;
        result["render"]["extract"]["ref"] = c.id.into();
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ray::{self, End, Ray};
    impl Scene<'_> {
        fn sample(&self, eye: Point, dir: Point) -> (Color, Option<Pos>) {
            match ray::trace(self.grid, self.db, None, &Ray::new(eye, dir)) {
                End::Block(h) => (
                    self.db.block(h.id).map_or(UNKNOWN, |b| b.color),
                    Some(h.cell),
                ),
                _ => (EMPTY, None),
            }
        }
        fn render(&self, c: Camera, width: usize) -> (usize, usize, Vec<u8>, Value) {
            let mut r = self
                .project(
                    &c,
                    width,
                    &camera::Options {
                        image: camera::Image::Normal,
                        ..Default::default()
                    },
                )
                .unwrap();
            (r.width, r.height, r.pixels, r.report["probe"].take())
        }
    }
    #[test]
    fn cutouts_reveal_the_next_surface_but_never_unknown_terrain() {
        let db = Registry::load("26.4.1").unwrap();
        let block = |name| db.blocks.iter().find(|b| b.name == name).unwrap().default;
        let scan = |id, behind, y, z| {
            let grid = Grid {
                origin: [0; 3],
                size: [2, 1, 1],
                ids: vec![id, behind],
            };
            let scene = Scene {
                grid: &grid,
                db: &db,
            };
            scene.sample([-1., y, z], [1., 0., 0.])
        };
        let slab = block("oak_slab");
        let stair = block("oak_stairs");
        assert_eq!(scan(slab, 1, 0.25, 0.75).1, Some([0, 0, 0]));
        assert_eq!(scan(slab, 1, 0.5, 0.75).1, Some([1, 0, 0]));
        assert_eq!(scan(slab, 0, 0.75, 0.75), (EMPTY, None));
        assert_eq!(scan(stair, 1, 0.75, 0.25).1, Some([0, 0, 0]));
        assert_eq!(scan(stair, 1, 0.75, 0.75).1, Some([1, 0, 0]));
        assert_eq!(
            scan(stair, u16::MAX, 0.75, 0.75),
            (UNKNOWN, Some([1, 0, 0]))
        );
        // The smaller box is closer even though it comes last.
        let boxes = [[20, 0, 0, 32, 32, 32], [0, 0, 0, 16, 16, 32]];
        assert_eq!(
            Ray::new([-1., 1.15, 0.5], [1., -0.5, 0.])
                .parts([0; 3], &boxes)
                .map(|p| p.1),
            Some(1)
        );
    }
    #[test]
    fn empty_column_differs_from_unknown_cover() {
        let db = Registry::load("26.4.1").unwrap();
        let grid = Grid {
            origin: [-10, 64, -5],
            size: [2, 2, 1],
            ids: vec![0, 1, 0, crate::world::UNKNOWN],
        };
        let scene = Scene {
            grid: &grid,
            db: &db,
        };
        let empty = scene.plan(View::Map, 1, 0, 96, Some([0., 0.])).3;
        assert_eq!(empty, json!({"pixel":[0,0],"hit":null}));
        let hidden = scene.plan(View::Height, 1, 0, 96, Some([1., 1.])).3;
        assert_eq!(
            hidden,
            json!({"pixel":[95,47],"hit":{"at":[-9,65,-5],"state":null}})
        );
    }

    #[test]
    fn rays_and_png() {
        let db = Registry::load("26.4.1").unwrap();
        let grid = Grid {
            origin: [0; 3],
            size: [2, 1, 1],
            ids: vec![0, 1],
        };
        let scene = Scene {
            grid: &grid,
            db: &db,
        };
        let eye = [0.5, 0.5, 0.5];
        assert_eq!(scene.sample(eye, [-1., 0., 0.]), (EMPTY, None));
        assert_eq!(scene.sample(eye, [1., 0., 0.]).1, Some([1, 0, 0]));
        assert_eq!(scene.sample([1., 2., 3.], [0., -1., 0.]), (EMPTY, None));
        for iso in [false, true] {
            let (w, h, pixels, probe) = scene.render(
                Camera {
                    eye,
                    rotation: [-90., 0.],
                    iso,
                    fov: 80.,
                    pick: Some([0.5, 0.5]),
                },
                96,
            );
            if !iso {
                assert_eq!(probe["hit"], json!({"at":[1,0,0],"state":"stone"}));
            }
            let data = STANDARD.decode(encode(w, h, &pixels).unwrap()).unwrap();
            assert!(data.starts_with(b"\x89PNG\r\n\x1a\n"));
            assert!(pixels.as_chunks::<3>().0.iter().any(|v| *v != EMPTY));
        }
        let incomplete = Grid {
            ids: vec![u16::MAX, 1],
            ..grid
        };
        let scene = Scene {
            grid: &incomplete,
            db: &db,
        };
        assert_eq!(
            scene.sample([-1., 0.5, 0.5], [1., 0., 0.]),
            (UNKNOWN, Some([0; 3]))
        );
        let (_, _, _, probe) = scene.render(
            Camera {
                eye: [-1., 0.5, 0.5],
                rotation: [-90., 0.],
                iso: false,
                fov: 80.,
                pick: Some([0.5, 0.5]),
            },
            96,
        );
        assert_eq!(probe["hit"], json!({"at":[0,0,0],"state":null}));
    }
}

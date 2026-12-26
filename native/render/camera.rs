mod delta;
mod diagnostic;
use diagnostic::Class;
pub(super) use diagnostic::Image;
pub(super) mod extract;
mod fit;
mod glass;
mod orbit;
mod stats;
use stats::Stats;
pub(super) mod target;
pub(super) mod uncover;
pub(super) mod walk;
use super::contrast;
use super::{Camera, Color, EMPTY, Scene, UNKNOWN, pixel, shade};
use crate::{
    ray::{self, End, Index, Ray, Surface},
    server::Outcome,
    state::Point,
    world::{Grid, Pos, UNKNOWN as MISSING},
};
use fit::Hull;
pub(super) use glass::MAX_LAYERS;
use serde::Deserialize;
use serde_json::{Value, json};
use target::Target;

#[derive(Deserialize, Clone, Copy)]
#[serde(untagged)]
pub(super) enum Angle {
    Fixed([f64; 2]),
    Auto(Auto),
}
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub(super) enum Auto {
    Auto,
}

use crate::model::marks::Shot;

#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(try_from = "Value")]
pub(super) enum Studio {
    #[default]
    Off,
    Day,
    Night,
}
impl TryFrom<Value> for Studio {
    type Error = &'static str;
    fn try_from(v: Value) -> Result<Self, Self::Error> {
        match v {
            Value::Bool(false) => Ok(Self::Off),
            Value::Bool(true) => Ok(Self::Day),
            Value::String(s) if s == "night" => Ok(Self::Night),
            _ => Err("invalid studio light"),
        }
    }
}

#[derive(Default)]
pub(super) struct Options {
    pub coverage: Vec<Target>,
    pub probes_only: bool,
    pub occlusion: bool,
    pub contrast: bool,
    pub glass: bool,
    pub cutouts: bool,
    pub antialias: bool,
    pub before: Option<crate::region::Capture>,
    pub materials: usize,
    pub blockers: usize,
    pub uncover: Option<uncover::Query>,
    pub extract: Option<extract::Query>,
    pub angle: Option<Angle>,
    pub fit: bool,
    pub image: Image,
    pub studio: Studio,
    pub picks: Vec<[f64; 2]>,
    pub shots: Vec<Shot>,
    pub walk: Option<walk::Walk>,
}

struct Projection {
    center: Ray,
    forward: Point,
    right: Point,
    down: Point,
    scale: f64,
    width: usize,
    height: usize,
    iso: bool,
}
impl Projection {
    fn new(grid: &Grid, c: &Camera, width: usize, angle: [f64; 2], hull: &Hull) -> Self {
        let size = grid.size.map(|v| v as f64);
        let [yaw, pitch] = if c.iso {
            angle
        } else {
            c.rotation.map(f64::from)
        };
        let (sy, cy) = yaw.to_radians().sin_cos();
        let (sp, cp) = pitch.to_radians().sin_cos();
        let forward = [-sy * cp, -sp, cy * cp];
        let right = [-cy, 0., -sy];
        let down = [sy * sp, -cp, -cy * sp];
        let span = |v: Point| (0..3).map(|i| v[i].abs() * size[i]).sum::<f64>();
        let (height, scale, eye) = if c.iso {
            let (w, u) = hull.project(right, size);
            let (h, v) = hull.project(down, size);
            let height =
                ((width as f64 * h / w).ceil() as usize).clamp(64, 512.max(width).min(width * 2));
            let scale = 1.05 * (w / width as f64).max(h / height as f64);
            let depth = span(forward) * 0.5 + 1.;
            let eye = std::array::from_fn(|i| {
                size[i] * 0.5 - forward[i] * depth + u * right[i] + v * down[i]
            });
            (height, scale, eye)
        } else {
            (
                width * 9 / 16,
                2. * (c.fov * 0.5).to_radians().tan() / width as f64,
                c.eye,
            )
        };
        Self {
            center: Ray::new(eye, forward),
            forward,
            right,
            down,
            scale,
            width,
            height,
            iso: c.iso,
        }
    }
    #[inline]
    fn ray(&self, x: usize, y: usize) -> Ray {
        self.subpixel(x as f64 + 0.5, y as f64 + 0.5)
    }
    #[inline]
    fn subpixel(&self, x: f64, y: f64) -> Ray {
        let v = (y - self.height as f64 * 0.5) * self.scale;
        let u = (x - self.width as f64 * 0.5) * self.scale;
        let offset: Point = std::array::from_fn(|i| self.right[i] * u + self.down[i] * v);
        if self.iso {
            // Parallel projection shares direction, signs and reciprocals.
            let mut beam = self.center;
            beam.eye = std::array::from_fn(|i| beam.eye[i] + offset[i]);
            beam
        } else {
            Ray::new(
                self.center.eye,
                std::array::from_fn(|i| self.forward[i] + offset[i]),
            )
        }
    }

    fn intersections(&self, size: [usize; 3]) -> usize {
        let hi = size.map(|v| v as f64);
        // From an interior eye every ray travels a positive distance up
        // to the boundary. Keep grazing rays on the usual slab test.
        let margin = ray::EPS * (1. + self.scale * (self.width + self.height) as f64);
        if !self.iso
            && self
                .center
                .eye
                .into_iter()
                .zip(hi)
                .all(|(v, h)| v > margin && v < h - margin)
        {
            return self.width * self.height;
        }
        (0..self.height)
            .map(|y| {
                (0..self.width)
                    .filter(|&x| self.ray(x, y).span([0.; 3], hi).is_some())
                    .count()
            })
            .sum()
    }
}

struct Lens<'a> {
    scene: &'a Scene<'a>,
    index: Option<Index>,
    before: Option<(&'a Grid, Index)>,
    hull: Hull,
    regions: &'a [Target],
    field: Option<crate::light::Field>,
    night: bool,
    glass: bool,
    cutouts: bool,
}
impl<'a> Lens<'a> {
    fn new(scene: &'a Scene<'a>, options: &'a Options, sparse: bool) -> Outcome<Self> {
        let coverage = &options.coverage;
        if coverage.len() > contrast::REGIONS {
            return Err("COVERAGE_LIMIT".into());
        }
        let grid = scene.grid;
        let index = (!sparse).then(|| Index::new(grid));
        Ok(Self {
            scene,
            index,
            before: options
                .before
                .as_ref()
                .map(|b| (b.grid.as_ref(), Index::new(&b.grid))),
            regions: coverage,
            hull: if options.fit {
                Hull::new(grid, options.before.as_ref().map(|b| b.grid.as_ref()))
            } else {
                Hull::default()
            },
            field: ((options.image.enabled() || options.contrast) && options.studio != Studio::Off)
                .then(|| crate::light::Field::compute(grid, scene.db, false)),
            night: options.studio == Studio::Night,
            glass: options.glass,
            cutouts: options.cutouts,
        })
    }
    fn sky(&self) -> Color {
        if self.night { [16, 24, 44] } else { EMPTY }
    }
    #[inline]
    fn trace(&self, ray: &Ray) -> End {
        ray::trace(self.scene.grid, self.scene.db, self.index.as_ref(), ray)
    }
    fn probes(&self, p: &Projection, uv: [f64; 2]) -> (Value, Value) {
        let xy = pixel(uv, p.width, p.height);
        let beam = p.ray(xy[0], xy[1]);
        let end = self.trace(&beam);
        let (reason, cell, t) = match end {
            End::Block(h) => (
                if h.id == MISSING {
                    "unknown"
                } else {
                    "surface"
                },
                Some(h.cell),
                h.t,
            ),
            End::Exit(t) => ("boundary", None, t),
            End::Outside => ("outside", None, 0.),
        };
        let mut info = json!({"stop":reason});
        if let Some(layers) = self.transmission(&beam, end) {
            info[if self.cutouts {
                "optical"
            } else {
                "throughGlass"
            }] = layers.report(self, xy);
        }
        let round = |x: f64| (x * 100000.).round() / 100000.;
        if !matches!(end, End::Outside) {
            if !p.iso
                && let Some((entry, _, _)) =
                    beam.span([0.; 3], self.scene.grid.size.map(|n| n as f64))
                && entry > ray::EPS
            {
                info["entryDistance"] = round(beam.distance(entry)).into();
            }
            let hit = beam.at(t);
            let world: Point =
                std::array::from_fn(|i| round(hit[i] + f64::from(self.scene.grid.origin[i])));
            info["point"] = json!(world);
            info["distance"] = round(beam.distance(t)).into();
        }
        if let End::Block(h) = end
            && h.id != MISSING
            && h.t > 0.
        {
            info["normal"] = json!(beam.normal(h));
        }
        (self.scene.probe(Some(xy), cell), info)
    }

    // The usual single-frame pass only needs a centre ray, four coverage
    // counters and a colour. Isolate that inner loop from layers, comparison
    // geometry and per-target evidence storage.
    fn plain(&self, p: &Projection, pixels: &mut Vec<u8>) -> Stats {
        let mut stats = Stats::default();
        let stride = p.width * 3;
        let start = pixels.len();
        pixels.resize(start + stride * p.height, 0);
        if self.index.as_ref().is_some_and(Index::vacant) {
            pixels[start..].as_chunks_mut::<3>().0.fill(self.sky());
            return Stats::vacant(p.width * p.height, p.intersections(self.scene.grid.size));
        }
        // In flat light only state and face affect the colour. Nearby rays
        // usually share both, even across a run of individual blocks.
        let mut shades = [(MISSING, UNKNOWN); 6];
        for (y, row) in pixels[start..].chunks_exact_mut(stride).enumerate() {
            for (x, rgb) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                let ray = p.ray(x, y);
                let end = self.trace(&ray);
                stats.record(end);
                *rgb = if self.field.is_none()
                    && let End::Block(hit) = end
                    && hit.id != MISSING
                {
                    let side = hit.axis * 2 + usize::from(ray.dir[hit.axis] < 0.);
                    if shades[side].0 != hit.id {
                        shades[side] = (hit.id, self.color(&ray, hit, 0.));
                    }
                    shades[side].1
                } else {
                    self.opaque(&ray, end, |t| p.scale * if p.iso { 1. } else { t })
                };
            }
        }
        stats
    }

    fn raster(
        &self,
        p: &Projection,
        mut image: Option<&mut Vec<u8>>,
        output: Option<&Options>,
        hits: Option<&mut extract::Hits>,
    ) -> Stats {
        let mode = output.map_or(Image::Off, |o| o.image);
        let measure = output.is_some_and(|o| o.contrast);
        let materials = output.is_some_and(|o| o.materials != 0);
        let smooth = image.is_some() && output.is_some_and(|o| o.antialias);
        let rank = output.is_some_and(|o| o.blockers != 0);
        let occlusion = output.is_none_or(|o| o.occlusion);
        let uncover = output
            .filter(|o| o.walk.is_none())
            .and_then(|o| o.uncover.as_ref());
        let compare = output.and(self.before.as_ref());
        let mut window = output
            .and_then(|o| o.extract.as_ref().map(|q| (q, o.shots.len())))
            .zip(hits)
            .map(|((q, n), hits)| hits.begin(q, n, p, self.scene.grid, !self.regions.is_empty()));
        if mode == Image::Normal
            && window.is_none()
            && self.regions.is_empty()
            && !smooth
            && !measure
            && !materials
            && compare.is_none()
            && !self.glass
            && !self.cutouts
            && let Some(buf) = &mut image
        {
            return self.plain(p, buf);
        }
        if smooth
            && mode == Image::Normal
            && p.width * p.height >= 128 * 1024
            && let Some(buf) = image.take()
        {
            self.resample(p, buf);
        }
        let mut samples = measure.then(|| Vec::with_capacity(p.width * p.height));
        let mut stats = Stats::new(self.regions.len(), rank);
        if materials {
            stats.counts.resize(self.scene.db.states, 0);
        }
        for y in 0..p.height {
            for x in 0..p.width {
                let ray = p.ray(x, y);
                let end = self.trace(&ray);
                let changes = if let Some((grid, index)) = compare {
                    let before = ray::trace(grid, self.scene.db, Some(index), &ray);
                    stats.compare(before, end, self.regions, [x, y])
                } else {
                    Class::Context
                };
                let (mask, visibility) = stats.count(end, self, &ray, [x, y], occlusion, uncover);
                if let Some(select) = &mut window {
                    select.add(x, y, end, mask);
                }
                // A glass stack spans several cache lines. Keep storage and
                // the second walk out of the usual opaque/miss path.
                let shade = measure || (image.is_some() && !smooth);
                let footprint = |t| p.scale * if p.iso { 1. } else { t };
                let (mask, rgb) = if (self.glass || self.cutouts)
                    && let Some(layers) = self.transmission(&ray, end)
                {
                    let mask = layers.count(&mut stats, self, mask);
                    (
                        mask,
                        if shade {
                            layers.composite(self, &ray, footprint)
                        } else {
                            EMPTY
                        },
                    )
                } else {
                    (
                        mask,
                        if shade {
                            self.opaque(&ray, end, footprint)
                        } else {
                            EMPTY
                        },
                    )
                };
                if let Some(buf) = &mut image {
                    let color = if smooth { self.antialias(p, x, y) } else { rgb };
                    buf.extend(match mode {
                        Image::Changes => changes.paint(color),
                        Image::Visibility => visibility.paint(color),
                        _ => color,
                    });
                }
                if let Some(frame) = &mut samples {
                    frame.push((mask, rgb));
                }
            }
        }
        if let Some(samples) = samples {
            let contours = contrast::measure(&samples, p.width, self.regions.len());
            for (area, c) in stats.areas.iter_mut().zip(contours) {
                area.contour = Some(c);
            }
        }
        stats
    }

    // Large, four-sample beauty renders dominate CPU time. Keep all stateful
    // evidence in one centre-ray pass. Independent colour strips can write
    // their final positions in the PNG buffer in any order.
    fn resample(&self, p: &Projection, dst: &mut Vec<u8>) {
        use std::{sync::Mutex, thread};

        const ROWS: usize = 8;
        let stride = p.width * 3;
        let start = dst.len();
        dst.resize(start + stride * p.height, 0);
        let work = Mutex::new(dst[start..].chunks_mut(stride * ROWS).enumerate());
        // Release the lock before tracing. The iterator hands out disjoint
        // mutable slices, with no row copies or per-pixel synchronization.
        let take = || work.lock().unwrap_or_else(|e| e.into_inner()).next();
        let paint = || {
            while let Some((band, pixels)) = take() {
                for (j, row) in pixels.chunks_exact_mut(stride).enumerate() {
                    let y = band * ROWS + j;
                    for (x, color) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                        *color = self.antialias(p, x, y);
                    }
                }
            }
        };
        // At most two simultaneous media jobs. Share cores between them
        // and let the caller drain all work on thread creation failure.
        let slots = thread::available_parallelism().map_or(1, |n| n.get().div_ceil(2).min(4));
        thread::scope(|scope| {
            for _ in 1..slots {
                if thread::Builder::new().spawn_scoped(scope, paint).is_err() {
                    break;
                }
            }
            paint();
        });
    }

    // Four deterministic, rotated subpixel samples. Average light, not
    // encoded sRGB. Coverage, deltas and picks stay on the centre ray.
    fn antialias(&self, p: &Projection, x: usize, y: usize) -> Color {
        let mut sum = [0.; 3];
        for [dx, dy] in [
            [0.375, 0.125],
            [0.875, 0.375],
            [0.125, 0.625],
            [0.625, 0.875],
        ] {
            let beam = p.subpixel(x as f64 + dx, y as f64 + dy);
            let end = self.trace(&beam);
            let width = |t| p.scale * 0.5 * if p.iso { 1. } else { t };
            let rgb = if (self.glass || self.cutouts)
                && let Some(layers) = self.transmission(&beam, end)
            {
                layers.composite(self, &beam, width)
            } else {
                self.opaque(&beam, end, width)
            };
            for (s, c) in sum.iter_mut().zip(glass::linear(rgb)) {
                *s += c;
            }
        }
        sum.map(|v| glass::encode(v * 0.25))
    }
    #[inline]
    fn opaque(&self, beam: &Ray, end: End, width: impl Fn(f64) -> f64) -> Color {
        match end {
            End::Block(hit) if hit.id == MISSING => UNKNOWN,
            End::Block(hit) => self.color(beam, hit, width(hit.t)),
            _ => self.sky(),
        }
    }

    fn color(&self, ray: &Ray, hit: Surface, footprint: f64) -> Color {
        let b = self.scene.db.block(hit.id).unwrap();
        let color = b.face_color(hit.id, hit.axis, ray.dir[hit.axis] < 0.);
        let Some(field) = &self.field else {
            return shade(
                color,
                match hit.axis {
                    0 => 0.72,
                    1 if ray.dir[1] > 0. => 0.58,
                    1 => 1.08,
                    _ => 0.88,
                },
            );
        };
        let grid = self.scene.grid;
        let normal = ray.normal(hit);
        let at = ray.at(hit.t);
        let world: Pos = std::array::from_fn(|i| grid.origin[i] + hit.cell[i]);
        let detail = super::material::variation(b, hit, world, at, footprint);
        let sun = [-0.48, 0.83, 0.29];
        let dot = f64::from(normal[hit.axis]) * sun[hit.axis];
        let light = if !self.night && dot > 0. {
            let offset = std::array::from_fn(|k| at[k] + 0.0001 * f64::from(normal[k]));
            self.sunlight(&Ray::new(offset, sun)) * dot.sqrt()
        } else {
            0.
        };
        // Continuous contact darkening near intersecting voxels. Lighting
        // is illustrative only and cannot affect picks or visibility.
        // A hit on an interior plane (slab, stair) samples its own
        // voxel. Faces flush with a cell boundary sample the neighbour.
        let mut sample = world;
        let a = hit.axis;
        if (at[a] - f64::from(hit.cell[a] + i32::from(normal[a] > 0))).abs() < 1e-6 {
            sample[a] += normal[a];
        }
        let mut ao = 1.;
        for k in 0..3 {
            if k == hit.axis {
                continue;
            }
            let edge = (at[k] - f64::from(hit.cell[k])).clamp(0., 1.);
            let mut other = sample;
            other[k] += if edge > 0.5 { 1 } else { -1 };
            if let Some(i) = grid.index(other)
                && grid.ids[i] != MISSING
                && grid.ids[i] != 0
            {
                ao *= 1. - 0.21 * (edge * 2. - 1.).powi(2);
            }
        }
        let fill = match hit.axis {
            1 if normal[1] > 0 => 0.86,
            1 => 0.55,
            0 => 0.66,
            _ => 0.75,
        };
        let emission = b.features(hit.id).emission();
        let luminous = f64::from(emission) / 15.;
        let power = f64::from(field.get(grid, sample).unwrap_or_default().max(emission)) / 15.;
        let bounce = power * power;
        let sky = self.sky();
        let fog = (ray.distance(hit.t) * 0.00072).min(0.20);
        std::array::from_fn(|k| {
            let ambient = fill * [0.94, 1., 1.10][k];
            let key = if self.night {
                fill * [0.26, 0.34, 0.52][k] + bounce * [0.94, 0.79, 0.60][k]
            } else {
                ambient + 0.34 * light * [1.10, 1., 0.87][k] + bounce * [0.22, 0.155, 0.09][k]
            };
            let brightness = key * ao + 0.38 * luminous;
            let raw = f64::from(color[k]) * brightness * detail;
            // Keep highlight structure on pale blocks under the key light.
            let surface = if raw > 205. {
                205. + 50. * (raw - 205.) / (raw - 155.)
            } else {
                raw
            };
            (surface * (1. - fog) + f64::from(sky[k]) * fog)
                .round()
                .clamp(0., 255.) as u8
        })
    }
}

pub(super) struct Frame {
    pub hits: extract::Hits,
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u8>,
    pub report: Value,
}

impl Scene<'_> {
    pub(super) fn project(
        &self,
        camera: &Camera,
        width: usize,
        options: &Options,
    ) -> Outcome<Frame> {
        let sparse = options.probes_only && !matches!(options.angle, Some(Angle::Auto(_)));
        let lens = Lens::new(self, options, sparse)?;
        if (options.occlusion || options.contrast || options.before.is_some())
            && options.shots.len().max(1)
                * width
                * (if camera.iso {
                    width.max(512)
                } else {
                    width * 9 / 16
                })
                * options.coverage.len()
                > 3_145_728
        {
            return Err("OCCLUSION_LIMIT".into());
        }
        if options.shots.len() > 8
            || options.picks.len() > 32
            || options
                .picks
                .iter()
                .flatten()
                .any(|v| !(0.0..=1.0).contains(v))
        {
            return Err("CAMERA_LIMIT".into());
        }
        let mut report = json!({"geometry":"approximateBoxes"});
        options
            .image
            .describe(!options.coverage.is_empty(), &mut report);
        if options.antialias {
            report["sampling"] = json!({"image":4,"evidence":"center"});
        }
        let mut pixels = Vec::new();
        let mut frames = Vec::new();
        let mut hits = extract::Hits::default();
        // A framing camera may intentionally be outside a design. The
        // clipped foreground is unobserved, even for an all-known crop.
        let outside =
            |eye: Point| (0..3).any(|i| eye[i] < 0. || eye[i] >= self.grid.size[i] as f64);
        let generated;
        let shots = if let Some(q) = &options.walk {
            generated = q.review(&lens, width, camera.fov, options, &mut report)?;
            if !options.image.enabled()
                && !options.contrast
                && options.materials == 0
                && options.blockers == 0
                && camera.pick.is_none()
            {
                // All evidence requested was computed by the cropped rays.
                return Ok(Frame {
                    hits,
                    width,
                    height: width * 9 / 16,
                    pixels,
                    report,
                });
            }
            report["walk"]["shots"] = json!(generated);
            &generated
        } else {
            &options.shots
        };
        if !shots.is_empty() {
            let mut rows = Vec::new();
            let mut clipped = Vec::new();
            for shot in shots {
                let (eye, rotation) = shot.camera(self.grid)?;
                if outside(eye) {
                    clipped.push(rows.len());
                }
                let c = Camera {
                    eye,
                    rotation,
                    iso: false,
                    fov: shot.fov.unwrap_or(camera.fov),
                    pick: camera.pick,
                };
                let p = Projection::new(self.grid, &c, width, [0.; 2], &lens.hull);
                let mut row = if options.probes_only {
                    json!({})
                } else {
                    lens.raster(
                        &p,
                        options.image.enabled().then_some(&mut pixels),
                        Some(options),
                        Some(&mut hits),
                    )
                    .report(self, options, &mut frames)
                };
                if let Some(uv) = camera.pick {
                    let (probe, ray) = lens.probes(&p, uv);
                    row["probe"] = probe;
                    row["ray"] = ray;
                }
                rows.push(row);
            }
            let tile_height = width * 9 / 16;
            let (w, h) = sheet(&mut pixels, width, tile_height, rows.len(), lens.sky());
            if options.walk.is_none()
                && let Some(q) = &options.uncover
            {
                report["uncover"] = uncover::report(self, &frames, q);
            }
            if !clipped.is_empty() {
                report["eyeOutside"] = json!(clipped);
            }
            report["shots"] = rows.into();
            report["tileSize"] = json!([width, tile_height]);
            return Ok(Frame {
                hits,
                width: w,
                height: h,
                pixels,
                report,
            });
        }
        if !camera.iso && outside(camera.eye) {
            report["eyeOutside"] = json!([0]);
        }
        let mut angle = [135., (1. / 3f64.sqrt()).asin().to_degrees()];
        if camera.iso {
            match options.angle {
                Some(Angle::Fixed([yaw, pitch])) => {
                    if yaw.abs() > 360. || pitch.abs() > 90. {
                        return Err("INVALID_ANGLE".into());
                    }
                    angle = [yaw, pitch];
                }
                Some(Angle::Auto(_)) => {
                    let (selected, metrics) = lens.choose(camera, width);
                    angle = selected;
                    report["selection"] = metrics;
                }
                None => {}
            }
            report["angle"] = json!(angle);
        }
        let p = Projection::new(self.grid, camera, width, angle, &lens.hull);
        if options.fit {
            report["fit"] = json!({"unitsPerPixel":p.scale,"includesUnknown":true});
        }
        if options.image.enabled() {
            pixels.reserve(p.width * p.height * 3);
        }
        if !options.probes_only {
            let stats = lens.raster(
                &p,
                options.image.enabled().then_some(&mut pixels),
                Some(options),
                Some(&mut hits),
            );
            report["coverage"] = stats.report(self, options, &mut frames);
            if let Some(q) = &options.uncover {
                report["uncover"] = uncover::report(self, &frames, q);
            }
        }
        if let Some(uv) = camera.pick {
            let (probe, ray) = lens.probes(&p, uv);
            report["probe"] = probe;
            report["ray"] = ray;
        }
        if !options.picks.is_empty() {
            report["picks"] = Value::Array(
                options
                    .picks
                    .iter()
                    .map(|&uv| {
                        let (mut v, r) = lens.probes(&p, uv);
                        v["ray"] = r;
                        v
                    })
                    .collect(),
            );
        }
        Ok(Frame {
            hits,
            width: p.width,
            height: p.height,
            pixels,
            report,
        })
    }
}

// One image block for a review set. Coverage coordinates stay tile-local.
fn sheet(
    pixels: &mut Vec<u8>,
    width: usize,
    height: usize,
    count: usize,
    sky: Color,
) -> (usize, usize) {
    let cols = count.min(2);
    let rows = count.div_ceil(cols);
    let (w, h) = (width * cols, height * rows);
    if cols > 1 && !pixels.is_empty() {
        let mut dst = sky.repeat(w * h);
        for (i, image) in pixels.chunks_exact(width * height * 3).enumerate() {
            let start = (i / cols * height * w + i % cols * width) * 3;
            for (row, line) in image.chunks_exact(width * 3).enumerate() {
                let at = start + row * w * 3;
                dst[at..at + line.len()].copy_from_slice(line);
            }
        }
        *pixels = dst;
    }
    (w, h)
}

#[test]
fn edge_shading_tracks_translated_geometry() {
    let db = crate::registry::Registry::load("26.3").unwrap();
    let id = crate::model::state(&db, "smooth_quartz").unwrap();
    let ray = Ray::new([0.98, 2.0, 0.5], [0., -1., 0.]);
    let hit = Surface {
        cell: [0; 3],
        id,
        t: 1.,
        axis: 1,
    };
    let options = Options {
        image: Image::Normal,
        studio: Studio::Night,
        ..Default::default()
    };
    for origin in [[0; 3], [-333, 113, 99]] {
        let pixel = |other| {
            let grid = Grid {
                origin,
                size: [2, 2, 1],
                ids: vec![id, 0, 0, other],
            };
            let scene = Scene {
                grid: &grid,
                db: &db,
            };
            let lens = Lens::new(&scene, &options, false).unwrap();
            lens.color(&ray, hit, 0.1)
        };
        let open = pixel(0);
        let edge = pixel(id);
        for k in 0..3 {
            let ratio = f64::from(edge[k]) / f64::from(open[k]);
            assert!((0.78..0.84).contains(&ratio), "{origin:?} {k} {ratio}");
        }
    }
}

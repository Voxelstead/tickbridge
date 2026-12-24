//! Headless schematic renderer. The camera samples the same frozen cells
//! exposed through mc_survey. No client assets, lighting or resource packs.
use crate::{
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

// Test only non-cubic cells visited by the grid traversal. The closest part
// determines both the face color and the block returned by a pixel pick.
fn part_face(eye: Point, dir: Point, pos: Pos, parts: &[[u8; 6]]) -> Option<usize> {
    let local: Point = std::array::from_fn(|i| eye[i] - f64::from(pos[i]));
    let inv = dir.map(|d| if d.abs() < 1e-10 { 0. } else { d.recip() });
    let mut nearest = f64::INFINITY;
    let mut hit = None;
    'part: for bounds in parts {
        let mut enter = 0_f64;
        let mut exit = nearest;
        let mut face = 1;
        for i in 0..3 {
            let lo = f64::from(bounds[i]) / 16.;
            let hi = f64::from(bounds[i + 3]) / 16.;
            if inv[i] == 0. {
                if !(lo..hi).contains(&local[i]) {
                    continue 'part;
                }
                continue;
            }
            let a = (lo - local[i]) * inv[i];
            let b = (hi - local[i]) * inv[i];
            if a.min(b) > enter {
                enter = a.min(b);
                face = i;
            }
            exit = exit.min(a.max(b));
            if exit <= enter {
                continue 'part;
            }
        }
        nearest = enter;
        hit = Some(face);
    }
    hit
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
                        shade(block.color, f)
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

    // Clip only whole layers known to be air. Unknown cells are opaque.
    // Reuse the cutoff across all rays in this projection.
    fn ceiling(&self) -> usize {
        let [w, _, d] = self.grid.size;
        self.grid
            .ids
            .iter()
            .rposition(|&id| id != 0)
            .map_or(0, |i| i / (w * d) + 1)
    }

    // Slab clipping followed by Amanatides-Woo grid traversal. Stop at
    // unknown cells so the camera never "sees through" an unloaded chunk.
    fn ray(&self, eye: Point, dir: Point, ceiling: usize) -> (Color, Option<Pos>) {
        if ceiling == 0 {
            return (EMPTY, None);
        }
        let [w, _, d] = self.grid.size;
        let size = [w, ceiling, d];
        let mut enter = 0f64;
        let mut exit = f64::INFINITY;
        let mut face = 1;
        let mut step = [0i32; 3];
        let mut dt = [f64::INFINITY; 3];
        for i in 0..3 {
            let hi = size[i] as f64;
            if dir[i].abs() < 1e-10 {
                if eye[i] < 0. || eye[i] >= hi {
                    return (EMPTY, None);
                }
                continue;
            }
            step[i] = if dir[i] > 0. { 1 } else { -1 };
            let inv = 1. / dir[i];
            dt[i] = inv.abs();
            let a = -eye[i] * inv;
            let b = (hi - eye[i]) * inv;
            if a.min(b) > enter {
                enter = a.min(b);
                face = i
            }
            exit = exit.min(a.max(b));
        }
        if exit <= enter {
            return (EMPTY, None);
        }
        let mut pos = [0; 3];
        let mut cross = [f64::INFINITY; 3];
        for i in 0..3 {
            pos[i] = (eye[i] + dir[i] * (enter + 1e-7)).floor() as i32;
            if step[i] != 0 {
                let b = pos[i] + i32::from(step[i] > 0);
                cross[i] = (b as f64 - eye[i]) / dir[i];
            }
        }
        while (0..3).all(|i| (pos[i] as usize) < size[i]) {
            let [x, y, z] = pos.map(|n| n as usize);
            let id = self.grid.at(x, y, z);
            if id != 0 {
                let Some(b) = self.db.block(id) else {
                    return (UNKNOWN, Some(pos));
                };
                if !b.air()
                    && let Some(surface) = match self.db.geometry(b, id) {
                        None => Some(face),
                        Some(parts) => part_face(eye, dir, pos, parts),
                    }
                {
                    let shade_factor = match surface {
                        0 => 0.72,
                        1 if step[1] > 0 => 0.58,
                        1 => 1.08,
                        _ => 0.88,
                    };
                    return (shade(b.color, shade_factor), Some(pos));
                }
            }
            face = if cross[0] <= cross[1] && cross[0] <= cross[2] {
                0
            } else if cross[1] <= cross[2] {
                1
            } else {
                2
            };
            if cross[face] >= exit {
                return (EMPTY, None);
            }
            pos[face] += step[face];
            cross[face] += dt[face];
        }
        (EMPTY, None)
    }

    fn render(&self, camera: Camera, width: usize) -> (usize, usize, Vec<u8>, Value) {
        let Camera {
            eye,
            rotation,
            iso,
            fov,
            pick,
        } = camera;
        let [w, h, d] = self.grid.size.map(|v| v as f64);
        let (yaw, pitch) = if iso {
            (135f64.to_radians(), (1. / 3f64.sqrt()).asin())
        } else {
            (
                (rotation[0] as f64).to_radians(),
                (rotation[1] as f64).to_radians(),
            )
        };
        let (sy, cy) = yaw.sin_cos();
        let (sp, cp) = pitch.sin_cos();
        let forward = [-sy * cp, -sp, cy * cp];
        let right = [-cy, 0., -sy];
        let down = [sy * sp, -cp, -cy * sp];
        let span = (w + d) * std::f64::consts::FRAC_1_SQRT_2;
        let vertical = span * sp + h * cp;
        let height = if iso {
            ((width as f64 * vertical / span).ceil() as usize).clamp(64, 512)
        } else {
            width * 9 / 16
        };
        let scale = if iso {
            1.05 * (span / width as f64).max(vertical / height as f64)
        } else {
            2. * (fov * 0.5).to_radians().tan() / width as f64
        };
        let center = [w / 2., h / 2., d / 2.];
        let ceiling = self.ceiling();
        let mut pixels = Vec::with_capacity(width * height * 3);
        let trace = |x: usize, y: usize| {
            let v = (y as f64 + 0.5 - height as f64 / 2.) * scale;
            let u = (x as f64 + 0.5 - width as f64 / 2.) * scale;
            let offset: Point = std::array::from_fn(|i| right[i] * u + down[i] * v);
            if iso {
                let start = std::array::from_fn(|i| center[i] + offset[i] - forward[i] * 256.);
                self.ray(start, forward, ceiling)
            } else {
                self.ray(
                    eye,
                    std::array::from_fn(|i| forward[i] + offset[i]),
                    ceiling,
                )
            }
        };
        for y in 0..height {
            for x in 0..width {
                pixels.extend(trace(x, y).0);
            }
        }
        let selected = pick.map(|uv| pixel(uv, width, height));
        let probe = self.probe(selected, selected.and_then(|[x, y]| trace(x, y).1));
        (width, height, pixels, probe)
    }
}

pub async fn view(p: &Player, args: Value) -> Outcome {
    let Request {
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
    } else {
        320
    });
    if !(96..=512).contains(&width) {
        return Err("INVALID_WIDTH".into());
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
    if matches!(mode, View::Slots) {
        if origin.is_some() || size.is_some() || r#ref.is_some() {
            return Err("SLOTS_USE_CURRENT_WINDOW".into());
        }
        return overlay::slots(p, width, pick).await;
    }
    let permit = crate::jobs::media()?;
    let region = Region {
        origin,
        size,
        r#ref,
    };
    let (c, actors) = if matches!(mode, View::Entities) {
        if region.r#ref.is_some() {
            return Err("LIVE_MAP_REQUIRED".into());
        }
        let mut s = p.state();
        let c = region.capture_locked(&mut s)?;
        let actors = overlay::Actors::capture(&s, &c.grid)?;
        (c, Some(actors))
    } else {
        (region.capture(p)?, None)
    };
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
    let (eye, rotation) = if let (Some(pos), Some(look)) = (eye, focus) {
        let local: Point = std::array::from_fn(|i| pos[i] - c.grid.origin[i] as f64);
        let [dx, dy, dz]: Point = std::array::from_fn(|i| look[i] - pos[i]);
        let horizontal = dx.hypot(dz);
        if local.iter().any(|n| n.abs() > 2048.) || !(1e-6..=4096.).contains(&horizontal.hypot(dy))
        {
            return Err("INVALID_CAMERA".into());
        }
        (
            local,
            [
                (-dx).atan2(dz).to_degrees() as f32,
                (-dy).atan2(horizontal).to_degrees() as f32,
            ],
        )
    } else if matches!(mode, View::Camera) {
        let s = p.state();
        s.check(g)?;
        let mut pos = s.position.ok_or("NOT_CONNECTED")?;
        pos[1] += 1.62;
        let eye: Point = std::array::from_fn(|i| pos[i] - c.grid.origin[i] as f64);
        if (0..3).any(|i| eye[i] < 0. || eye[i] >= c.grid.size[i] as f64) {
            return Err("CAMERA_OUTSIDE_REGION".into());
        }
        (eye, s.rotation)
    } else {
        ([0.; 3], [0.; 2])
    };
    let db = Arc::clone(&p.db);
    let result = crate::jobs::compute("RENDER_FAILED", move || -> Outcome {
        let _slot = permit;
        let scene = Scene {
            grid: &c.grid,
            db: &db,
        };
        let (w, h, mut pixels, probe) = if matches!(mode, View::Camera | View::Iso) {
            let camera = Camera {
                eye,
                rotation,
                iso: matches!(mode, View::Iso),
                fov: fov.unwrap_or(80.),
                pick,
            };
            scene.render(camera, width)
        } else {
            let voxel = if actors.is_some() { None } else { pick };
            scene.plan(mode, axis, layer, width, voxel)
        };
        let mut value = c.meta();
        value["render"] = json!({
            "kind":"schematic","clientPixels":false,"width":w,"height":h,"unknownColor":"#605373"
        });
        if matches!(mode, View::Camera | View::Iso) {
            value["render"]["geometry"] = "approximateBoxes".into();
        }
        if let Some(actors) = actors {
            actors.paint(&db, &c.grid, w, &mut pixels, pick, &mut value["render"])?;
        }
        if !probe.is_null() {
            value["render"]["probe"] = probe;
        }
        value["_png"] = encode(w, h, &pixels)?.into();
        Ok(value)
    })
    .await??;
    if p.state().generation != g {
        return Err("STALE_MARKER".into());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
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
            scene.ray([-1., y, z], [1., 0., 0.], scene.ceiling())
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
        let boxes = [[10, 0, 0, 16, 16, 16], [0, 0, 0, 8, 8, 16]];
        assert_eq!(
            part_face([-1., 1.15, 0.5], [1., -0.5, 0.], [0; 3], &boxes),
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
        assert_eq!(
            scene.ray(eye, [-1., 0., 0.], scene.ceiling()),
            (EMPTY, None)
        );
        assert_eq!(
            scene.ray(eye, [1., 0., 0.], scene.ceiling()).1,
            Some([1, 0, 0])
        );
        assert_eq!(
            scene.ray([1., 2., 3.], [0., -1., 0.], scene.ceiling()),
            (EMPTY, None)
        );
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
            scene.ray([-1., 0.5, 0.5], [1., 0., 0.], scene.ceiling()),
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

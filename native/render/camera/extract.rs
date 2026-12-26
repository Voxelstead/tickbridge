//! Detach a sparse component from opaque centre hits. Projected cells are
//! counted on the same rays as coverage, never inferred from PNG colours.
//! Hidden, unobserved and explicitly protected cells do not enter the mask.
mod shield;
use super::{End, Grid, MISSING, Point, Pos, Projection, Scene};
use crate::{model::Plan, server::Outcome};
use serde::Deserialize;
use serde_json::{Value, json};
use shield::Shield;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(in crate::render) struct Query {
    rect: Option<[[f64; 2]; 2]>,
    polygon: Option<Vec<[f64; 2]>>,
    min_fill: Option<usize>,
    min_shots: Option<usize>,
    min_pixels: Option<usize>,
    #[serde(default)]
    protect_last: usize,
    protect_from: Option<[Point; 2]>,
}
impl Query {
    fn active(&self, shots: usize) -> usize {
        shots.max(1).saturating_sub(self.protect_last)
    }
    pub(in crate::render) fn validate(&self, shots: usize) -> Outcome<()> {
        if self.rect.is_some_and(|[lo, hi]| {
            (0..2).any(|axis| !(0.0..hi[axis]).contains(&lo[axis]) || hi[axis] > 1.)
        }) || self.polygon.as_ref().is_some_and(|p| {
            !(3..=64).contains(&p.len()) || p.iter().flatten().any(|v| !(0.0..=1.0).contains(v))
        }) || !(1..=100).contains(&self.min_fill.unwrap_or(1))
            || self.protect_from.is_some_and(|[lo, hi]| {
                (0..3).any(|k| lo[k] < -30_000_000. || hi[k] > 30_000_000. || lo[k] > hi[k])
            })
            || !(1..=self.active(shots)).contains(&self.min_shots.unwrap_or(1))
            || !(1..=1_048_576).contains(&self.min_pixels.unwrap_or(1))
        {
            return Err("INVALID_SELECTION".into());
        }
        Ok(())
    }
}

#[derive(Default)]
pub(in crate::render) struct Hits {
    samples: Vec<u32>,
    protection: Vec<Shield>,
    unknown: usize,
    unobserved: usize,
    protected: usize,
    shots: u32,
}

// Pixel centres, even-odd fill. Cache the crossings for one scanline,
// including concave outlines. A shared vertex counts at its lower Y only.
// https://www.w3.org/TR/SVG2/painting.html#FillRuleProperty
struct Polygon<'a> {
    points: &'a [[f64; 2]],
    size: [usize; 2],
    row: usize,
    cuts: Vec<usize>,
}

fn boundary(coord: f64, size: usize) -> usize {
    (coord * size as f64 - 0.5).ceil() as usize
}

impl Polygon<'_> {
    fn contains(&mut self, x: usize, y: usize) -> bool {
        if self.row != y {
            self.row = y;
            self.cuts.clear();
            let v = (y as f64 + 0.5) / self.size[1] as f64;
            let mut last = self.points[self.points.len() - 1];
            for &next in self.points {
                let (a, b) = if last[1] < next[1] {
                    (last, next)
                } else {
                    (next, last)
                };
                last = next;
                if a[1] <= v && v < b[1] {
                    let t = (v - a[1]) / (b[1] - a[1]);
                    self.cuts
                        .push(boundary(a[0] + t * (b[0] - a[0]), self.size[0]));
                }
            }
            self.cuts.sort_unstable();
        }
        self.cuts.partition_point(|&c| c <= x) % 2 == 1
    }
}

pub(super) struct Window<'a> {
    hits: &'a mut Hits,
    polygon: Option<Polygon<'a>>,
    measure_fill: bool,
    lo: [usize; 2],
    hi: [usize; 2],
    width: usize,
    depth: usize,
    target: u16,
    shot: u32,
    veto: bool,
}
impl Hits {
    pub(super) fn begin<'a>(
        &'a mut self,
        q: &'a Query,
        shots: usize,
        p: &Projection,
        grid: &Grid,
        filtered: bool,
    ) -> Window<'a> {
        // A protected view is always checked in full, even if the
        // author selected a tiny rectangle in the working views.
        let veto = self.shots as usize >= q.active(shots);
        if veto {
            self.protection.push(Shield::new(p));
        }
        let [lo, hi] = q
            .rect
            .filter(|_| !veto)
            .unwrap_or([[0., 0.], [1., 1.]])
            .map(|[u, v]| [boundary(u, p.width), boundary(v, p.height)]);
        let polygon = q
            .polygon
            .as_deref()
            .filter(|_| !veto)
            .map(|points| Polygon {
                points,
                size: [p.width, p.height],
                row: usize::MAX,
                cuts: Vec::with_capacity(points.len()),
            });
        let shot = self.shots;
        self.shots += 1;
        Window {
            hits: self,
            polygon,
            measure_fill: q.min_fill.is_some(),
            lo,
            hi,
            width: grid.size[0],
            depth: grid.size[2],
            target: u16::from(filtered),
            shot,
            veto,
        }
    }

    pub(in crate::render) fn finish(
        mut self,
        query: Query,
        scene: &Scene<'_>,
        report: &mut Value,
    ) -> Option<(Grid, Plan)> {
        // Sort by cell, tile (3 bits), then outside (1 bit). At most
        // 2^22 cells. Only minFill needs samples outside the selection.
        self.samples.sort_unstable();
        let k = query.min_pixels.unwrap_or(1);
        let min = query.min_shots.unwrap_or(1);
        let mut selected = Vec::new();
        let active = query.active(self.shots as usize) as u32;
        let grid = scene.grid;
        if let Some(bounds) = query.protect_from {
            self.protection.push(Shield::area(bounds, grid.origin));
        }
        let mut vetoed = 0;
        let mut conservative = 0;
        let mut budget = 2_097_152;
        let (mut cells, mut pixels) = (0, 0);
        let mut lo = [i32::MAX; 3];
        let mut hi = [i32::MIN; 3];
        let fill = query.min_fill.unwrap_or_default();
        for hits in self.samples.chunk_by(|x, y| x >> 4 == y >> 4) {
            let split = hits.partition_point(|h| (h >> 1) & 7 < active);
            let mut seen = 0;
            let mut inside = 0;
            for tile in hits[..split].chunk_by(|x, y| x >> 1 == y >> 1) {
                let n = if fill == 0 {
                    tile.len()
                } else {
                    tile.partition_point(|h| h & 1 == 0)
                };
                inside += n;
                if n >= k && n * 100 >= tile.len() * fill {
                    seen += 1;
                }
            }
            if seen < min {
                continue;
            }
            if split != hits.len() {
                vetoed += 1;
                continue;
            }
            let index = (hits[0] >> 4) as usize;
            let p = grid.pos(index);
            if !self.protection.is_empty() {
                let cell = std::array::from_fn(|i| p[i] - grid.origin[i]);
                if self
                    .protection
                    .iter()
                    .any(|guard| !guard.hidden(scene, cell, &mut budget))
                {
                    if budget == 0 {
                        *report = json!({"method":"opaqueCenter","reason":"PROTECTION_LIMIT"});
                        return None;
                    }
                    conservative += 1;
                    continue;
                }
            }
            cells += 1;
            pixels += inside;
            if cells <= 65536 {
                selected.push(index)
            }
            for j in 0..3 {
                lo[j] = lo[j].min(p[j]);
                hi[j] = hi[j].max(p[j]);
            }
        }
        *report = json!({"method":"opaqueCenter","cells":cells,"pixels":pixels,
            "unknownPixels":self.unknown,"protectedPixels":self.protected});
        if !self.protection.is_empty() {
            if let Some([a, b]) = query.protect_from
                && (0..3).any(|i| {
                    let start = f64::from(grid.origin[i]);
                    a[i] < start || b[i] >= start + grid.size[i] as f64
                })
            {
                report["protectFromOutside"] = true.into();
            }
            report["excludedCells"] = vetoed.into();
            report["unprovenCells"] = conservative.into();
            if self.unobserved > 0 {
                report["unknownProtectedPixels"] = self.unobserved.into();
                report["reason"] = "UNOBSERVED_VIEW".into();
                return None;
            }
        }
        if cells == 0 {
            return None;
        }
        let size: [usize; 3] = std::array::from_fn(|j| (hi[j] - lo[j] + 1) as usize);
        report["origin"] = json!(lo);
        report["size"] = json!(size);
        let total = size.iter().product::<usize>();
        if total > 65536 || size.iter().any(|&v| v > 128) {
            report["reason"] = "MODEL_BOUNDS".into();
            return None;
        }
        let mut part = Grid {
            origin: lo,
            size,
            ids: vec![0; total],
        };
        let targets = selected
            .into_iter()
            .map(|i| {
                let j = part
                    .index(grid.pos(i))
                    .expect("selection inside computed bounds");
                part.ids[j] = grid.ids[i];
                j as u16
            })
            .collect();
        Some((
            part,
            Plan {
                marks: Default::default(),
                baseline: None,
                targets,
            },
        ))
    }
}

impl Window<'_> {
    pub(super) fn add(&mut self, x: usize, y: usize, end: End, mask: u16) {
        let End::Block(hit) = end else { return };
        let inside = x >= self.lo[0]
            && x < self.hi[0]
            && y >= self.lo[1]
            && y < self.hi[1]
            && self.polygon.as_mut().is_none_or(|p| p.contains(x, y));
        if !inside && !self.measure_fill {
            return;
        }
        if hit.id == MISSING {
            if self.veto {
                self.hits.unobserved += 1;
            } else if inside {
                self.hits.unknown += 1;
            }
        } else if mask == self.target {
            let [x, y, z]: Pos = hit.cell;
            let idx = (y as usize * self.depth + z as usize) * self.width + x as usize;
            self.hits
                .samples
                .push(((idx as u32) << 4) | self.shot << 1 | u32::from(!inside));
        } else if inside && !self.veto && mask & 1 != 0 {
            self.hits.protected += 1;
        }
    }
}

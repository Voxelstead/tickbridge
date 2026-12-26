//! Schematic glazing and cutouts. An interaction never consults this layer.
//! Traverse one surface per voxel (a pane often has several overlapping
//! boxes). Keep the first blocker, and report rear evidence separately.
use super::{Color, End, Lens, MISSING, Ray, Stats, Surface, UNKNOWN, ray};
use crate::registry::Block;
use serde_json::{Value, json};
use std::sync::OnceLock;

pub(in crate::render) const MAX_LAYERS: usize = 8;
fn opacity(b: &Block) -> Option<f64> {
    if b.swatch.family.as_ref() != "glass" {
        return None;
    }
    Some(match b.name.as_str() {
        "glass" | "glass_pane" => 0.16,
        "tinted_glass" => 0.70,
        _ => 0.38,
    })
}

pub(super) struct Layers {
    layers: [(Surface, f64); MAX_LAYERS],
    n: usize,
    rear: End,
    capped: bool,
}

pub(super) fn linear(rgb: Color) -> [f64; 3] {
    static LUT: OnceLock<[f64; 256]> = OnceLock::new();
    let values = LUT.get_or_init(|| {
        std::array::from_fn(|i| {
            let v = i as f64 / 255.;
            if v <= 0.04045 {
                v / 12.92
            } else {
                ((v + 0.055) / 1.055).powf(2.4)
            }
        })
    });
    rgb.map(|c| values[usize::from(c)])
}
pub(super) fn encode(v: f64) -> u8 {
    let v = if v <= 0.0031308 {
        12.92 * v
    } else {
        1.055 * v.powf(1. / 2.4) - 0.055
    };
    (v * 255.).round() as u8
}

impl Lens<'_> {
    fn alpha(&self, b: &Block, beam: &Ray, hit: Surface) -> Option<f64> {
        if self.cutouts && super::super::material::opening(b, hit, self.scene.grid.origin, beam) {
            return Some(0.);
        }
        if self.glass { opacity(b) } else { None }
    }
    pub(super) fn transmission(&self, beam: &Ray, end: End) -> Option<Layers> {
        if !self.glass && !self.cutouts {
            return None;
        }
        let End::Block(first) = end else { return None };
        self.alpha(self.scene.db.block(first.id)?, beam, first)?;
        let mut stack = Layers {
            layers: [(first, 0.); MAX_LAYERS],
            n: 0,
            rear: End::Outside,
            capped: false,
        };
        stack.rear = ray::trace_with(
            self.scene.grid,
            self.scene.db,
            self.index.as_ref(),
            beam,
            |b, hit| {
                let Some(alpha) = self.alpha(b, beam, hit) else {
                    return false;
                };
                if stack.n == MAX_LAYERS {
                    stack.capped = true;
                    return false;
                }
                stack.layers[stack.n] = (hit, alpha);
                stack.n += 1;
                true
            },
        );
        Some(stack)
    }
    pub(super) fn sunlight(&self, beam: &Ray) -> f64 {
        let mut factor = 1.;
        let mut n = 0;
        let end = if self.glass || self.cutouts {
            ray::trace_with(
                self.scene.grid,
                self.scene.db,
                self.index.as_ref(),
                beam,
                |b, hit| {
                    let Some(alpha) = self.alpha(b, beam, hit) else {
                        return false;
                    };
                    if n == MAX_LAYERS || b.name == "tinted_glass" {
                        return false;
                    }
                    factor *= 1. - alpha;
                    n += 1;
                    true
                },
            )
        } else {
            self.trace(beam)
        };
        match end {
            End::Block(h) if h.id == MISSING => 0.25,
            End::Block(_) => 0.,
            _ => factor,
        }
    }
}

impl Layers {
    pub(super) fn report(&self, lens: &Lens<'_>, xy: [usize; 2]) -> Value {
        let mut info = json!({"layers":self.n});
        if lens.cutouts {
            info["openings"] = self.layers[..self.n]
                .iter()
                .filter(|(_, alpha)| *alpha == 0.)
                .count()
                .into();
        }
        if self.capped {
            info["stop"] = "layerLimit".into();
            return info;
        }
        match self.rear {
            End::Block(h) if h.id == MISSING => info["stop"] = "unknown".into(),
            End::Block(h) => {
                info["stop"] = "surface".into();
                info["hit"] = lens.scene.probe(Some(xy), Some(h.cell))["hit"].take();
            }
            _ => info["stop"] = "boundary".into(),
        }
        info
    }
    pub(super) fn count(&self, stats: &mut Stats, lens: &Lens<'_>, mut mask: u16) -> u16 {
        // Structural coverage stays unchanged. Subtract openings on
        // the front surface only from the optional optical estimate.
        if self.layers[0].1 == 0. {
            for (i, a) in stats.areas.iter_mut().enumerate() {
                if mask & (1 << i) != 0 {
                    a.skipped += 1;
                }
            }
            mask = 0;
        }
        // Every nonzero pane contributes colour. Count a target only
        // once even when several of its cells are on the same ray.
        let mut reveal = |hit: &Surface| {
            for (i, (target, area)) in lens.regions.iter().zip(&mut stats.areas).enumerate() {
                if mask & (1 << i) == 0 && target.contains(hit) {
                    area.behind += 1;
                    mask |= 1 << i;
                }
            }
        };
        let mut colored = self.layers[0].1 != 0.;
        for (hit, alpha) in &self.layers[1..self.n] {
            if *alpha != 0. {
                reveal(hit);
                colored = true;
            }
        }
        if self.capped {
            stats.capped += 1;
            return super::contrast::UNKNOWN;
        }
        if let End::Block(hit) = self.rear {
            if hit.id == MISSING {
                stats.behind_unknown += 1;
                return super::contrast::UNKNOWN;
            }
            reveal(&hit);
        } else if !colored {
            return super::contrast::NO_HIT;
        }
        mask
    }
    /// Front-to-back source-over in linear sRGB. No per-pixel allocation.
    pub(super) fn composite(
        &self,
        lens: &Lens<'_>,
        beam: &Ray,
        scale: impl Fn(f64) -> f64,
    ) -> Color {
        let mut rgb = [0.; 3];
        let mut remaining = 1.;
        for &(hit, alpha) in &self.layers[..self.n] {
            if alpha == 0. {
                continue;
            }
            let layer = linear(lens.color(beam, hit, scale(hit.t)));
            for k in 0..3 {
                rgb[k] += remaining * alpha * layer[k];
            }
            remaining *= 1. - alpha;
        }
        let base = linear(match self.rear {
            _ if self.capped => UNKNOWN,
            End::Block(h) if h.id == MISSING => UNKNOWN,
            End::Block(h) => lens.color(beam, h, scale(h.t)),
            _ => lens.sky(),
        });
        std::array::from_fn(|k| encode(rgb[k] + remaining * base[k]))
    }
}

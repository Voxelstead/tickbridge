//! Procedural grain for the optional studio light. A fixed world-space
//! pattern makes crops comparable. Fade finer variation when a sample
//! covers more than one texel. No client assets or texture claims.
use crate::{ray::Surface, registry::Block, state::Point, world::Pos};

fn value(mut n: u32) -> f64 {
    n = n.wrapping_mul(0x7feb352d);
    n = (n ^ (n >> 15)).wrapping_mul(0x846ca68b);
    f64::from(n ^ (n >> 16)) / 4294967296. - 0.5
}

// Original, deliberately schematic masks. Use a single world-anchored
// sample per voxel. A camera translation must not change leaf placement.
// No collision, selection, crop or edit ever consults these masks.
pub(super) fn opening(b: &Block, hit: Surface, origin: Pos, beam: &crate::ray::Ray) -> bool {
    let grate = b.name.ends_with("copper_grate");
    let leaves = b.swatch.form.as_ref() == "leaves";
    if !(grate || leaves) {
        return false;
    }
    let at = beam.at(hit.t);
    let [i, j] = texel(hit, at);
    if grate {
        // Three apertures on each axis with a continuous outer rim.
        return !i.is_multiple_of(5) && !j.is_multiple_of(5);
    }
    let seed = key(std::array::from_fn(|k| origin[k] + hit.cell[k])) ^ (hit.axis as u32 * 3181);
    let broad = value(seed ^ (i / 2 * 211 + j / 2 * 991));
    let fine = value(seed ^ (i * 619 + j * 853 + 517));
    broad + fine * 0.65 > 0.29
}

fn texel(hit: Surface, at: Point) -> [u32; 2] {
    [[2, 1], [0, 2], [0, 1]][hit.axis]
        .map(|k| ((at[k] - f64::from(hit.cell[k])).clamp(0., 1.) * 15.99999) as u32)
}
fn key(world: Pos) -> u32 {
    let [x, y, z] = world.map(|v| v as u32);
    x.wrapping_mul(0xb5297a4d) ^ y.wrapping_mul(0x68e31da4) ^ z.wrapping_mul(0x1b56c4e9)
}

pub(super) fn variation(b: &Block, hit: Surface, world: Pos, at: Point, footprint: f64) -> f64 {
    let key = key(world);
    let grain = value(key) * 0.064;
    if footprint >= 0.25 {
        return 1. + grain;
    }
    let axis = hit.axis;
    let [u, _] = [[2, 1], [0, 2], [0, 1]][axis];
    let [i, j] = texel(hit, at);
    let noise = |a: u32, c: u32| value(key ^ (a * 527 + c * 7237 + 71));
    let seam = i == 0 || j == 0 || i == 15 || j == 15;
    let family = b.swatch.family.as_ref();
    let contrast = b.swatch.noise.unwrap_or(6.).clamp(2., 16.) * 0.015;
    let coarse = noise(i / 4, j / 4);
    let motif = match (family, b.swatch.form.as_ref()) {
        (_, "log") => {
            let direction = ["x", "y", "z"]
                .iter()
                .position(|&s| Some(s) == b.property(hit.id, "axis"))
                .unwrap_or(1);
            if direction == axis {
                let r = i.abs_diff(8).max(j.abs_diff(8));
                if r.is_multiple_of(3) { -0.09 } else { 0.04 }
            } else if direction == u {
                noise(i / 8, j) * 0.22
            } else {
                noise(i, j / 8) * 0.22
            }
        }
        ("wood", "block" | "stairs" | "slab") => {
            let edge = match j % 4 {
                0 => -0.14,
                3 => 0.045,
                _ => 0.035,
            };
            edge + noise(i / 6, j) * 0.14
        }
        (_, "leaves") => coarse * 0.32,
        ("metal" | "glass", _) if seam => -0.14,
        ("metal" | "glass", _) if i == 1 || j == 14 => 0.15,
        ("wool", _) => coarse * 0.08,
        _ if b.name.contains("brick") => {
            if j % 8 == 0 || (i + j / 8 * 8) % 16 == 0 {
                -0.18
            } else {
                0.04 + coarse * 0.08
            }
        }
        _ => coarse * 0.05,
    };
    let fade = (1. - 4. * footprint).clamp(0., 1.);
    1. + grain + fade * (motif + noise(i, j) * contrast * fade)
}

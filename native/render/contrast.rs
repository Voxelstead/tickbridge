//! Measurements on the exact RGB samples produced by the schematic lens.
//! A contour against an unknown cell, the edge of frame or a ray with no
//! surface cannot establish colour contrast against a known background.
use super::Color;
use crate::model::{oklab, oklab_error};
use serde_json::{Value, json};

pub(super) const REGIONS: usize = 12;
pub(super) const NO_HIT: u16 = 1 << REGIONS;
pub(super) const UNKNOWN: u16 = NO_HIT << 1;

#[derive(Default)]
pub(super) struct Contour {
    parts: usize,
    largest: usize,
    known: usize,
    unknown: usize,
    absent: usize,
    clipped: usize,
    sum: f64,
}

impl Contour {
    pub(super) fn report(&self) -> Value {
        let mut v = json!({"parts":self.parts,"largest":self.largest,"surfaceEdges":self.known});
        if self.known > 0 {
            v["meanOklab100"] = ((self.sum * 100. / self.known as f64).round() / 100.).into();
        }
        for (k, n) in [
            ("unknownEdges", self.unknown),
            ("noHitEdges", self.absent),
            ("frameEdges", self.clipped),
        ] {
            if n > 0 {
                v[k] = n.into();
            }
        }
        v
    }
}

// One bit per requested box. Overlapping boxes can share pixels. Four
// neighbours define a component and each exposed edge is counted once.
pub(super) fn measure(samples: &[(u16, Color)], width: usize, n: usize) -> Vec<Contour> {
    let mut seen = vec![0u16; samples.len()];
    let mut stack = Vec::new();
    let mut out: Vec<_> = (0..n).map(|_| Contour::default()).collect();
    for (i, c) in out.iter_mut().enumerate() {
        let bit = 1 << i;
        for start in 0..samples.len() {
            if samples[start].0 & bit == 0 || seen[start] & bit != 0 {
                continue;
            }
            stack.push(start);
            seen[start] |= bit;
            c.parts += 1;
            let mut size = 0;
            while let Some(p) = stack.pop() {
                size += 1;
                let x = p % width;
                let mut lab = None;
                for (q, in_frame) in [
                    (p.wrapping_sub(1), x > 0),
                    (p + 1, x + 1 < width),
                    (p.wrapping_sub(width), p >= width),
                    (p + width, p + width < samples.len()),
                ] {
                    if !in_frame {
                        c.clipped += 1;
                        continue;
                    }
                    let (mask, color) = samples[q];
                    if mask & bit != 0 {
                        if seen[q] & bit == 0 {
                            seen[q] |= bit;
                            stack.push(q)
                        }
                    } else if mask == UNKNOWN {
                        c.unknown += 1
                    } else if mask == NO_HIT {
                        c.absent += 1
                    } else {
                        let a = *lab.get_or_insert_with(|| oklab(samples[p].1));
                        c.sum += oklab_error(a, oklab(color)).sqrt();
                        c.known += 1;
                    }
                }
            }
            c.largest = c.largest.max(size);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_surfaces_from_crop_unknown_and_background() {
        let dark = [0; 3];
        let light = [255; 3];
        let samples = [
            (1, light),
            (0, dark),
            (NO_HIT, dark),
            (0, dark),
            (3, light),
            (3, light),
            (0, dark),
            (UNKNOWN, dark),
            (0, light),
        ];
        let c = measure(&samples, 3, 2);
        // Diagonal contact is not edge connectivity.
        assert_eq!(
            c[0].report(),
            json!({"parts":2,"largest":2,"surfaceEdges":5,
            "unknownEdges":1,"noHitEdges":1,"frameEdges":3,"meanOklab100":80.0})
        );
        assert_eq!(
            c[1].report(),
            json!({"parts":1,"largest":2,"surfaceEdges":3,
            "unknownEdges":1,"noHitEdges":1,"frameEdges":1,"meanOklab100":66.67})
        );
        assert!(
            measure(&[(1, dark)], 1, 1)[0]
                .report()
                .get("meanOklab100")
                .is_none()
        );
    }
}

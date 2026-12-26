//! Score a low-resolution orbit, then refine only its best neighbourhood.
//! Use the *requested* projection for both passes. In particular the 512 px
//! height limit can change the best angle for a tall landmark.
use super::{Camera, Lens, Projection, contrast::REGIONS};
use serde_json::{Value, json};

struct Candidate {
    angle: [f64; 2],
    visible: [f64; REGIONS],
    surface: f64,
    unknown: f64,
}

impl Candidate {
    fn score(&self, peak: &[f64]) -> f64 {
        // Relative area keeps small signs competitive with large buildings.
        let mut least = 1_f64;
        let mut total = 0.;
        let mut targets = 0;
        for (&best, &fraction) in peak.iter().zip(&self.visible) {
            if best > 0. {
                let score = fraction / best;
                least = least.min(score);
                total += score;
                targets += 1;
            }
        }
        let value = if targets == 0 {
            self.surface
        } else {
            0.5 * least + 0.4 * total / f64::from(targets) + 0.1 * self.surface
        };
        value - self.unknown
    }
}

impl Lens<'_> {
    fn rank(
        &self,
        c: &Camera,
        width: usize,
        preview: usize,
        angles: impl Iterator<Item = [f64; 2]>,
        seen: &mut [bool; REGIONS],
    ) -> [f64; 2] {
        let mut candidates = Vec::with_capacity(angles.size_hint().0);
        let mut peak = [0_f64; REGIONS];
        for angle in angles {
            let mut p = Projection::new(self.scene.grid, c, width, angle, &self.hull);
            p.height = (p.height * preview + width / 2) / width;
            p.scale *= width as f64 / preview as f64;
            p.width = preview;
            let stats = self.raster(&p, None, None, None);
            let area = (p.width * p.height) as f64;
            let mut visible = [0.; REGIONS];
            for (i, part) in stats.areas.iter().enumerate() {
                let projected =
                    (part.count + part.blocked + part.unobserved + part.uncertain).max(1);
                let pixels = part.visible() as f64;
                let fraction = pixels / projected as f64;
                // Relative visibility alone would reward tiny grazing silhouettes.
                // Width stays fixed across angles. Height depends on the framing.
                visible[i] = fraction * pixels.sqrt() / preview as f64;
                peak[i] = peak[i].max(visible[i]);
                seen[i] |= pixels > 0.;
            }
            candidates.push(Candidate {
                angle,
                visible,
                surface: stats.surface as f64 / area,
                unknown: stats.unknown as f64 / area,
            });
        }
        let mut choice = ([0.; 2], f64::NEG_INFINITY);
        for candidate in candidates {
            let value = candidate.score(&peak[..self.regions.len()]);
            if value > choice.1 {
                choice = (candidate.angle, value)
            }
        }
        choice.0
    }

    pub(super) fn choose(&self, c: &Camera, width: usize) -> ([f64; 2], Value) {
        let mut seen = [false; REGIONS];
        let coarse = [18., 36., 60.]
            .into_iter()
            .flat_map(|pitch| (0..8).map(move |i| [22.5 + 45. * f64::from(i), pitch]));
        let [yaw, pitch] = self.rank(c, width, 64, coarse, &mut seen);
        // Re-evaluate the centre at the same resolution as its neighbours.
        let fine = [0., -10., 10.].into_iter().flat_map(|dy| {
            [0., -15., 15.]
                .into_iter()
                .map(move |dx| [yaw + dx, pitch + dy])
        });
        let angle = self.rank(c, width, 96, fine, &mut seen);
        let unseen = (0..self.regions.len())
            .filter(|&i| !seen[i])
            .collect::<Vec<_>>();
        let metric = if self.regions.is_empty() {
            "surfaceMinusUnknown"
        } else {
            "balancedVisibility"
        };
        (
            angle,
            json!({"candidates":32,"coarseWidth":64,"width":96,"neverSampled":unseen,"metric":metric}),
        )
    }
}

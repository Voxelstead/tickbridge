//! First-hit coverage, per-target obstruction and optional comparison counters.
//! Only explicit analysis options allocate evidence or launch further rays.
use super::{
    Class, End, Lens, MISSING, Options, Pos, Ray, Scene, contrast, delta, ray, target, uncover,
};
use serde_json::{Value, json};

#[derive(Default)]
pub(super) struct Area {
    pub(super) delta: delta::Change,
    pub(super) count: usize,
    pub(super) blocked: usize,
    pub(super) behind: usize,
    pub(super) skipped: usize,
    pub(super) unobserved: usize,
    pub(super) uncertain: usize,
    obstacle: Option<([usize; 2], Pos)>,
    fronts: Option<target::Blockers>,
    pub(super) contour: Option<contrast::Contour>,
    first: [usize; 2],
    lo: [usize; 2],
    hi: [usize; 2],
}
impl Area {
    pub(super) fn visible(&self) -> usize {
        self.count - self.skipped + self.behind
    }
    fn record(&mut self, at: [usize; 2]) {
        if self.count == 0 {
            self.first = at;
            self.lo = at;
            self.hi = at;
        } else {
            for (k, v) in at.into_iter().enumerate() {
                self.lo[k] = self.lo[k].min(v);
                self.hi[k] = self.hi[k].max(v);
            }
        }
        self.count += 1;
    }
    fn json(&mut self, scene: &Scene<'_>, options: &Options) -> Value {
        let mut v = if self.count == 0 {
            json!({"pixels":0})
        } else {
            json!({"pixels":self.count,"first":self.first,"bounds":[self.lo,self.hi]})
        };
        if options.before.is_some() {
            v["delta"] = self.delta.report();
        }
        if options.cutouts {
            v["opticalPixels"] = self.visible().into();
        } else if options.glass {
            v["throughGlass"] = self.behind.into();
        }
        if let Some(c) = &self.contour {
            v["contrast"] = c.report();
        }
        if options.occlusion {
            v["isolatedPixels"] = (self.count + self.blocked + self.unobserved).into();
            v["blocked"] = self.blocked.into();
            v["blockedByUnknown"] = self.unobserved.into();
            v["isolatedUnknown"] = self.uncertain.into();
            if let Some(fronts) = &mut self.fronts {
                v["blockers"] = fronts.report(scene, options.blockers);
            } else if let Some((xy, cell)) = self.obstacle {
                v["firstBlocker"] = scene.probe(Some(xy), Some(cell));
            }
        }
        v
    }
}
#[derive(Default)]
pub(super) struct Stats {
    pub(super) delta: delta::Change,
    pub(super) surface: usize,
    pub(super) counts: Vec<u32>,
    pub(super) unknown: usize,
    exit: usize,
    outside: usize,
    pub(super) capped: usize,
    pub(super) behind_unknown: usize,
    pub(super) areas: Vec<Area>,
    rays: uncover::Rays,
}
impl Stats {
    pub(super) fn new(regions: usize, rank: bool) -> Self {
        Self {
            areas: (0..regions)
                .map(|_| Area {
                    fronts: rank.then(target::Blockers::default),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    pub(super) fn vacant(total: usize, exit: usize) -> Self {
        Self {
            exit,
            outside: total - exit,
            ..Default::default()
        }
    }

    pub(super) fn chains(&mut self, frames: &mut Vec<uncover::Rays>) {
        if let Some(a) = self.areas.first() {
            frames.push(
                std::mem::take(&mut self.rays)
                    .finish(a.count + a.blocked, a.unobserved + a.uncertain),
            );
        }
    }

    pub(super) fn report(
        mut self,
        scene: &Scene<'_>,
        options: &Options,
        frames: &mut Vec<uncover::Rays>,
    ) -> Value {
        if options.uncover.is_some() && options.walk.is_none() {
            self.chains(frames);
        }
        let mut v = json!({"surface":self.surface,"unknown":self.unknown,"noHitInVolume":self.exit+self.outside,
                          "outside":self.outside,"exited":self.exit});
        if options.before.is_some() {
            v["delta"] = self.delta.report();
        }
        if options.materials != 0 {
            crate::region::materials::add(
                &mut v,
                scene.db,
                &self.counts,
                0,
                options.materials,
                false,
            );
        }
        if options.glass || options.cutouts {
            v[if options.cutouts {
                "unknownBehind"
            } else {
                "unknownBehindGlass"
            }] = self.behind_unknown.into();
            v["layerLimitPixels"] = self.capped.into();
        }
        if !self.areas.is_empty() {
            v["areas"] = self
                .areas
                .iter_mut()
                .map(|a| a.json(scene, options))
                .collect::<Vec<_>>()
                .into();
        }
        v
    }
    #[inline]
    pub(super) fn record(&mut self, end: End) {
        match end {
            End::Outside => self.outside += 1,
            End::Exit(_) => self.exit += 1,
            End::Block(hit) if hit.id == MISSING => self.unknown += 1,
            End::Block(_) => self.surface += 1,
        }
    }
    #[inline]
    pub(super) fn count(
        &mut self,
        end: End,
        lens: &Lens<'_>,
        beam: &Ray,
        xy: [usize; 2],
        occlusion: bool,
        uncover: Option<&uncover::Query>,
    ) -> (u16, Class) {
        self.record(end);
        let End::Block(hit) = end else {
            return (contrast::NO_HIT, Class::Context);
        };
        let unknown = hit.id == MISSING;
        if !self.counts.is_empty() && !unknown {
            self.counts[usize::from(hit.id)] += 1;
        }
        let mut mask = if unknown { contrast::UNKNOWN } else { 0 };
        if self.areas.is_empty() {
            return (mask, Class::Context);
        }
        let mut label = Class::Context;
        let mut next = None;
        for (i, (target, area)) in lens.regions.iter().zip(&mut self.areas).enumerate() {
            if target.contains(&hit) {
                if unknown {
                    area.uncertain += 1;
                    label = Class::Uncertain;
                } else {
                    area.record(xy);
                    label = Class::Gain;
                    mask |= 1 << i;
                }
            } else if occlusion
                && let End::Block(behind) = ray::within(
                    lens.scene.grid,
                    lens.scene.db,
                    lens.index.as_ref(),
                    beam,
                    target.bounds,
                    |id| target.accepts(id),
                )
            {
                if behind.id == MISSING {
                    area.uncertain += 1;
                    label = Class::Uncertain;
                } else if unknown {
                    area.unobserved += 1;
                    label = Class::Uncertain;
                } else {
                    area.blocked += 1;
                    label = Class::Loss;
                    if i == 0
                        && let Some(q) = uncover
                    {
                        self.rays.record(lens, q, beam, behind);
                    }
                    if let Some(fronts) = &mut area.fronts {
                        // A single counterfactual ray serves every region,
                        // even when different targets share the same blocker.
                        let second = next.get_or_insert_with(|| {
                            ray::trace_with(
                                lens.scene.grid,
                                lens.scene.db,
                                lens.index.as_ref(),
                                beam,
                                |_, s| s.cell == hit.cell,
                            )
                        });
                        fronts.add(lens.scene.grid, hit.cell, *second, target);
                    } else if area.obstacle.is_none() {
                        area.obstacle = Some((xy, hit.cell));
                    }
                }
            }
        }
        (mask, label)
    }
}

//! Assemble one read-only scene per participant during a scenario. Check
//! the union and reserve capacity before joining. Merge each complete tile
//! before advancing past its barrier, without publishing intermediate refs.
use super::{
    Grid, Info, MAX_INPUT, Marks, Pos, Region, UNKNOWN, VOLUME, freeze, merge, store, validate,
};
use crate::{
    jobs,
    server::{Fault, Outcome},
    state::Player,
};
use serde::Deserialize;
use serde_json::json;
use std::{sync::Arc, time::Instant};
use tokio::sync::SemaphorePermit;

#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Tile {
    origin: Pos,
    size: [usize; 3],
}

impl Tile {
    fn include(&mut self, other: Self) -> Outcome<()> {
        for k in 0..3 {
            let end =
                (self.origin[k] + self.size[k] as i32).max(other.origin[k] + other.size[k] as i32);
            self.origin[k] = self.origin[k].min(other.origin[k]);
            self.size[k] = (end - self.origin[k]) as usize;
        }
        validate(self.origin, self.size)
    }
}

pub struct Scan {
    grid: Grid,
    labels: Vec<u8>,
    steps: Vec<usize>,
    known: usize,
    generation: Option<u64>,
    oldest: Instant,
    newest: Instant,
    // Move the reservation into any worker even if its call is cancelled.
    _permit: Arc<SemaphorePermit<'static>>,
}
impl Scan {
    pub fn plan(
        players: usize,
        tiles: impl Iterator<Item = (usize, Tile)>,
    ) -> Outcome<Vec<Option<Self>>> {
        let mut bounds = vec![None::<Tile>; players];
        let mut left = MAX_INPUT;
        for (i, tile) in tiles {
            validate(tile.origin, tile.size)?;
            left = left
                .checked_sub(tile.size.iter().product())
                .ok_or("SCENE_WORK_LIMIT")?;
            bounds[i].get_or_insert(tile).include(tile)?;
        }
        let total: usize = bounds
            .iter()
            .flatten()
            .map(|b| b.size.iter().product::<usize>())
            .sum();
        if total > VOLUME {
            return Err("SCENE_WORK_LIMIT".into());
        }
        if total == 0 {
            return Ok(Vec::new());
        }
        let permit = Arc::new(jobs::media()?);
        Ok(bounds
            .into_iter()
            .map(|b| {
                b.map(|Tile { origin, size }| {
                    let n = size.iter().product();
                    Self {
                        grid: Grid {
                            origin,
                            size,
                            ids: vec![UNKNOWN; n],
                        },
                        labels: vec![0; n],
                        steps: Vec::new(),
                        known: 0,
                        generation: None,
                        oldest: Instant::now(),
                        newest: Instant::now(),
                        _permit: permit.clone(),
                    }
                })
            })
            .collect())
    }

    pub async fn record(
        mut self,
        p: &Player,
        g: u64,
        step: usize,
        tile: Tile,
        wait: u64,
    ) -> Outcome<Self> {
        if self.generation.is_some_and(|first| first != g) {
            return Err("STALE_MARKER".into());
        }
        let Tile { origin, size } = tile;
        if Region::wait_at(p, wait, g, origin, size).await?.1 {
            return Err("CAPTURE_INCOMPLETE".into());
        }
        let grid = {
            let s = p.state();
            s.check(g)?;
            s.world.capture(origin, size)
        };
        self.newest = Instant::now();
        if self.steps.is_empty() {
            self.oldest = self.newest;
            self.generation = Some(g);
        }
        let db = p.db.clone();
        let scan = jobs::compute("SCENE_FAILED", move || -> Outcome<Self> {
            if let Some(i) = grid.ids.iter().position(|&id| id == UNKNOWN) {
                return Err(Fault(
                    json!({"ok":false,"error":"CAPTURE_INCOMPLETE","at":grid.pos(i)}),
                ));
            }
            self.known += merge(
                &mut self.grid,
                &mut self.labels,
                &grid,
                origin,
                self.steps.len(),
                false,
                &db,
            )
            .map_err(|mut fault| {
                if let Some(first) = fault.0["layers"][0]
                    .as_u64()
                    .and_then(|i| self.steps.get(i as usize))
                {
                    fault.0["firstStep"] = (*first).into();
                }
                fault
            })?;
            self.steps.push(step);
            Ok(self)
        })
        .await??;
        p.state().check(g)?;
        Ok(scan)
    }

    pub fn finish(self, p: &Player) -> Outcome {
        let generation = self.generation.ok_or("CAPTURE_INCOMPLETE")?;
        p.state().check(generation)?;
        let info = Info {
            source: "client",
            layers: self.steps.len(),
            labels: self.labels,
            marks: Marks::new(),
            unknown: self.grid.ids.len() - self.known,
            newest: self.newest,
            assumed: 0,
        };
        let scene = freeze(Arc::new(self.grid), generation, self.oldest, info);
        let mut out = store(p, scene)?.meta();
        out["steps"] = json!(self.steps);
        out["atomic"] = false.into();
        Ok(out)
    }
}

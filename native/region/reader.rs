//! One observation path for a standalone comparison and for a second
//! player's readback immediately after a Studio commit. Keep a strong
//! reference to the reviewed model across LRU eviction. No reader grants
//! write access, and a failed readback cannot erase a successful receipt.
use super::{Capture, differences, same_backend};
use crate::world::{Blocks, UNKNOWN};
use crate::{
    server::{Fault, Outcome},
    state::Player,
};
use serde_json::Value;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

pub(super) struct Sample {
    pub capture: Capture,
    pub timed_out: bool,
    pub tick: (u64, Option<i64>),
}

pub(super) async fn observe(
    observer: &Player,
    g: u64,
    old: &Capture,
    target: Option<&crate::model::Plan>,
    wait_ms: Option<u64>,
) -> Outcome<Sample> {
    let mut timed_out = false;
    let grid = &old.grid;
    // Only a successful sample enters the ring. On a timeout freeze
    // exactly one final sample for paging and diagnostics.
    let mut matched = None;
    if let Some(ms) = wait_ms {
        let duration = Duration::from_millis(crate::expect::timeout(Some(ms))?);
        let mut last = None;
        let mut version = None;
        let response = observer
            .until(duration, |s| {
                s.check(g)?;
                if last == Some(s.tick) || version == Some(s.world.version()) {
                    return Ok(None);
                }
                last = Some(s.tick);
                version = Some(s.world.version());
                let sample = if let Some(t) = target {
                    if t.targets.is_empty() {
                        return Ok(None);
                    }
                    // For a small footprint a few point queries cost less
                    // than decoding all the untouched surroundings.
                    if t.targets.len() < grid.ids.len() / 32 {
                        let world = s.world.nearby();
                        if !t.targets.iter().all(|&idx| {
                            let i = usize::from(idx);
                            world.get(grid.pos(i)) == Some(grid.ids[i])
                        }) {
                            return Ok(None);
                        }
                        Arc::new(s.world.capture(grid.origin, grid.size))
                    } else {
                        let fresh = s.world.capture(grid.origin, grid.size);
                        if !t.targets.iter().all(|&idx| {
                            let i = usize::from(idx);
                            grid.ids[i] != UNKNOWN && grid.ids[i] == fresh.ids[i]
                        }) {
                            return Ok(None);
                        }
                        Arc::new(fresh)
                    }
                } else {
                    if !s.world.covers(grid.origin, grid.size) || !s.world.agrees(grid) {
                        return Ok(None);
                    }
                    // Every cell was independently checked while holding
                    // the reader lock. Reuse identical immutable storage.
                    grid.clone()
                };
                Ok(Some((sample, Instant::now(), s.tick, s.stats.server_tick)))
            })
            .await;
        match response {
            Ok(fresh) => matched = Some(fresh),
            Err("TIMEOUT") => timed_out = true,
            Err(code) => return Err(Fault::from(code).connection(observer)),
        }
    }
    let mut s = observer.state();
    if let Err(code) = s.check(g) {
        drop(s);
        return Err(Fault::from(code).connection(observer));
    }
    let (fresh, when, client_tick, server_tick) = matched.unwrap_or_else(|| {
        (
            Arc::new(s.world.capture(grid.origin, grid.size)),
            Instant::now(),
            s.tick,
            s.stats.server_tick,
        )
    });
    let capture = if old.scene.is_some() {
        drop(s);
        crate::scene::store(observer, crate::scene::observed(fresh, g, when))?
    } else {
        Capture::store_at(&mut s, fresh, None, when)
    };
    Ok(Sample {
        capture,
        timed_out,
        tick: (client_tick, server_tick),
    })
}

pub(crate) struct Readback<'a> {
    reader: &'a Player,
    generation: u64,
    confirmed: bool,
    expected: Capture,
    wait_ms: u64,
}

impl<'a> Readback<'a> {
    pub fn bind(
        owner: &Player,
        readers: &'a [Arc<Player>],
        name: &str,
        expected: &Capture,
        wait_ms: Option<u64>,
    ) -> Outcome<Self> {
        let wait_ms = crate::expect::timeout(wait_ms)?;
        let reader = readers
            .iter()
            .find(|r| r.name == name)
            .ok_or("PLAYER_NOT_CONFIGURED")?;
        if std::ptr::eq(owner, reader.as_ref()) {
            return Err("INDEPENDENT_READER_REQUIRED".into());
        }
        let world = owner.state().dimension.clone();
        let generation = {
            let s = reader.state();
            if let Err(code) = s.check(s.generation) {
                drop(s);
                return Err(Fault::from(code).connection(reader));
            }
            if s.dimension != world {
                return Err("REGION_MISMATCH".into());
            }
            s.generation
        };
        let confirmed = same_backend(owner, reader)?;
        Ok(Self {
            reader,
            generation,
            confirmed,
            expected: expected.clone(),
            wait_ms,
        })
    }

    async fn read(&self, owner: &Player) -> Outcome {
        let Sample {
            capture,
            timed_out,
            tick: (client, server),
        } = observe(
            self.reader,
            self.generation,
            &self.expected,
            None,
            Some(self.wait_ms),
        )
        .await?;
        let mut proof = differences(&self.reader.db, &self.expected, &capture, None, 0, 2);
        // The enclosing receipt already names the reference and the writer.
        let fields = proof.as_object_mut().unwrap();
        for key in ["ref", "sources", "gained", "lost"] {
            fields.remove(key);
        }
        if fields.get("changed").is_some_and(|v| v == 0) {
            fields.remove("changes");
        }
        proof["backendConfirmed"] = (same_backend(owner, self.reader)? && self.confirmed).into();
        if owner.state().generation != self.expected.generation {
            return Err("STALE_MARKER".into());
        }
        let state = self.reader.state();
        state.check(self.generation)?;
        proof["marker"] = state.marker();
        proof["clientTick"] = client.into();
        proof["serverTick"] = server.into();
        if timed_out {
            proof["timedOut"] = true.into();
        }
        Ok(proof)
    }

    pub async fn verify(self, owner: &Player, stop: &tokio_util::sync::CancellationToken) -> Value {
        let result = tokio::select! {
            biased;
            _=stop.cancelled()=>Err(Fault::from("CANCELLED")),
            result=self.read(owner)=>result,
        };
        let mut proof = result.unwrap_or_else(|e| {
            let mut fault = e.0;
            fault["equal"] = Value::Null;
            fault
        });
        proof["source"] = "client".into();
        proof["reader"] = self.reader.name.as_str().into();
        proof["scope"] = "model".into();
        proof["independentReader"] = true.into();
        proof
    }
}

//! Compare only the cells touched by a reviewed revision. Each reader
//! supplies an independent sample. No sample creates a plan, writes to the
//! LRU or grants ownership, even if every changed cell is already correct.
use crate::{
    registry::Registry,
    server::{Fault, Outcome},
    state::Player,
    world::{Blocks, Grid, Pos, State, UNKNOWN},
};
use serde_json::{Value, json};
use std::sync::Arc;

pub(crate) struct Witness {
    player: Arc<Player>,
    generation: u64,
    backend: Option<(String, String)>,
}

pub(crate) fn watch(owner: &Player, readers: Vec<&Arc<Player>>) -> Outcome<Vec<Witness>> {
    let (dimension, mut identity) = {
        let s = owner.state();
        (s.dimension.clone(), s.backend.clone())
    };
    let mut list = Vec::with_capacity(readers.len());
    for reader in readers {
        let s = reader.state();
        let generation = s.generation;
        if let Err(e) = s.check(generation) {
            drop(s);
            return Err(Fault::from(e).connection(reader));
        }
        if dimension != s.dimension || matches!((&identity,&s.backend),(Some(a),Some(b)) if a!=b) {
            return Err("REGION_MISMATCH".into());
        }
        if identity.is_none() {
            identity = s.backend.clone();
        }
        list.push(Witness {
            player: reader.clone(),
            generation,
            backend: s.backend.clone(),
        });
    }
    Ok(list)
}

#[derive(Default, Clone, Copy, serde::Serialize)]
struct Count {
    already: usize,
    pending: usize,
    conflict: usize,
    disputed: usize,
    unknown: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Status {
    Already,
    Pending,
    Conflict,
    Disputed,
    Unknown,
}

fn classify(a: State, b: State, values: impl Iterator<Item = State>) -> Status {
    let mut known = values.filter(|&s| s != UNKNOWN);
    let Some(first) = known.next() else {
        return Status::Unknown;
    };
    if known.any(|v| v != first) {
        return Status::Disputed;
    }
    if first == b {
        Status::Already
    } else if first == a {
        Status::Pending
    } else {
        Status::Conflict
    }
}
impl Count {
    fn add(&mut self, phase: Status) {
        match phase {
            Status::Already => self.already += 1,
            Status::Pending => self.pending += 1,
            Status::Conflict => self.conflict += 1,
            Status::Disputed => self.disputed += 1,
            Status::Unknown => self.unknown += 1,
        }
    }
}

pub(super) fn check(
    witnesses: &[Witness],
    db: &Registry,
    a: &Grid,
    b: &Grid,
    items: &[(usize, Pos)],
    regions: &mut [Value],
) -> Outcome {
    let mut rows = Vec::new();
    let mut samples = Vec::new();
    for witness in witnesses {
        let player = &witness.player;
        let mut states = Vec::with_capacity(items.len());
        // Hold one state lock at a time. Never serialize, compare or await
        // another player's data under that lock.
        let (marker, tick, server_tick) = {
            let s = player.state();
            s.check(witness.generation)?;
            let world = s.world.nearby();
            states.extend(
                items
                    .iter()
                    .map(|&(_, at)| world.get(at).unwrap_or(UNKNOWN)),
            );
            (s.marker(), s.tick, s.stats.server_tick)
        };
        let unknown = states.iter().filter(|&&id| id == UNKNOWN).count();
        rows.push(json!({"player":player.name,"marker":marker,"clientTick":tick,"serverTick":server_tick,"known":states.len()-unknown}));
        samples.push(states);
    }
    let mut parts = vec![Count::default(); regions.len()];
    let mut count = Count::default();
    // Bucket k counts changed cells independently loaded by k readers.
    // The first missing position gives the agent a place to investigate.
    let mut seen_by = vec![0usize; witnesses.len() + 1];
    let mut missing = None;
    let mut failures = Vec::new();
    for (j, &(part, pos)) in items.iter().enumerate() {
        let i = a.index(pos).unwrap();
        let values = samples.iter().map(|r| r[j]);
        let phase = classify(a.ids[i], b.ids[i], values.clone());
        count.add(phase);
        if !parts.is_empty() {
            parts[part].add(phase);
        }
        let known = values.clone().filter(|&id| id != UNKNOWN).count();
        seen_by[known] += 1;
        if known == 0 {
            missing.get_or_insert(pos);
        }
        if matches!(phase, Status::Disputed | Status::Conflict) && failures.len() < 4 {
            failures.push(json!([
                pos,
                db.label(a.ids[i]),
                values.map(|s| db.label(s)).collect::<Vec<_>>(),
                db.label(b.ids[i])
            ]));
        }
    }
    for (region, stats) in regions.iter_mut().zip(parts) {
        region["progress"] = json!(stats);
    }
    for witness in witnesses {
        let s = witness.player.state();
        s.check(witness.generation)?;
        if s.backend != witness.backend {
            return Err("STALE_MARKER".into());
        }
    }
    let mut out = json!(count);
    out["readers"] = Value::Array(rows);
    out["source"] = "client".into();
    out["scope"] = "delta".into();
    out["atomic"] = false.into();
    out["backendConfirmed"] = witnesses.iter().all(|w| w.backend.is_some()).into();
    let partial: usize = seen_by[..witnesses.len()].iter().skip(1).sum();
    out["partial"] = partial.into();
    out["seenBy"] = json!(seen_by);
    if let Some(at) = missing {
        out["firstUnknown"] = json!(at);
    }
    out["allAtGoal"] = if count.conflict + count.disputed + count.pending > 0 {
        false.into()
    } else if items.is_empty() || count.unknown + partial > 0 {
        Value::Null
    } else {
        true.into()
    };
    if !failures.is_empty() {
        out["columns"] = json!(["at", "from", "readers", "to"]);
        out["samples"] = Value::Array(failures);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn disagreements_and_missing_reads_never_become_a_majority_vote() {
        let check = |v: &[State]| classify(1, 2, v.iter().copied());
        assert_eq!(check(&[2, 1, 2]), Status::Disputed);
        assert_eq!(check(&[UNKNOWN, 1, 1]), Status::Pending);
        assert_eq!(check(&[UNKNOWN, 2]), Status::Already);
        assert_eq!(check(&[3, 3, UNKNOWN]), Status::Conflict);
        assert_eq!(check(&[3, 2, 2]), Status::Disputed);
        assert_eq!(check(&[UNKNOWN; 2]), Status::Unknown);
        assert_eq!(check(&[2; 8]), Status::Already);
    }
}

//! Signed, opt-in placement in a prepared local Paper lab. Neither a plan
//! nor a client receipt grants the right to replace an existing cell.
use crate::{
    region::Region,
    server::{Fault, Outcome, parse},
    state::{Player, lock},
    wire::{invalid, text},
    world::{Blocks, Pos},
};
use hmac::{Hmac, KeyInit, Mac};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use std::{
    collections::VecDeque,
    path::Path,
    sync::atomic::{AtomicI32, Ordering},
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;

mod layout;
pub(crate) use layout::{limits, packets};

pub const CHANNEL: &str = "tickbridge:studio";
pub const EDIT: &str = "tickbridge:edit";
pub struct Studio {
    signer: Hmac<Sha256>,
    sequence: AtomicI32,
    revisions: bool,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[repr(u8)]
enum Mode {
    Apply,
    Undo,
    Revise,
    Audit,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Request {
    op: Mode,
    r#ref: String,
    #[serde(default)]
    batch: bool,
    #[serde(default)]
    check_only: bool,
    #[serde(default)]
    strict: bool,
    marker: Option<Value>,
    delta_sha256: Option<String>,
    patch: Option<crate::model::delta::Reviewed>,
    reader: Option<String>,
    wait_ms: Option<u64>,
}

impl Request {
    async fn model(
        &mut self,
        p: &Player,
        stop: &CancellationToken,
    ) -> Outcome<crate::region::Capture> {
        if let Some(patch) = self.patch.take() {
            let digest = self.delta_sha256.as_deref().ok_or("DELTA_REQUIRED")?;
            let from = std::mem::take(&mut self.r#ref);
            let capture = tokio::select! {
                biased;
                _=stop.cancelled()=>return Err(Fault(json!({"ok":false,"error":"CANCELLED","changed":0}))),
                result=patch.capture(p,from,self.wait_ms,digest)=>result?
            };
            // Receipts and undo belong to this fresh model, never to the
            // reusable source ref. A direct write always checks supports.
            self.r#ref = capture.id.clone();
            self.strict = !self.check_only;
            return Ok(capture);
        }
        if self.r#ref.starts_with("scene-") {
            return Err("MODEL_REQUIRED".into());
        }
        let c = Region {
            r#ref: Some(self.r#ref.clone()),
            ..Default::default()
        }
        .capture(p)?;
        if let Some(expected) = self.delta_sha256.as_deref() {
            c.plan
                .as_ref()
                .ok_or("MODEL_REQUIRED")?
                .check(&p.db, &c.grid, expected)?;
        }
        Ok(c)
    }
}

#[derive(Clone, Copy)]
struct Cell {
    at: Pos,
    before: u16,
    after: u16,
}
struct Part {
    id: String,
    cells: Vec<Cell>,
    payload: Vec<u8>,
}
struct Receipt {
    id: String,
    group: String,
    group_size: usize,
    time: Instant,
    epoch: u64,
    dimension: String,
    cells: Vec<Cell>,
}
// Every signed part checks disjoint cells against the same ownership
// budget. Add up the demand before sending the first write. The plugin
// still checks each commit, including after any intervening changes.
#[derive(Default)]
struct Claims {
    new: u64,
    free: Option<u64>,
}

impl Claims {
    fn include(&mut self, packet: &Value) -> Outcome<()> {
        let needed = packet["newClaims"]
            .as_u64()
            .filter(|v| *v <= 4096)
            .ok_or("INVALID_STUDIO_REPLY")?;
        let free = packet["freeClaims"]
            .as_u64()
            .ok_or("INVALID_STUDIO_REPLY")?;
        let free = self.free.map_or(free, |old| old.min(free));
        self.new += needed;
        self.free = Some(free);
        if self.new > free {
            return Err(Fault(
                json!({"ok":false,"error":"REVISION_BUDGET","phase":"check",
                "source":"studio","changed":0,"newClaims":self.new,"freeClaims":free}),
            ));
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct History(VecDeque<Receipt>);

impl History {
    pub fn summary(&self, offset: usize, limit: usize) -> Value {
        let mut active = self
            .0
            .iter()
            .rev()
            .filter(|r| r.time.elapsed() < Duration::from_secs(7200))
            .skip(offset);
        let mut rows = Vec::new();
        for r in active.by_ref().take(limit) {
            rows.push(
                json!({"ref":r.id,"group":r.group,"groupSize":r.group_size,"changes":r.cells.len(),
                "at":r.cells[0].at,"ageSec":r.time.elapsed().as_secs(),"epoch":r.epoch}),
            );
        }
        let mut result = json!({"receipts":rows,"requiresRecheck":true});
        if active.next().is_some() {
            result["next"] = (offset + limit).into();
        }
        result
    }

    fn remove(&mut self, id: &str) {
        self.0.retain(|r| r.id != id);
    }
    fn save(&mut self, receipt: Receipt, revisions: bool) {
        if !revisions {
            self.0.clear();
        }
        self.remove(&receipt.id);
        let mut n = self.0.iter().map(|r| r.cells.len()).sum::<usize>() + receipt.cells.len();
        while self.0.len() >= 64 || n > 131072 {
            if let Some(old) = self.0.pop_front() {
                n -= old.cells.len();
            } else {
                break;
            }
        }
        self.0.push_back(receipt);
    }

    fn reverse(&self, request: &Request, epoch: u64, dimension: &str) -> Outcome<Vec<Part>> {
        let mut parts = Vec::new();
        let mut expected = 1;
        for r in self
            .0
            .iter()
            .rev()
            .filter(|r| r.id == request.r#ref || r.group == request.r#ref)
        {
            if r.group == request.r#ref {
                expected = r.group_size;
            }
            if r.time.elapsed() >= Duration::from_secs(7200) {
                return Err("UNDO_EXPIRED".into());
            }
            if r.dimension != dimension {
                return Err("WRONG_WORLD".into());
            }
            if r.epoch != epoch && request.marker.is_none() {
                return Err("FRESH_MARKER_REQUIRED".into());
            }
            parts.push(Part {
                id: r.id.clone(),
                payload: vec![],
                cells: r
                    .cells
                    .iter()
                    .map(|c| Cell {
                        at: c.at,
                        before: c.after,
                        after: c.before,
                    })
                    .collect(),
            });
        }
        if parts.is_empty() {
            return Err("NO_UNDO".into());
        }
        if parts.len() != expected {
            return Err(Fault(
                json!({"ok":false,"error":"INCOMPLETE_GROUP","expected":expected,
                "remaining":parts.iter().map(|p|&p.id).collect::<Vec<_>>()}),
            ));
        }
        Ok(parts)
    }
}

impl Part {
    fn check(&self, p: &Player, g: u64) -> Outcome<()> {
        let s = p.state();
        s.check(g)?;
        let world = s.world.nearby();
        for c in &self.cells {
            let actual = world.get(c.at);
            if actual != Some(c.before) {
                return Err(Fault(json!({"ok":false,"source":"client",
                    "error":if actual.is_some(){"STALE_EDIT"}else{"UNLOADED"},
                    "at":c.at,"expected":p.db.label(c.before),"actual":actual.and_then(|id|p.db.label(id))})));
            }
        }
        Ok(())
    }
}

struct Pending<'a>(&'a Player);
impl Drop for Pending<'_> {
    fn drop(&mut self) {
        self.0.state().studio = None;
    }
}
impl Studio {
    pub fn load(path: &Path, revisions: bool) -> std::io::Result<Self> {
        let config = std::fs::read_to_string(path)?;
        if revisions
            && (!config.lines().any(|s| s == "owned-revisions: true")
                || !config.lines().any(|s| s == "static-plot: true"))
        {
            return Err(invalid("invalid revision grant"));
        }
        let key = config
            .lines()
            .next()
            .and_then(|s| s.strip_prefix("key: \""))
            .and_then(|s| s.strip_suffix('"'))
            .filter(|s| s.is_ascii() && s.len() == 64)
            .ok_or_else(|| invalid("invalid Studio configuration"))?;
        let mut bytes = [0; 32];
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = u8::from_str_radix(&key[i * 2..i * 2 + 2], 16)
                .map_err(|_| invalid("invalid Studio key"))?;
        }
        let signer =
            Hmac::<Sha256>::new_from_slice(&bytes).map_err(|_| invalid("invalid Studio key"))?;
        Ok(Self {
            signer,
            revisions,
            sequence: AtomicI32::new(0),
        })
    }

    async fn exchange(&self, p: &Player, g: u64, part: &Part, flags: u8) -> Outcome {
        let nonce = uuid::Uuid::new_v4().to_string();
        let mut message = Vec::with_capacity(113 + part.payload.len());
        let seq = self.sequence.fetch_add(1, Ordering::Relaxed) + 1;
        message.extend(seq.to_be_bytes());
        message.extend_from_slice(p.state().uuid.as_bytes());
        message.extend_from_slice(nonce.as_bytes());
        message.extend_from_slice(part.id.as_bytes());
        message.push(flags);
        if message.len() != 113 {
            return Err("INVALID_ID".into());
        }
        message.extend_from_slice(&part.payload);
        if message.len() + 32 > 32766 {
            return Err("STUDIO_LIMIT".into());
        }
        let mut mac = self.signer.clone();
        mac.update(&message);
        let mut packet = p.db.play("custom_payload")?;
        text(&mut packet, if self.revisions { EDIT } else { CHANNEL });
        packet.extend_from_slice(&mac.finalize().into_bytes());
        packet.extend_from_slice(&message);
        p.state().studio = Some((nonce, None));
        let _pending = Pending(p);
        p.send(g, packet).await?;
        let check = flags & 4 != 0;
        let mut value = p
            .until(Duration::from_secs(5), |s| {
                s.check(g)?;
                Ok(s.studio.as_ref().and_then(|(_, v)| v.clone()))
            })
            .await
            .map_err(|code| {
                if check || flags == Mode::Audit as u8 {
                    return Fault(json!({"ok":false,"error":code,"changed":0}));
                }
                Fault(json!({"ok":false,
                "error":if code=="TIMEOUT"{"TIMEOUT_UNKNOWN_OUTCOME"}else{code},
                "effect":{"status":"unconfirmed"}}))
            })?;
        if value["error"].is_string() {
            let mut out =
                json!({"ok":false,"error":value["error"],"source":"studio","tick":value["tick"]});
            if value["x"].is_i64() {
                out["at"] = json!([value["x"], value["y"], value["z"]]);
            }
            for k in [
                "rollback",
                "unsupported",
                "unknown",
                "newlyUnsupported",
                "newClaims",
                "freeClaims",
                "samples",
            ] {
                if let Some(v) = value.get_mut(k) {
                    out[k] = v.take();
                }
            }
            return Err(Fault(out));
        }
        let count = part.cells.iter().filter(|c| c.before != c.after).count();
        if value["verified"] != part.cells.len()
            || !value["tick"].is_i64()
            || !value["serverMicros"].is_u64()
            || !value["undoable"].is_boolean()
            || value["changed"] != if check { 0 } else { count }
            || (check && value["wouldChange"] != count)
        {
            return Err("INVALID_STUDIO_REPLY".into());
        }
        Ok(value)
    }

    async fn preflight(
        &self,
        p: &Player,
        g: u64,
        part: &Part,
        mode: Mode,
        claims: &mut Claims,
    ) -> Outcome {
        let response = self.exchange(p, g, part, mode as u8 | 4).await?;
        if mode != Mode::Undo {
            claims.include(&response)?;
        }
        Ok(response)
    }

    pub async fn construct(
        &self,
        p: &Player,
        readers: &[std::sync::Arc<Player>],
        args: Value,
        stop: &CancellationToken,
    ) -> Outcome {
        let mut request: Request = parse(args)?;
        if stop.is_cancelled() {
            return Err(Fault(json!({"ok":false,"error":"CANCELLED","changed":0})));
        }
        if !self.revisions
            && (request.batch
                || request.strict
                || request.check_only
                || request.patch.is_some()
                || matches!(request.op, Mode::Revise | Mode::Audit))
        {
            return Err("REVISIONS_DISABLED".into());
        }
        let audit = request.op == Mode::Audit;
        let undo = request.op == Mode::Undo;
        if request.wait_ms.is_some() && request.reader.is_none() && request.patch.is_none() {
            return Err("READER_REQUIRED".into());
        }
        if request.reader.is_some() && (undo || audit || request.check_only) {
            return Err("WRITE_REQUIRED".into());
        }
        if (request.check_only && request.strict)
            || (audit && (request.strict || request.check_only))
            || ((audit || undo) && (request.delta_sha256.is_some() || request.patch.is_some()))
        {
            return Err("INVALID_ARGUMENTS".into());
        }
        let (g, dimension, marker) = {
            let s = p.state();
            s.check(s.generation)?;
            let marker = s.marker();
            if request.marker.as_ref().is_some_and(|m| *m != marker) {
                return Err("STALE_MARKER".into());
            }
            (s.generation, s.dimension.clone(), marker)
        };
        let mut readback = None;
        let mut parts = if undo {
            lock(&p.history).reverse(&request, g, &dimension)?
        } else {
            let c = request.model(p, stop).await?;
            if g != c.generation {
                return Err("STALE_MARKER".into());
            }
            let plan = c.plan.as_ref().ok_or("MODEL_REQUIRED")?;
            if !request.batch && (c.grid.size.iter().any(|&v| v > 64) || plan.targets.len() > 4096)
            {
                return Err("STUDIO_LIMIT".into());
            }
            let db = p.db.clone();
            let mode = request.op;
            if let Some(name) = request.reader.as_deref() {
                readback = Some(crate::region::Readback::bind(
                    p,
                    readers,
                    name,
                    &c,
                    request.wait_ms,
                )?);
            }
            let plan = plan.clone();
            crate::jobs::compute("STUDIO_FAILED", move || {
                let base = plan.baseline.as_deref();
                let parts = layout::split(&db, &c.grid, base, &plan.targets, mode)?;
                if request.strict && request.batch && parts.len() > 1 {
                    crate::support::preflight(&db, base.ok_or("SURVEY_REQUIRED")?, &c.grid)?;
                }
                Ok::<_, Fault>(parts)
            })
            .await??
        };
        let multi = parts.len() > 1;
        if multi && !request.batch {
            return Err("STUDIO_LIMIT".into());
        }
        // A still-valid plan can be applied again once an intervening
        // removal restores its exact preimage. Never merge its new receipts
        // with earlier ones, even for a single packet.
        let reuse = self.revisions
            && !undo
            && !audit
            && !p
                .state()
                .snapshots
                .iter()
                .any(|s| s.id == request.r#ref && !s.edited);
        let group = if reuse {
            uuid::Uuid::new_v4().to_string()
        } else {
            request.r#ref.clone()
        };
        for part in &mut parts {
            if !undo {
                part.id = if multi {
                    uuid::Uuid::new_v4().to_string()
                } else {
                    group.clone()
                };
            }
            part.check(p, g)?;
        }
        let mut claims = Claims::default();
        // All preflights before any write. Every packet is independently
        // checked again in the server tick that commits it. No distributed
        // transaction is implied by a successful batch preflight.
        if multi && !request.check_only && !audit {
            for (i, part) in parts.iter().enumerate() {
                if stop.is_cancelled() {
                    return Err(Fault(
                        json!({"ok":false,"error":"CANCELLED","changed":0,"phase":"check","part":i}),
                    ));
                }
                self.preflight(p, g, part, request.op, &mut claims)
                    .await
                    .map_err(|mut e| {
                        e.0["part"] = i.into();
                        e.0["phase"] = "check".into();
                        e.0["changed"] = 0.into();
                        e
                    })?;
            }
        }
        let flags = request.op as u8 | if request.strict { 8 } else { 0 };
        let mut out = json!({"op":match request.op {Mode::Apply=>"apply",Mode::Undo=>"undo",Mode::Revise=>"revise",Mode::Audit=>"audit"},
            "ref":request.r#ref,"marker":marker,"source":"studio","changed":0,"verified":0,"serverMicros":0});
        let group_size = parts
            .iter()
            .filter(|part| part.cells.iter().any(|c| c.before != c.after))
            .count();
        let mut completed = Vec::new();
        let mut synced = true;
        let mut receipts = Vec::new();
        let mut samples = Vec::new();
        for (i, mut part) in parts.into_iter().enumerate() {
            let result = async {
                part.check(p, g)?;
                if stop.is_cancelled() {
                    return Err(Fault::from("CANCELLED"));
                }
                if request.check_only {
                    self.preflight(p, g, &part, request.op, &mut claims).await
                } else {
                    self.exchange(p, g, &part, flags).await
                }
            }
            .await
            .map_err(|mut e| {
                if multi {
                    e.0["part"] = i.into();
                    e.0["completed"] = json!(completed);
                    e.0["receipts"] = json!(receipts);
                    e.0["batchRollback"] = false.into();
                    // This is a lower bound if the last delivery is uncertain.
                    e.0["committed"] = out["changed"].clone();
                    e.0["verified"] = out["verified"].clone();
                    e.0["marker"] = marker.clone();
                }
                if e.0["error"] == "CANCELLED" {
                    e.0["changed"] = out["changed"].clone();
                    e.0["phase"] = "betweenParts".into();
                }
                if !request.check_only && !audit {
                    e.0["effect"] = json!({"status":"unconfirmed"});
                }
                e
            })?;
            for key in [
                "verified",
                "changed",
                "wouldChange",
                "serverMicros",
                "unsupported",
                "unknown",
                "neighbours",
                "newlyUnsupported",
            ] {
                if let Some(n) = result[key].as_u64() {
                    out[key] = (out[key].as_u64().unwrap_or(0) + n).into();
                }
            }
            if let Some(list) = result["samples"].as_array() {
                samples.extend(list.iter().take(8 - samples.len()).cloned());
            }
            out["tick"] = result["tick"].clone();
            completed.push(part.id.clone());
            if request.check_only || audit {
                continue;
            }
            // The server evicts from one FIFO across all builders.
            // Retire known receipts even if a different player wrote.
            if let Some(evicted) = result["evicted"].as_array() {
                for player in readers {
                    let mut history = lock(&player.history);
                    for id in evicted.iter().filter_map(Value::as_str) {
                        history.remove(id);
                    }
                }
            }
            if undo {
                lock(&p.history).remove(&part.id);
            } else if result["undoable"] == true && result["changed"] != 0 {
                if self.revisions
                    && !reuse
                    && receipts.is_empty()
                    && let Some(s) = p.state().snapshots.iter_mut().find(|s| s.id == group)
                {
                    s.edited = true;
                }
                part.cells.retain(|c| c.before != c.after);
                lock(&p.history).save(
                    Receipt {
                        id: part.id.clone(),
                        group: group.clone(),
                        group_size,
                        time: Instant::now(),
                        epoch: g,
                        dimension: dimension.clone(),
                        cells: part.cells.clone(),
                    },
                    self.revisions,
                );
                receipts.push(part.id.clone());
            }
            // Receipt survives cancellation during client convergence.
            synced &= p
                .until(Duration::from_secs(2), |s| {
                    s.check(g)?;
                    let world = s.world.nearby();
                    Ok(part
                        .cells
                        .iter()
                        .all(|c| world.get(c.at) == Some(c.after))
                        .then_some(()))
                })
                .await
                .is_ok();
        }
        if stop.is_cancelled() {
            // The final packet already completed. Preserve its actual result.
            out["cancellationTooLate"] = true.into();
        }
        if !samples.is_empty() {
            out["samples"] = json!(samples);
        }
        if multi {
            out["parts"] = completed.len().into();
            out["receipts"] = json!(receipts);
        }
        if request.check_only {
            out["checkOnly"] = true.into();
            if let Some(free) = claims.free {
                out["newClaims"] = claims.new.into();
                out["freeClaims"] = free.into();
            }
        }
        if !request.check_only && !audit {
            if !receipts.is_empty() && group != request.r#ref {
                out["undoRef"] = group.into();
            }
            out["undoable"] = (!receipts.is_empty() && receipts.len() == group_size).into();
            out["effect"] = json!({"status":if out["changed"]==0 {"unchanged"}else{"serverObserved"},"scope":"verifiedCells"});
            out["synced"] = synced.into();
            if let Some(check) = readback {
                out["verification"] = check.verify(p, stop).await;
            }
        }
        Ok(out)
    }
}

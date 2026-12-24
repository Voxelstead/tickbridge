//! Signed, opt-in placement in a prepared local Paper lab. The plugin
//! independently checks the entire edit, including already-matching cells.
use crate::{
    region::{Capture, Region},
    server::{Fault, Outcome, parse},
    state::{Player, State},
    wire::{invalid, text},
    world::{Grid, UNKNOWN},
};
use hmac::{Hmac, KeyInit, Mac};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use std::{
    collections::BTreeMap,
    path::Path,
    sync::atomic::{AtomicI32, Ordering},
    time::Duration,
};

pub const CHANNEL: &str = "tickbridge:studio";
pub struct Studio {
    signer: Hmac<Sha256>,
    sequence: AtomicI32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    op: String,
    r#ref: String,
}

impl Studio {
    pub fn load(path: &Path) -> std::io::Result<Self> {
        let config = std::fs::read_to_string(path)?;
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
            sequence: AtomicI32::new(0),
        })
    }

    fn packet(
        &self,
        p: &Player,
        c: &Capture,
        nonce: &str,
        undo: bool,
    ) -> Outcome<(Vec<u8>, usize)> {
        let plan = c.plan.as_ref().ok_or("MODEL_REQUIRED")?;
        let base = plan.baseline.as_ref().ok_or("SURVEY_REQUIRED")?;
        if !(1..=4096).contains(&plan.targets.len()) || c.grid.size.iter().any(|&v| v > 64) {
            return Err("STUDIO_LIMIT".into());
        }
        // The MCP ledger admits at most 16384 unique changes per process.
        let seq = self.sequence.fetch_add(1, Ordering::Relaxed) + 1;
        let mut message = Vec::with_capacity(113 + plan.targets.len() * 4);
        message.extend(seq.to_be_bytes());
        let mut changes = 0;
        let mut palette = BTreeMap::new();
        let mut rows = Vec::with_capacity(plan.targets.len() * 4);
        {
            let s = p.state();
            s.check(c.generation)?;
            message.extend_from_slice(s.uuid.as_bytes());
            message.extend_from_slice(nonce.as_bytes());
            message.extend_from_slice(c.id.as_bytes());
            message.push(u8::from(undo));
            if message.len() != 113 {
                return Err("INVALID_ID".into());
            }
            for &idx in &plan.targets {
                let i = usize::from(idx);
                let at = base.pos(i);
                let id = c.grid.ids[i];
                let prior = base.ids[i];
                let observed = s.world.get(at).ok_or("UNLOADED")?;
                if prior == UNKNOWN
                    || (prior != 0 && prior != id)
                    || observed != if undo { id } else { prior }
                {
                    return Err("STALE_EDIT".into());
                }
                if prior != id {
                    changes += 1
                }
                if !undo {
                    let n = palette.len();
                    let code = *palette.entry(id).or_insert(n);
                    if code >= 96 {
                        return Err("STUDIO_LIMIT".into());
                    }
                    for (pos, origin) in at.into_iter().zip(base.origin) {
                        rows.push((pos - origin) as u8)
                    }
                    rows.push(code as u8 | if prior == id { 128 } else { 0 });
                }
            }
        }
        if !undo {
            for coord in base.origin {
                message.extend(coord.to_be_bytes())
            }
            message.extend((plan.targets.len() as u16).to_be_bytes());
            message.push(palette.len() as u8);
            let mut labels = vec![String::new(); palette.len()];
            for (id, i) in palette {
                let b =
                    p.db.block(id)
                        .filter(|b| b.studio_state(id))
                        .ok_or("UNSUPPORTED_MATERIAL")?;
                let label = b.label(id);
                if label.len() > 255 {
                    return Err("UNSUPPORTED_MATERIAL".into());
                }
                labels[i] = label;
            }
            for label in labels {
                message.push(label.len() as u8);
                message.extend_from_slice(label.as_bytes());
            }
            message.extend_from_slice(&rows);
        }
        if message.len() + 32 > 32766 {
            return Err("STUDIO_LIMIT".into());
        }
        let mut mac = self.signer.clone();
        mac.update(&message);
        let mut packet = p.db.play("custom_payload")?;
        text(&mut packet, CHANNEL);
        packet.extend_from_slice(&mac.finalize().into_bytes());
        packet.extend_from_slice(&message);
        Ok((packet, changes))
    }
    pub async fn construct(&self, p: &Player, args: Value) -> Outcome {
        let Request { op, r#ref } = parse(args)?;
        let undo = match op.as_str() {
            "apply" => false,
            "undo" => true,
            _ => return Err("INVALID_OPERATION".into()),
        };
        let c = Region {
            r#ref: Some(r#ref),
            ..Default::default()
        }
        .capture(p)?;
        let nonce = uuid::Uuid::new_v4().to_string();
        let (packet, changes) = self.packet(p, &c, &nonce, undo)?;
        let plan = c.plan.as_ref().ok_or("MODEL_REQUIRED")?;
        let baseline = plan.baseline.as_ref().ok_or("SURVEY_REQUIRED")?;
        let g = c.generation;
        p.state().studio = Some((nonce, None));
        p.send(g, packet).await?;
        let result=p.until(Duration::from_secs(5),|s|{
            s.check(g)?;
            Ok(s.studio.as_ref().and_then(|(_,v)|v.clone()))
        }).await.map_err(|code|Fault(json!({"ok":false,"error":if code=="TIMEOUT"{"TIMEOUT_UNKNOWN_OUTCOME"}else{code},"effect":{"status":"unconfirmed"}})))?;
        p.state().studio = None;
        if let Some(error) = result["error"].as_str() {
            return Err(Fault(
                json!({"ok":false,"error":error,"source":"studio","tick":result["tick"]}),
            ));
        }
        if result["changed"] != changes
            || result["verified"] != if undo { changes } else { plan.targets.len() }
            || !result["tick"].is_i64()
            || !result["serverMicros"].is_u64()
            || !result["undoable"].is_boolean()
        {
            return Err("INVALID_STUDIO_REPLY".into());
        }
        let expected = if undo { baseline } else { &c.grid };
        let synced = p
            .until(Duration::from_secs(2), |s| {
                s.check(g)?;
                Ok(matches(s, expected, &plan.targets).then_some(()))
            })
            .await
            .is_ok();
        Ok(
            json!({"op":op,"ref":c.id,"source":"studio","effect":{"status":"serverObserved"},
            "tick":result["tick"],"changed":changes,"verified":result["verified"],
            "serverMicros":result["serverMicros"],"undoable":result["undoable"],"synced":synced}),
        )
    }
}

fn matches(s: &State, grid: &Grid, targets: &[u16]) -> bool {
    targets.iter().all(|&idx| {
        let i = usize::from(idx);
        s.world.get(grid.pos(i)) == Some(grid.ids[i])
    })
}

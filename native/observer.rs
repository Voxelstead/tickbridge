//! Optional Paper read lane. Match the login identity and a per-request nonce,
//! then fence the server build, world and generation. No server controls.
use crate::{
    inventory::Slot,
    navigation::{distance, valid},
    play::CHANNEL,
    server::{Outcome, parse},
    state::{Player, Point},
    wire::text,
    world::Pos,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::{Duration, Instant};

use crate::motion::trace;

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Field {
    Pose,
    Vitals,
    Inventory,
    Menu,
    Plugins,
    Performance,
    Events,
    Blocks,
    States,
    Motion,
    Light,
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    include: Option<Vec<Field>>,
    items: Option<Vec<String>>,
    slots: Option<Vec<Slot>>,
    #[serde(rename = "motionSamples")]
    motion_samples: Option<usize>,
    #[serde(default)]
    blocks: Vec<Pos>,
}

fn message(nonce: &str, positions: &[Pos], mask: u8, negotiated: bool, slots: &[Slot]) -> String {
    use std::fmt::Write;
    let mut msg = nonce.to_owned();
    if negotiated && (mask != 15 || !slots.is_empty()) {
        let _ = write!(msg, " s{mask}");
        for (i, id) in slots.iter().enumerate() {
            msg.push(if i == 0 { ':' } else { ',' });
            let _ = write!(msg, "{id}");
        }
    } else if positions.len() > 1 {
        msg.push_str(" b")
    }
    for [x, y, z] in positions {
        let _ = write!(msg, " {x} {y} {z}");
    }
    msg
}

pub async fn read(p: &Player, g: u64, positions: &[Pos], mask: u8) -> Outcome {
    selected(p, g, positions, mask, &[]).await
}

pub async fn read_slots(
    p: &Player,
    g: u64,
    positions: &[Pos],
    mask: u8,
    slots: &[Slot],
) -> Outcome {
    if (!slots.is_empty() || mask & 32 != 0) && !p.state().selective {
        read(p, g, &[], 0).await?;
    }
    selected(p, g, positions, mask, slots).await
}

pub fn stack(v: &Value, slot: Slot) -> Outcome<&Value> {
    let stack = &v["slots"][slot.to_string()];
    let name = stack["name"].as_str().ok_or("INVALID_OBSERVATION")?;
    let count = stack["count"].as_u64().ok_or("INVALID_OBSERVATION")?;
    if (name == "empty") != (count == 0)
        || (name != "empty" && !name.contains(':'))
        || stack.get("truncated").is_some_and(|x| x != true)
        || stack.get("enchantments").is_some_and(|x| {
            x.as_object().is_none_or(|m| {
                m.len() > 16
                    || m.keys().any(|k| k.len() > 96 || !k.contains(':'))
                    || !m.values().all(Value::is_i64)
            })
        })
    {
        return Err("INVALID_OBSERVATION".into());
    }
    Ok(stack)
}

fn check_blocks(positions: &[Pos]) -> Outcome<()> {
    if positions.len() > 32 || !positions.iter().copied().all(valid) {
        return Err("INVALID_BLOCKS".into());
    }
    Ok(())
}

async fn selected(p: &Player, g: u64, positions: &[Pos], mask: u8, slots: &[Slot]) -> Outcome {
    let (version, build) = p.observer.as_ref().ok_or("OBSERVER_DISABLED")?;
    check_blocks(positions)?;
    let _lane = tokio::time::timeout(Duration::from_secs(3), p.inspect.lock())
        .await
        .map_err(|_| "OBSERVER_BUSY")?;
    let nonce = uuid::Uuid::new_v4().to_string();
    let (inventory_revision, prior_motion);
    let mut packet = p.db.play("custom_payload")?;
    text(&mut packet, CHANNEL);
    {
        let mut s = p.state();
        s.check(g)?;
        if mask & 48 != 0 && s.selective && !s.extended {
            return Err("OBSERVER_UPGRADE_REQUIRED".into());
        }
        if !slots.is_empty()
            && (!s.selective || !s.slot_proof || slots.contains(&Slot::Cursor) && !s.cursor_proof)
        {
            return Err("OBSERVER_UPGRADE_REQUIRED".into());
        }
        let msg = message(&nonce, positions, mask, s.selective, slots);
        packet.extend(msg.as_bytes());
        inventory_revision = s.inventory.changes;
        prior_motion = s.last_motion;
        s.observer = Some((nonce, None));
    }
    let deadline = Instant::now() + Duration::from_secs(3);
    let mut v = loop {
        p.send(g, packet.clone()).await?;
        let result = p
            .until(Duration::from_millis(350), |s| {
                s.check(g)?;
                Ok(s.observer
                    .as_ref()
                    .and_then(|(_, value)| value.as_ref().map(|_| ())))
            })
            .await;
        match result {
            Ok(()) => {
                let mut s = p.state();
                s.check(g)?;
                break s
                    .observer
                    .take()
                    .and_then(|(_, v)| v)
                    .ok_or("STALE_MARKER")?;
            }
            Err("TIMEOUT") if Instant::now() < deadline => continue,
            Err("TIMEOUT") => return Err("OBSERVER_UNAVAILABLE".into()),
            Err(e) => return Err(e.into()),
        }
    };
    if v["version"] != *version || build.is_some_and(|b| v["build"] != b) {
        return Err("BUILD_MISMATCH".into());
    }
    if v["overflow"] == true {
        let mut s = p.state();
        s.check(g)?;
        // A narrower retry needs selective reads, even if discovery itself
        // returned no usable evidence.
        capabilities(&mut s, &v);
        return Err("OBSERVER_LIMIT".into());
    }
    let generation = v["generation"]
        .as_str()
        .filter(|v| uuid::Uuid::parse_str(v).is_ok())
        .ok_or("INVALID_OBSERVATION")?
        .to_owned();
    let world = v["world"].as_str().ok_or("INVALID_OBSERVATION")?.to_owned();
    if !v["tick"].is_i64()
        || !v["gameMode"].is_string()
        || !v["health"].as_f64().is_some_and(|n| n >= 0.)
        || !v["eventCursor"].is_u64()
        || !v["droppedThrough"].is_u64()
        || serde_json::from_value::<Point>(v["position"].clone()).is_err()
        || (mask & 1 != 0
            && v["inventory"]
                .as_object()
                .is_none_or(|m| !m.values().all(Value::is_u64)))
        || (mask & 2 != 0 && !v["plugins"].is_object())
        || (mask & 4 != 0 && (!v["tps"].is_number() || !v["mspt"].is_number()))
        || (mask & 8 != 0 && v["events"].as_array().is_none_or(|a| a.len() > 32))
    {
        return Err("INVALID_OBSERVATION".into());
    }
    if positions.len() == 1 {
        v["blocks"] = json!([v["block"]]);
    }
    if !positions.is_empty()
        && v["blocks"].as_array().is_none_or(|a| {
            a.len() != positions.len() || a.iter().any(|e| !e.is_null() && !e.is_string())
        })
    {
        return Err("INVALID_OBSERVATION".into());
    }
    if mask & 48 != 0 && v["extended"] != true {
        return Err("OBSERVER_UPGRADE_REQUIRED".into());
    }
    if mask & 16 != 0
        && !positions.is_empty()
        && v["states"].as_array().is_none_or(|a| {
            a.len() != positions.len() || a.iter().any(|e| !e.is_null() && !e.is_string())
        })
    {
        return Err("INVALID_OBSERVATION".into());
    }
    let mut s = p.state();
    s.check(g)?;
    let identity = (generation, world);
    if s.backend.as_ref().is_some_and(|id| *id != identity) || identity.1 != s.dimension {
        s.snapshots.clear();
        s.scenes.clear();
        return Err("OBSERVER_WORLD_CHANGED".into());
    }
    // The nonce came back from the game thread of the same world.
    // It orders earlier frames, never a movement sent during the read.
    s.ordered_motion = prior_motion;
    s.inventory.confirm_view(inventory_revision, &v);
    s.backend = Some(identity);
    capabilities(&mut s, &v);
    Ok(v)
}

fn capabilities(s: &mut crate::state::State, v: &Value) {
    s.slot_proof = v["slotProof"] == true;
    s.cursor_proof = v["cursorProof"] == true;
    s.selective = v["select"] == 1;
    s.extended = v["extended"] == true;
}

// Delay close to the requested tick, then check the actual server clock.
// The timer alone cannot satisfy the wait, even when the JVM is behind.
pub async fn ticks(p: &Player, g: u64, count: u64, ms: u64) -> Outcome {
    let tick = || async {
        read(p, g, &[], 0).await?["tick"]
            .as_i64()
            .ok_or_else(|| crate::server::Fault::from("INVALID_OBSERVATION"))
    };
    tokio::time::timeout(Duration::from_millis(ms), async {
        let start = tick().await?;
        let mut elapsed = 0;
        loop {
            let delay = (count - elapsed).saturating_sub(1) * 50;
            tokio::time::sleep(Duration::from_millis(delay.clamp(1, 500))).await;
            let end = tick().await?;
            elapsed = u64::try_from(end.checked_sub(start).ok_or("SERVER_CLOCK_CHANGED")?)
                .map_err(|_| "SERVER_CLOCK_CHANGED")?;
            if elapsed >= count {
                return Ok(
                    json!({"matched":true,"source":"paperClock","observed":elapsed,
                    "fromTick":start,"tick":end}),
                );
            }
        }
    })
    .await
    .map_err(|_| "TIMEOUT")?
}

pub async fn snapshot(p: &Player, args: Value) -> Outcome {
    let g = p.state().generation;
    report(p, g, parse(args)?).await
}

/// Snapshot selectors in a workflow. Use mc_snapshot itself for event
/// cursors, trajectories or plugin lists. Samples never assert success.
#[derive(Deserialize)]
#[serde(untagged)]
enum Selection {
    Fields(Vec<Field>),
    Query(Request),
}
#[derive(Deserialize)]
#[serde(from = "Selection")]
pub(crate) struct Sample(Request);
impl From<Selection> for Sample {
    fn from(selection: Selection) -> Self {
        let mut query = match selection {
            Selection::Fields(fields) => Request {
                include: Some(fields),
                ..Default::default()
            },
            Selection::Query(q) => q,
        };
        // A bare slot list or coordinate list asks for that evidence only.
        if query.include.is_none() {
            query.include = Some(if query.slots.is_some() || query.items.is_some() {
                vec![Field::Inventory]
            } else {
                Vec::new()
            });
        }
        Self(query)
    }
}
impl Sample {
    pub fn validate(&self, p: &Player) -> Outcome<()> {
        if p.observer.is_none() {
            return Err("OBSERVER_DISABLED".into());
        }
        use Field::*;
        let fields = self.0.fields();
        if fields.len() > 5
            || fields
                .iter()
                .any(|f| matches!(f, Plugins | Events | Motion))
        {
            return Err("INVALID_FIELDS".into());
        }
        self.0.validate(p)
    }

    pub async fn read(self, p: &Player, g: u64) -> Outcome {
        let mut sample = report(p, g, self.0).await?;
        // Never omit differences or uncertainty. Exact position agreement is
        // encoded by distance zero. Markers are factored out in the workflow.
        if sample["pose"]["distance"].as_f64() == Some(0.)
            && let Some(pose) = sample["pose"].as_object_mut()
        {
            pose.remove("client");
        }
        if let Some(fields) = sample.as_object_mut() {
            fields.remove("paperMarker");
            fields.insert("player".into(), p.name.as_str().into());
            if let Some(Value::Object(proof)) = fields.get_mut("evidence") {
                proof.remove("roundTripUs");
                proof.remove("requested");
            }
        }
        Ok(json!({"sample":sample}))
    }
}

impl Request {
    fn fields(&self) -> &[Field] {
        self.include
            .as_deref()
            .unwrap_or(&[Field::Pose, Field::Vitals, Field::Inventory])
    }
    fn validate(&self, p: &Player) -> Outcome<()> {
        use Field::*;
        let Self {
            blocks,
            items,
            slots,
            ..
        } = self;
        let fields = self.fields();
        crate::inventory::check_items(&p.db, items.as_deref())?;
        check_blocks(blocks)?;
        if self
            .motion_samples
            .is_some_and(|n| !fields.contains(&Motion) || !(2..=trace::LIMIT).contains(&n))
            || fields.len() > 11
            || fields.contains(&Light) && blocks.is_empty()
            || (fields.is_empty() && blocks.is_empty())
            || fields
                .iter()
                .enumerate()
                .any(|(i, f)| fields[..i].contains(f))
        {
            return Err("INVALID_FIELDS".into());
        }
        let wants = |field| fields.contains(&field);
        if items.is_some() && !wants(Inventory) {
            return Err("INVALID_ITEMS".into());
        }
        let requested = slots.is_some();
        let slots = slots.as_deref().unwrap_or(&[]);
        if requested
            && (slots.is_empty()
                || slots.len() > 8
                || !wants(Inventory)
                || items.is_some()
                || slots
                    .iter()
                    .enumerate()
                    .any(|(i, id)| !id.valid() || slots[..i].contains(id)))
        {
            return Err("INVALID_SLOTS".into());
        }
        Ok(())
    }
}

async fn report(p: &Player, g: u64, query: Request) -> Outcome {
    use Field::*;
    query.validate(p)?;
    let fields = query.fields();
    let wants = |field| fields.contains(&field);
    let blocks = &query.blocks;
    let items = query.items.as_deref();
    let slots = query.slots.as_deref().unwrap_or(&[]);
    let mask = [Inventory, Plugins, Performance, Events, States, Motion]
        .iter()
        .enumerate()
        .fold(0, |bits, (i, &field)| bits | (u8::from(wants(field)) << i))
        | if wants(Light) { 16 } else { 0 };
    let started = Instant::now();
    let mut v = read_slots(p, g, blocks, mask, slots).await?;
    if wants(Motion) && !v["motion"].is_null() {
        trace::reduce(&mut v["motion"], query.motion_samples.unwrap_or(64))?;
    }
    if wants(Light) {
        let Some(samples) = v["blockLight"].as_array() else {
            return Err("OBSERVER_UPGRADE_REQUIRED".into());
        };
        if samples.len() != blocks.len()
            || samples.iter().enumerate().any(|(i, x)| {
                if v["blocks"][i].is_null() {
                    !x.is_null()
                } else {
                    x.as_u64().is_none_or(|n| n > 15)
                }
            })
        {
            return Err("INVALID_OBSERVATION".into());
        }
    }
    let s = p.state();
    s.check(g)?;
    let mut out = json!({"source":"paper","world":v["world"],"tick":v["tick"],"marker":s.marker(),
        "paperMarker":{"generation":v["generation"],"session":s.session,"after":v["eventCursor"]},
        "evidence":{"source":"observer","build":v["build"],"roundTripUs":started.elapsed().as_micros(),"requested":blocks.len()}});
    if wants(Pose) {
        let server: Point = parse(v["position"].clone())?;
        let pos = s.position.ok_or("NOT_CONNECTED")?;
        out["pose"] = json!({"client":pos,"server":server,"distance":distance(pos,server),"mode":v["gameMode"],"predicted":s.estimated});
    }
    if wants(Vitals) {
        out["vitals"] = json!({"health":s.health.map(|v|v.0),"serverHealth":v["health"],"food":s.health.map(|v|v.1)})
    }
    if !slots.is_empty() {
        let mut rows = Vec::with_capacity(slots.len());
        for &slot in slots {
            let stack = stack(&v, slot)?;
            let local = s.inventory.slot(&p.db, &s.enchantments, slot);
            let matches = local
                .as_ref()
                .filter(|_| stack.get("truncated").is_none())
                .map(|v| v == stack);
            let mut row = json!({"slot":slot,"server":stack,"matches":matches});
            if matches != Some(true) {
                row["client"] = local.into()
            }
            rows.push(row);
        }
        out["inventory"] = json!({"slots":rows});
        out["evidence"]["inventoryScope"] = if slots.contains(&Slot::Cursor) {
            "playerSlotsAndCursorMaterialCountActiveEnchantments"
        } else {
            "window0MaterialCountActiveEnchantments"
        }
        .into();
    } else if wants(Inventory) {
        let client = s.inventory.player.storage(&p.db, items);
        let counts = if let Some(items) = items {
            Value::Object(
                items
                    .iter()
                    .map(|name| {
                        let k = format!("minecraft:{name}");
                        let count = v["inventory"][&k].as_u64().unwrap_or(0);
                        (k, count.into())
                    })
                    .collect(),
            )
        } else {
            v["inventory"].clone()
        };
        let matches = s.inventory.settled().then(|| client == counts);
        out["inventory"] = json!({"server":counts,"matches":matches});
        if items.is_some() {
            out["evidence"]["inventoryScope"] = "selectedStorage".into();
        }
        if matches == Some(false) {
            out["inventory"]["client"] = client
        }
    }
    if wants(Inventory) {
        if s.inventory.pending() {
            out["evidence"]["pendingClick"] = true.into()
        }
        if !v["held"].is_null() {
            out["held"] = json!({"server":v["held"],"clientSlot":s.inventory.held,"predicted":s.inventory.predicted_held});
        }
    }
    if wants(Menu) {
        out["menu"] =
            json!({"client":s.inventory.menu.as_ref().map(|m|&m.kind),"server":v["view"]});
        if s.inventory.view_unknown {
            out["evidence"]["menu"] = "clientUnknown".into();
        }
    }
    if wants(Plugins) {
        out["plugins"] = v["plugins"].clone()
    }
    if wants(Performance) {
        out["performance"] = json!({"tps":v["tps"],"mspt":v["mspt"],"online":v["online"]})
    }
    if wants(Events) {
        out["events"] = v["events"].clone();
        out["droppedThrough"] = v["droppedThrough"].clone()
    }
    if wants(Motion) {
        out["motion"] = v["motion"].take();
        out["clientMotion"] = s.motion.report(query.motion_samples);
    }
    if wants(Light) {
        out["blockLight"] = v["blockLight"].take();
    }
    if !blocks.is_empty() || wants(Blocks) || wants(States) {
        let mut known = 0;
        out["blocks"]=Value::Array(blocks.iter().enumerate().map(|(i,&at)|{
            let client=s.world.get(at).and_then(|id|p.db.block(id)).map(|b|format!("minecraft:{}",b.name));
            let server=v["blocks"][i].as_str();
            if server.is_some(){known+=1;}
            if wants(States) {
                let id=s.world.get(at);
                let label=v["states"][i].as_str();
                let state=label.and_then(|s|crate::model::state(&p.db,s));
                json!({"at":at,"client":id.and_then(|id|p.db.label(id)),"server":label,
                    "matches":id.zip(state).map(|(a,b)|a==b)})
            } else {
                json!({"at":at,"client":client,"server":server,"matches":client.as_deref().zip(server).map(|(a,b)|a==b)})
            }
        }).collect());
        out["evidence"]["known"] = known.into();
        out["evidence"]["blockScope"] = if wants(States) { "state" } else { "material" }.into();
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_negotiate_after_reply() {
        let points = [[1, 2, 3], [4, 5, 6]];
        assert_eq!(
            message(
                "n",
                &points[..1],
                15,
                true,
                &[
                    Slot::Player(5),
                    Slot::Player(36),
                    Slot::Player(45),
                    Slot::Cursor
                ]
            ),
            "n s15:5,36,45,cursor 1 2 3"
        );
        assert_eq!(message("n", &points, 0, false, &[]), "n b 1 2 3 4 5 6");
        assert_eq!(message("n", &points, 2, true, &[]), "n s2 1 2 3 4 5 6");
        assert_eq!(message("n", &[], 0, true, &[]), "n s0");
        assert_eq!(message("n", &points[..1], 15, true, &[]), "n 1 2 3");
    }
}

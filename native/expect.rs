//! Wait on actual state transitions. A cursor can prove a new event, while
//! a matching state alone cannot establish that the last action caused it.
use crate::{
    inventory::Slot,
    model::selector,
    navigation::{distance, valid},
    registry::Registry,
    server::{Fault, Outcome},
    state::{Player, State},
    world::Pos,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Clock {
    #[default]
    Client,
    Paper,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Expect {
    Inventory {
        item: String,
        count: usize,
        #[serde(default, rename = "atLeast")]
        at_least: bool,
        #[serde(default)]
        closed: bool,
    },
    Block {
        at: Pos,
        expected: String,
    },
    Position {
        at: crate::navigation::Waypoint,
        radius: Option<f64>,
    },
    Menu {
        item: String,
        slot: Option<usize>,
        count: Option<usize>,
        title: Option<String>,
        display: Option<String>,
        model: Option<String>,
        lore: Option<String>,
    },
    Slot {
        item: String,
        slot: usize,
        count: Option<usize>,
    },
    Cursor {
        item: String,
        count: Option<usize>,
    },
    Offer {
        index: usize,
        base: String,
        result: String,
    },
    Closed,
    Health {
        min: f32,
        max: Option<f32>,
    },
    Entity {
        name: String,
        radius: Option<f64>,
    },
    Dimension {
        name: String,
    },
    NextWorld {
        name: Option<String>,
    },
    Message {
        contains: String,
        after: u64,
        session: String,
    },
    Event {
        kind: String,
        after: u64,
        session: String,
    },
    Response {
        contains: String,
    },
    Loaded {
        at: Pos,
    },
    Ticks {
        count: u64,
        #[serde(default)]
        source: Clock,
    },
    PaperPosition {
        at: [f64; 3],
        radius: Option<f64>,
    },
    PaperBlock {
        at: Pos,
        expected: String,
        #[serde(default)]
        sync: bool,
    },
    PaperInventory {
        item: String,
        count: usize,
        #[serde(default, rename = "atLeast")]
        at_least: bool,
        #[serde(default)]
        closed: bool,
        #[serde(default)]
        sync: bool,
    },
    PaperSlot {
        slot: Slot,
        item: String,
        count: Option<usize>,
        enchantments: Option<std::collections::BTreeMap<String, i32>>,
    },
    PaperHeld {
        item: String,
        slot: Option<u8>,
    },
    PaperPlugin {
        plugin: String,
        enabled: Option<bool>,
    },
    PaperEvent {
        since: Option<PaperMarker>,
        action: String,
        target: Option<String>,
        cancelled: Option<bool>,
        #[serde(default, rename = "followUp")]
        follow_up: bool,
        #[serde(skip)]
        direct: bool,
    },
    PaperAll {
        checks: Vec<Expect>,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PaperMarker {
    session: String,
    generation: String,
    after: u64,
}

pub fn block_valid(db: &Registry, expected: &str) -> bool {
    name_valid(expected) || (expected.contains('[') && selector::select(db, expected).is_ok())
}
pub fn name_valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && name
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

impl Expect {
    pub fn validate(&self, observer: bool, db: &Registry) -> Outcome<()> {
        if !observer
            && (self.paper()
                || matches!(
                    self,
                    Self::Ticks {
                        source: Clock::Paper,
                        ..
                    }
                ))
        {
            return Err("OBSERVER_DISABLED".into());
        }
        let text = |t: &str| !t.is_empty() && t.len() <= 256;
        let ok = match self {
            Self::Inventory {
                item,
                count,
                at_least,
                ..
            }
            | Self::PaperInventory {
                item,
                count,
                at_least,
                ..
            } => {
                name_valid(item)
                    && *count <= 100000
                    && (!at_least || *count > 0)
                    && (*count > 0 || db.items.contains(item))
            }
            Self::Block { at, expected } | Self::PaperBlock { at, expected, .. } => {
                valid(*at) && block_valid(db, expected)
            }
            Self::PaperPosition { at, radius } => {
                at.iter().all(|v| v.abs() < 30000000.)
                    && (0.001..=8.).contains(&radius.unwrap_or(0.25))
            }
            Self::PaperSlot {
                slot,
                item,
                count,
                enchantments,
            } => {
                slot.valid()
                    && if item == "empty" {
                        count.is_none_or(|n| n == 0) && enchantments.is_none()
                    } else {
                        db.items.contains(item)
                            && item != "air"
                            && count.is_none_or(|n| (1..=9999).contains(&n))
                            && enchantments.as_ref().is_none_or(|m| {
                                m.len() <= 16
                                    && m.keys().all(|k| {
                                        k.len() <= 96
                                            && k.split_once(':').is_some_and(|(namespace, name)| {
                                                !namespace.is_empty() && !name.is_empty()
                                            })
                                    })
                            })
                    }
            }
            Self::PaperHeld { item, slot } => name_valid(item) && slot.is_none_or(|s| s < 9),
            Self::PaperPlugin { plugin, .. } => text(plugin),
            Self::PaperEvent {
                since,
                action,
                target,
                follow_up,
                ..
            } => {
                since
                    .as_ref()
                    .is_none_or(|m| text(&m.session) && text(&m.generation))
                    && name_valid(action)
                    && (!*follow_up || matches!(action.as_str(), "attack" | "damage"))
                    && target.as_deref().is_none_or(text)
            }
            Self::PaperAll { checks } => {
                (2..=8).contains(&checks.len())
                    && checks.iter().all(|c| {
                        !matches!(c, Self::PaperAll { .. })
                            && c.paper()
                            && c.validate(observer, db).is_ok()
                    })
            }
            Self::Position { at, radius } => {
                at.valid() && (0.1..=8.).contains(&radius.unwrap_or(1.5))
            }
            Self::Menu {
                item,
                slot,
                count,
                title,
                display,
                model,
                lore,
            } => {
                name_valid(item)
                    && slot.unwrap_or(0) < 256
                    && count.is_none_or(|n| (1..=9999).contains(&n))
                    && [title, display, model, lore]
                        .iter()
                        .all(|v| v.as_deref().is_none_or(text))
            }
            Self::Slot { item, slot, count } => {
                name_valid(item) && *slot < 256 && count.unwrap_or(0) <= 9999
            }
            Self::Cursor { item, count } => name_valid(item) && count.unwrap_or(0) <= 9999,
            Self::Offer {
                index,
                base,
                result,
            } => *index < 64 && name_valid(base) && name_valid(result),
            Self::Closed => true,
            Self::Health { min, max } => *min >= 0. && max.is_none_or(|v| v >= *min),
            Self::Entity { name, radius } => {
                name_valid(name) && (0.1..=32.).contains(&radius.unwrap_or(8.))
            }
            Self::Dimension { name } => text(name),
            Self::NextWorld { name } => name.as_deref().is_none_or(text),
            Self::Message {
                contains, session, ..
            } => text(contains) && text(session),
            Self::Event { kind, session, .. } => text(kind) && text(session),
            Self::Response { contains } => text(contains),
            Self::Loaded { at } => valid(*at),
            Self::Ticks { count, .. } => (1..=180).contains(count),
        };
        if !ok {
            return Err("INVALID_EXPECTATION".into());
        }
        Ok(())
    }

    fn sample(
        &self,
        s: &State,
        db: &Registry,
        since: u64,
        start_tick: u64,
    ) -> Result<(bool, Value, &'static str), &'static str> {
        let client = "client";
        let result = match self {
            Self::Inventory {
                item,
                count,
                at_least,
                closed,
            } => {
                let inv = &s.inventory.player;
                if !s.inventory.settled() || *closed && !s.inventory.confirmed_closed() {
                    return Ok((false, Value::Null, client));
                }
                let n = inv.count(db, item);
                (
                    if *at_least { n >= *count } else { n == *count },
                    n.into(),
                    client,
                )
            }
            Self::Block { at, expected } => {
                let id = s.world.get(*at);
                let label = if expected.contains('[') {
                    json!(id.and_then(|id| db.label(id)))
                } else {
                    json!(id.and_then(|id| db.block(id)).map(|b| &b.name))
                };
                (
                    id.is_some_and(|id| selector::matches(db, id, expected)),
                    label,
                    client,
                )
            }
            Self::Loaded { at } => {
                let known = s.world.get(*at).is_some();
                (known, known.into(), client)
            }
            Self::Position { at, radius } => {
                let point = s.position.ok_or("NOT_CONNECTED")?;
                (
                    distance(point, at.center()) <= radius.unwrap_or(1.5),
                    json!(point),
                    if s.estimated {
                        "predicted"
                    } else {
                        "serverPacket"
                    },
                )
            }
            Self::Slot { item, count, .. } | Self::Cursor { item, count } => {
                let inv = &s.inventory;
                let w = inv.active();
                if !inv.view_ready() {
                    return Ok((false, Value::Null, client));
                }
                let stack = if let Self::Slot { slot, .. } = self {
                    let Some(v) = w.slots.get(*slot) else {
                        return Ok((false, Value::Null, client));
                    };
                    v
                } else {
                    &w.cursor
                };
                let (name, n) = stack
                    .as_ref()
                    .map_or(("empty", 0), |it| (db.items[it.id].as_str(), it.count));
                (
                    name == item && count.is_none_or(|v| v == n),
                    json!([name, n]),
                    client,
                )
            }
            Self::Offer {
                index,
                base,
                result,
            } => {
                let Some(v) = s
                    .inventory
                    .offers
                    .as_ref()
                    .and_then(|list| list.get(*index))
                else {
                    return Ok((false, Value::Null, client));
                };
                (
                    s.inventory.view_ready()
                        && v["disabled"] == false
                        && v["base"]["name"] == *base
                        && v["result"]["name"] == *result,
                    v.clone(),
                    client,
                )
            }
            Self::Menu {
                item,
                slot,
                count,
                title,
                display,
                model,
                lore,
            } => {
                let inv = &s.inventory;
                let Some(w) = inv
                    .menu
                    .as_ref()
                    .filter(|w| inv.view_ready() && title.as_ref().is_none_or(|t| t == &w.title))
                else {
                    return Ok((false, Value::Null, client));
                };
                // Chest, merchant and crafting screens append 36 storage
                // slots. A player's own matching stack is never a menu entry.
                let mut hits = w
                    .slots
                    .iter()
                    .take(w.slots.len().saturating_sub(36))
                    .enumerate()
                    .filter(|(i, v)| {
                        slot.is_none_or(|n| n == *i)
                            && v.as_ref().is_some_and(|it| {
                                db.items[it.id] == *item
                                    && count.is_none_or(|n| n == it.count)
                                    && it.matches(
                                        display.as_deref(),
                                        model.as_deref(),
                                        lore.as_deref(),
                                    )
                            })
                    });
                let found = hits.next().map(|(i, _)| i);
                if hits.next().is_some() {
                    return Err("AMBIGUOUS_MENU_ITEM");
                }
                (found.is_some(), json!(found), client)
            }
            Self::Closed => (
                s.inventory.confirmed_closed() || s.inventory.closing.is_some(),
                json!(s.inventory.menu.as_ref().map(|w| w.id)),
                if s.inventory.closing.is_some() {
                    "predicted"
                } else {
                    client
                },
            ),
            Self::Health { min, max } => {
                let health = s.health.map(|v| v.0);
                (
                    health.is_some_and(|h| h >= *min && max.is_none_or(|m| h <= m)),
                    json!(health),
                    client,
                )
            }
            Self::Entity { name, radius } => {
                let point = s.position.ok_or("NOT_CONNECTED")?;
                let id = s
                    .entities
                    .iter()
                    .filter(|(_, e)| db.entities[e.kind] == *name)
                    .map(|(&id, e)| (distance(point, e.at), id))
                    .filter(|(d, _)| *d <= radius.unwrap_or(8.))
                    .min_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)))
                    .map(|(_, id)| id);
                (id.is_some(), json!(id), client)
            }
            Self::Dimension { name } => (
                s.dimension == *name
                    || s.dimension.strip_prefix("minecraft:") == Some(name.as_str()),
                json!(s.dimension),
                client,
            ),
            Self::Message { .. } | Self::Event { .. } | Self::Response { .. } => {
                let (after, session, kind, contains) = match self {
                    Self::Message {
                        contains,
                        after,
                        session,
                    } => (*after, session, "chat", Some(contains)),
                    Self::Event {
                        kind,
                        after,
                        session,
                    } => (*after, session, kind.as_str(), None),
                    Self::Response { contains } => (since, &s.session, "chat", Some(contains)),
                    _ => unreachable!(),
                };
                if session != &s.session || after > s.seq {
                    return Err("STALE_MARKER");
                }
                if after < s.events.front().map_or(s.seq, |e| e.id - 1) {
                    return Err("EVENT_GAP");
                }
                let row = s.events.iter().find(|e| {
                    e.id > after
                        && (e.kind == kind
                            || (matches!(self, Self::Message { .. }) && e.kind == "playerChat"))
                        && contains.is_none_or(|q| e.data.as_str().is_some_and(|t| t.contains(q)))
                });
                (row.is_some(), json!(row.map(|e| e.id)), client)
            }
            Self::Ticks {
                count,
                source: Clock::Client,
            } => (
                s.tick - start_tick >= *count,
                (s.tick - start_tick).into(),
                "clientClock",
            ),
            _ => return Err("OBSERVER_REQUIRED"),
        };
        Ok(result)
    }

    // Validate supplied cursors before sending a write. A predicate that
    // already holds is useful as a postcondition, never proof of a change.
    pub async fn already_matched(&mut self, p: &Player, g: u64, ms: u64) -> Outcome<bool> {
        {
            let s = p.state();
            s.check(g)?;
            if matches!(self, Self::NextWorld { .. } | Self::Ticks { .. }) {
                return Ok(false);
            }
            if !self.paper() {
                return Ok(self.sample(&s, &p.db, s.seq, s.tick)?.0);
            }
            for condition in self.checks() {
                if let Self::PaperEvent { since: Some(m), .. } = condition
                    && (m.session != s.session
                        || s.backend.as_ref().is_none_or(|(id, _)| *id != m.generation))
                {
                    return Err("STALE_MARKER".into());
                }
            }
        }
        let sample = tokio::time::timeout(Duration::from_millis(ms), self.paper_sample(p, g, true))
            .await
            .map_err(|_| "PRECHECK_TIMEOUT")??;
        Ok(sample["matched"] == true)
    }

    fn paper(&self) -> bool {
        matches!(
            self,
            Self::PaperBlock { .. }
                | Self::PaperPosition { .. }
                | Self::PaperInventory { .. }
                | Self::PaperHeld { .. }
                | Self::PaperSlot { .. }
                | Self::PaperPlugin { .. }
                | Self::PaperEvent { .. }
                | Self::PaperAll { .. }
        )
    }

    // Bind both the packet guard and the postcondition to the same player.
    // Other events, including sweep damage in the same tick, cannot prove
    // this particular direct attack.
    pub fn bind_attack(&mut self, id: &mut Option<uuid::Uuid>) -> Outcome<()> {
        let checks = match self {
            Self::PaperAll { checks } => checks.as_mut_slice(),
            single => std::slice::from_mut(single),
        };
        for check in checks {
            if let Self::PaperEvent {
                action,
                target,
                direct,
                ..
            } = check
                && action == "attack"
            {
                if let Some(value) = target {
                    let wanted =
                        uuid::Uuid::parse_str(value).map_err(|_| "INVALID_EVENT_TARGET")?;
                    if id.is_some_and(|v| v != wanted) {
                        return Err("EVENT_TARGET_MISMATCH".into());
                    }
                    *id = Some(wanted);
                }
                *target = Some(id.ok_or("ATTACK_IDENTITY_REQUIRED")?.to_string());
                *direct = true;
            }
        }
        Ok(())
    }

    fn checks(&self) -> &[Self] {
        match self {
            Self::PaperAll { checks } => checks,
            single => std::slice::from_ref(single),
        }
    }

    // One nonce and tick for the entire predicate. An unarmed event only
    // needs the cursor on the first read, never the history preceding it.
    fn selection(&self) -> (Vec<Pos>, u8, Vec<Slot>) {
        let mut slots = Vec::new();
        let mut blocks = Vec::new();
        let mut mask = 0;
        for check in self.checks() {
            match check {
                Self::PaperBlock { at, expected, .. } => {
                    blocks.push(*at);
                    if expected.contains('[') {
                        mask |= 16;
                    }
                }
                Self::PaperInventory { .. } | Self::PaperHeld { .. } => mask |= 1,
                Self::PaperSlot { slot, .. } => {
                    mask |= 1;
                    if !slots.contains(slot) {
                        slots.push(*slot);
                    }
                }
                Self::PaperPlugin { .. } => mask |= 2,
                Self::PaperEvent { since: Some(_), .. } => mask |= 8,
                _ => {}
            }
        }
        (blocks, mask, slots)
    }

    async fn paper_sample(&mut self, p: &Player, g: u64, before: bool) -> Outcome {
        let (blocks, mask, slots) = self.selection();
        let v = crate::observer::read_slots(p, g, &blocks, mask, &slots).await?;
        let s = p.state();
        s.check(g)?;
        let (mut matched, observed) = self.evaluate(&p.db, &s.session, &v, before)?;
        let mut result = json!({"source":"paper","tick":v["tick"],"observed":observed,
            "paperMarker":{"generation":v["generation"],"session":s.session,"after":v["eventCursor"]}});
        // World and inventory packets can arrive after the server read.
        // On request require both before the next action can consume them.
        let mut confirmations = vec![];
        let mut block = 0;
        for check in self.checks() {
            if let Self::PaperBlock { at, expected, sync } = check {
                if *sync {
                    let id = s.world.get(*at);
                    let agrees = if expected.contains('[') {
                        let state = v["states"][block]
                            .as_str()
                            .and_then(|label| crate::model::state(&p.db, label));
                        confirmations.push(json!([at, id.and_then(|id| p.db.label(id))]));
                        id.is_some() && state == id
                    } else {
                        let client = id.and_then(|id| p.db.block(id)).map(|b| &b.name);
                        confirmations.push(json!([at, client]));
                        client == Some(expected)
                    };
                    matched &= before || agrees;
                }
                block += 1;
            }
            if let Self::PaperInventory {
                item,
                closed,
                sync: true,
                ..
            } = check
            {
                let inv = &s.inventory;
                let local = inv.settled().then(|| inv.player.count(&p.db, item));
                let server = v["inventory"][format!("minecraft:{item}")]
                    .as_u64()
                    .unwrap_or(0);
                let agrees = local.is_some_and(|n| n as u64 == server)
                    && (!closed || inv.confirmed_closed());
                result["storage"][item.as_str()] =
                    json!({"client":local,"server":server,"matches":agrees});
                // A late local packet must never turn a condition that was
                // already true on Paper into a new server-side effect.
                matched &= before || agrees;
            }
        }
        // A newly arrived client packet cannot prove a second purchase if
        // the desired equipment was already present on the server.
        if !before {
            for id in slots {
                let local = s.inventory.slot(&p.db, &s.enchantments, id);
                let agrees = local.as_ref() == Some(&v["slots"][id.to_string()]);
                matched &= agrees;
                let entry = &mut result["slots"][id.to_string()];
                entry["matches"] = agrees.into();
                if !agrees {
                    entry["client"] = local.into();
                }
            }
        }
        if !confirmations.is_empty() {
            result["clientBlocks"] = confirmations.into();
        }
        result["matched"] = matched.into();
        Ok(result)
    }

    fn evaluate(
        &mut self,
        db: &Registry,
        session: &str,
        v: &Value,
        before: bool,
    ) -> Outcome<(bool, Value)> {
        let Self::PaperAll { checks } = self else {
            return self.check_one(db, session, v, 0, before);
        };
        let mut block = 0;
        let mut observed = Vec::with_capacity(checks.len());
        let mut matched = true;
        let mut old_event = false;
        for check in checks {
            let (ok, value) = check.check_one(db, session, v, block, before)?;
            block += usize::from(matches!(check, Self::PaperBlock { .. }));
            matched &= ok;
            old_event |= ok && matches!(check, Self::PaperEvent { .. });
            observed.push(value);
        }
        // A pre-existing click paired with a subsequent inventory change
        // cannot be used as evidence for another click.
        if before && old_event && !matched {
            return Err("EVENT_ALREADY_MATCHED".into());
        }
        Ok((matched, Value::Array(observed)))
    }

    fn check_one(
        &mut self,
        db: &Registry,
        session: &str,
        v: &Value,
        block: usize,
        before: bool,
    ) -> Outcome<(bool, Value)> {
        let last: Value;
        let matched = match self {
            Self::PaperPosition { at, radius } => {
                last = v["position"].clone();
                let point = crate::server::parse(last.clone())?;
                distance(*at, point) <= radius.unwrap_or(0.25)
            }
            Self::PaperInventory {
                item,
                count,
                at_least,
                closed,
                ..
            } => {
                last = v["inventory"][format!("minecraft:{item}")]
                    .as_u64()
                    .unwrap_or(0)
                    .into();
                let enough = if *at_least {
                    last.as_u64().is_some_and(|n| n >= *count as u64)
                } else {
                    last == *count
                };
                enough && (!*closed || matches!(v["view"].as_str(), Some("CRAFTING" | "CREATIVE")))
            }
            Self::PaperSlot {
                slot,
                item,
                count,
                enchantments,
            } => {
                let stack = crate::observer::stack(v, *slot)?;
                if stack["truncated"] == true {
                    return Err("INCOMPLETE_SLOT".into());
                }
                last = stack.clone();
                let wanted = if item == "empty" {
                    item.clone()
                } else {
                    format!("minecraft:{item}")
                };
                last["name"] == wanted
                    && count.is_none_or(|n| last["count"] == n)
                    && enchantments.as_ref().is_none_or(|m| {
                        let actual = last["enchantments"].as_object();
                        m.len() == actual.map_or(0, serde_json::Map::len)
                            && m.iter().all(|(k, lvl)| last["enchantments"][k] == *lvl)
                    })
            }
            Self::PaperHeld { item, slot } => {
                if !v["held"]["slot"].as_u64().is_some_and(|v| v < 9)
                    || !v["held"]["item"].is_string()
                {
                    return Err("OBSERVER_UPGRADE_REQUIRED".into());
                }
                last = v["held"].clone();
                last["item"] == format!("minecraft:{item}")
                    && slot.is_none_or(|n| last["slot"] == n)
            }
            Self::PaperPlugin { plugin, enabled } => {
                last = v["plugins"][plugin.as_str()]["enabled"].clone();
                last == enabled.unwrap_or(true)
            }
            Self::PaperBlock { expected, .. } => {
                let state = expected.contains('[');
                last = v[if state { "states" } else { "blocks" }][block].clone();
                if before && last.is_null() {
                    return Err("BLOCK_NOT_OBSERVED".into());
                }
                if state {
                    match last.as_str() {
                        Some(label) => selector::matches(
                            db,
                            crate::model::state(db, label).ok_or("INVALID_OBSERVATION")?,
                            expected,
                        ),
                        None => false,
                    }
                } else {
                    last == format!("minecraft:{expected}")
                }
            }
            Self::PaperEvent {
                since,
                action,
                target,
                cancelled,
                direct,
                follow_up,
            } => {
                if (*direct && v["extended"] != true) || (*follow_up && v["followUp"] != true) {
                    return Err("OBSERVER_UPGRADE_REQUIRED".into());
                }
                let cursor = v["eventCursor"].as_u64().ok_or("INVALID_OBSERVATION")?;
                let since = since.get_or_insert_with(|| PaperMarker {
                    session: session.to_owned(),
                    generation: v["generation"].as_str().unwrap_or_default().to_owned(),
                    after: cursor,
                });
                if since.session != session
                    || v["generation"] != since.generation
                    || cursor < since.after
                {
                    return Err("STALE_MARKER".into());
                }
                if v["droppedThrough"].as_u64().is_none_or(|n| n > since.after) {
                    return Err("EVENT_GAP".into());
                }
                let mut hits = v["events"].as_array().into_iter().flatten().filter(|e| {
                    e["seq"]
                        .as_u64()
                        .is_some_and(|n| n > since.after && n <= cursor)
                        && e["action"] == *action
                        && target.as_ref().is_none_or(|v| e["target"] == *v)
                        && cancelled.is_none_or(|v| e["cancelled"] == v)
                        && (!*direct
                            || (e["attacker"] == v["uuid"]
                                && e["victim"] == e["target"]
                                && e["cause"] == "ENTITY_ATTACK"
                                && e["pair"] == e["seq"]))
                });
                let hit = hits.next();
                if (*direct || *follow_up) && hits.next().is_some() {
                    return Err("AMBIGUOUS_EVENT".into());
                }
                let Some(event) = hit else {
                    return Ok((false, Value::Null));
                };
                // A pre-existing event stays old even if the target is sampled
                // only after the next action. Reject overlapping health windows.
                let ready = !*follow_up || before || target_sample(event, v)?;
                last = event.clone();
                ready
            }
            _ => return Err("INVALID_EXPECTATION".into()),
        };
        Ok((matched, last))
    }

    async fn independent(&mut self, p: &Player, g: u64, ms: u64) -> Outcome {
        let mut last = Value::Null;
        let mut delay = 50;
        let mut evidence = serde_json::Map::new();
        let work = async {
            loop {
                let mut sample = self.paper_sample(p, g, false).await?;
                if sample["matched"] == true {
                    return Ok(sample);
                }
                last = sample["observed"].take();
                for key in ["storage", "clientBlocks", "slots"] {
                    if let Some(value) = sample.get_mut(key) {
                        evidence.insert(key.to_owned(), value.take());
                    }
                }
                tokio::time::sleep(Duration::from_millis(delay)).await;
                delay = (delay * 2).min(250);
            }
        };
        match tokio::time::timeout(Duration::from_millis(ms), work).await {
            Ok(result) => result,
            Err(_) => {
                let mut v = json!({"ok":false,"error":"TIMEOUT","observed":last,"matched":false,"source":"paper"});
                v.as_object_mut().unwrap().extend(evidence);
                Err(Fault(v))
            }
        }
    }

    pub async fn wait(mut self, p: &Player, g: u64, timeout: u64, since: u64) -> Outcome {
        if let Self::Ticks {
            source: Clock::Paper,
            count,
        } = self
        {
            return crate::observer::ticks(p, g, count, timeout).await;
        }
        if let Self::NextWorld { name } = &self {
            // BungeeCord can reset three times before the first pose. Track
            // distinct playable worlds instead of counting reset packets.
            let result = p
                .until(Duration::from_millis(timeout), |s| {
                    if s.generation == g {
                        s.check(g)?;
                        return Ok(None);
                    }
                    if s.previous_world != Some(g) {
                        return Err("SESSION_CHANGED");
                    }
                    if !s.ready() {
                        return Ok(None);
                    }
                    if name.as_deref().is_some_and(|wanted| {
                        wanted != s.dimension
                            && Some(wanted) != s.dimension.strip_prefix("minecraft:")
                    }) {
                        return Err("WRONG_DIMENSION");
                    }
                    Ok(Some(
                        json!({"matched":true,"observed":s.dimension,"source":"serverPacket",
                    "cursor":s.seq,"marker":s.marker()}),
                    ))
                })
                .await?;
            return Ok(result);
        }
        if self.paper() {
            return self.independent(p, g, timeout).await;
        }
        let start = p.state().tick;
        let mut last = Value::Null;
        let result = p
            .until(Duration::from_millis(timeout), |s| {
                s.check(g)?;
                let (matches, value, source) = self.sample(s, &p.db, since, start)?;
                if matches {
                    let mut out = json!({"matched":true,"source":source,"cursor":s.seq});
                    out["marker"] = s.marker();
                    if matches!(self, Self::Entity { .. })
                        && let Some(e) = value.as_i64().and_then(|id| s.entities.get(&(id as i32)))
                    {
                        out["uuid"] = json!(e.uuid);
                        out["at"] = json!(e.at);
                    }
                    out["observed"] = value;
                    if self.has_ref() && s.inventory.view_ready() {
                        out["ref"] = crate::action::reference(s).into();
                    }
                    return Ok(Some(out));
                }
                last = value;
                Ok(None)
            })
            .await;
        match result {
            Err("TIMEOUT") => Err(Fault(
                json!({"ok":false,"error":"TIMEOUT","observed":last,"matched":false}),
            )),
            other => Ok(other?),
        }
    }

    pub fn has_ref(&self) -> bool {
        matches!(
            self,
            Self::Menu { .. }
                | Self::Slot { .. }
                | Self::Cursor { .. }
                | Self::Offer { .. }
                | Self::Inventory { .. }
        )
    }
}

pub fn timeout(ms: Option<u64>) -> Outcome<u64> {
    let ms = ms.unwrap_or(3500);
    if !(50..=10000).contains(&ms) {
        return Err("INVALID_TIMEOUT".into());
    }
    Ok(ms)
}

fn target_sample(event: &Value, snapshot: &Value) -> Outcome<bool> {
    let next = &event["followUp"];
    if next.as_object().is_some_and(|o| o.is_empty()) {
        return Ok(false);
    }
    match next["error"].as_str() {
        Some("AMBIGUOUS_EVENT" | "TARGET_CHANGED") => {
            return Err(Fault(
                json!({"ok":false,"error":next["error"],"source":"paper",
                "tick":snapshot["tick"],"observed":event}),
            ));
        }
        None if next.get("error").is_none() => (),
        _ => return Err("INVALID_OBSERVATION".into()),
    }
    let valid_time = matches!(
        (event["tick"].as_u64(), next["tick"].as_u64(), snapshot["tick"].as_u64()),
        (Some(t),Some(after),Some(now)) if t < after && after <= now
    );
    if !valid_time
        || !next["health"].as_f64().is_some_and(|n| n >= 0.)
        || !next["gameMode"].is_string()
    {
        return Err("INVALID_OBSERVATION".into());
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    static DB: std::sync::LazyLock<Registry> =
        std::sync::LazyLock::new(|| Registry::load("26.3").unwrap());
    #[test]
    fn lost_window_is_not_a_confirmed_close() {
        let cfg = serde_json::from_value(json!({"host":"127.0.0.1","auth":"offline",
            "version":"26.3","players":["Alice"]}))
        .unwrap();
        let packet = |s: &mut State, key, data: &[u8]| {
            let mut playing = true;
            crate::play::handle(
                &DB,
                s,
                &mut playing,
                key,
                &mut crate::wire::Input(data),
                &mut Vec::new(),
                &cfg,
            )
            .unwrap();
        };
        let mut s = State::new(&DB, 0, 1);
        s.inventory.closing = Some(crate::inventory::Window {
            id: 7,
            ..Default::default()
        });
        let sample = |s: &State| Expect::Closed.sample(s, &DB, 0, 0).unwrap();
        assert_eq!(sample(&s).2, "predicted");
        // Even a full refresh of the player's own slots cannot establish
        // which menu is active. The server may still have window 7.
        packet(&mut s, "container_close", &[7, 1]);
        assert_eq!(s.stats.inventory_errors, 1);
        assert!(!s.inventory.confirmed_closed());
        assert!(!sample(&s).0);
        let mut slots = vec![0, 0, 46];
        slots.extend([0; 47]);
        packet(&mut s, "container_set_content", &slots);
        assert!(s.inventory.settled());
        assert!(!s.inventory.view_ready());
        assert!(!sample(&s).0);
        let n = s.inventory.changes;
        let closed = json!({"view":"CRAFTING"});
        s.inventory.confirm_view(n - 1, &closed);
        assert!(!sample(&s).0);
        s.inventory.confirm_view(n, &closed);
        assert!(s.inventory.view_ready());
        assert!(s.inventory.confirmed_closed() && sample(&s).0);
        packet(&mut s, "open_screen", &[3]);
        assert!(!sample(&s).0);
        // A later valid open and matching close restore the client view
        // even without an observer.
        packet(&mut s, "open_screen", &[3, 0, 8, 0, 1, b'X']);
        assert_eq!(s.inventory.menu.as_ref().unwrap().id, 3);
        packet(&mut s, "container_close", &[3]);
        assert!(s.inventory.confirmed_closed() && sample(&s).0);
    }
    #[test]
    fn material_and_state_conditions_share_a_snapshot() {
        let mut check: Expect = serde_json::from_value(json!({"op":"paper_all","checks":[
            {"op":"paper_block","at":[0,0,0],"expected":"stone_button"},
            {"op":"paper_block","at":[1,0,0],"expected":"stone_button[powered=true,*]","sync":true}
        ]}))
        .unwrap();
        check.validate(true, &DB).unwrap();
        assert_eq!(check.selection().1, 16);
        let mut data = json!({"blocks":["minecraft:stone_button","minecraft:stone_button"],
            "states":["minecraft:stone_button[powered=true]","minecraft:stone_button[powered=false]"]});
        assert!(!check.evaluate(&DB, "me", &data, true).unwrap().0);
        data["states"][1] = "minecraft:stone_button[face=floor,powered=true]".into();
        assert!(check.evaluate(&DB, "me", &data, false).unwrap().0);
        assert!(!block_valid(&DB, "stone_button[powered=3,*]"));
    }
    #[test]
    fn cursor_is_selected_once_and_matched_independently() {
        let mut check: Expect = serde_json::from_value(json!({"op":"paper_all","checks":[
            {"op":"paper_slot","slot":"cursor","item":"stick","count":3},
            {"op":"paper_slot","slot":36,"item":"empty"}
        ]}))
        .unwrap();
        check.validate(true, &DB).unwrap();
        assert_eq!(
            check.selection(),
            (vec![], 1, vec![Slot::Cursor, Slot::Player(36)])
        );
        let mut data = json!({"slots":{"cursor":{"name":"minecraft:stick","count":3},"36":{"name":"empty","count":0}}});
        assert!(check.evaluate(&DB, "me", &data, false).unwrap().0);
        data["slots"]["cursor"]["count"] = 2.into();
        assert!(!check.evaluate(&DB, "me", &data, false).unwrap().0);
        assert!(serde_json::from_value::<Slot>(json!("36")).is_err());
        assert!(!Slot::Player(46).valid());
    }

    #[test]
    fn exact_player_slot_predicates_use_the_same_tick() {
        let mut check:Expect=serde_json::from_value(json!({"op":"paper_all","checks":[
            {"op":"paper_slot","slot":5,"item":"iron_helmet","count":1,"enchantments":{"minecraft:protection":1}},
            {"op":"paper_slot","slot":45,"item":"empty"}
        ]})).unwrap();
        check.validate(true, &DB).unwrap();
        assert_eq!(
            check.selection(),
            (vec![], 1, vec![Slot::Player(5), Slot::Player(45)])
        );
        let mut data = json!({"slots":{"5":{"name":"minecraft:iron_helmet","count":1,"enchantments":{"minecraft:protection":1}},"45":{"name":"empty","count":0}}});
        assert!(check.evaluate(&DB, "me", &data, false).unwrap().0);
        data["slots"]["5"]["enchantments"]["minecraft:unbreaking"] = 2.into();
        assert!(!check.evaluate(&DB, "me", &data, false).unwrap().0);
        data["slots"]["5"]["truncated"] = true.into();
        assert_eq!(
            check.evaluate(&DB, "me", &data, true).unwrap_err().0["error"],
            "INCOMPLETE_SLOT"
        );
        data["slots"]["5"] = Value::Null;
        assert!(check.evaluate(&DB, "me", &data, false).is_err());
    }
    fn group() -> Expect {
        serde_json::from_value(json!({"op":"paper_all","checks":[
            {"op":"paper_block","at":[0,0,0],"expected":"stone"},
            {"op":"paper_event","action":"click","target":"4:LEFT","cancelled":true},
            {"op":"paper_inventory","item":"stick","count":4},
            {"op":"paper_block","at":[1,0,0],"expected":"air"},
            {"op":"paper_plugin","plugin":"Shop"}
        ]}))
        .unwrap()
    }

    fn read(cursor: u64, count: u64) -> Value {
        json!({"generation":"server","eventCursor":cursor,"droppedThrough":0,
            "events":[{"seq":cursor,"action":"click","target":"4:LEFT","cancelled":true}],
            "inventory":{"minecraft:stick":count}, "plugins":{"Shop":{"enabled":true}},
            "blocks":["minecraft:stone","minecraft:air"]})
    }

    #[test]
    fn opt_in_threshold_preserves_exact_quantity_checks() {
        let mut exact: Expect =
            serde_json::from_value(json!({"op":"paper_inventory","item":"stick","count":4}))
                .unwrap();
        let mut minimum: Expect = serde_json::from_value(
            json!({"op":"paper_inventory","item":"stick","count":4,"atLeast":true}),
        )
        .unwrap();
        for n in [0, 3, 4, 5, 15] {
            let inventory = read(0, n);
            assert_eq!(
                exact.evaluate(&DB, "me", &inventory, false).unwrap().0,
                n == 4
            );
            assert_eq!(
                minimum.evaluate(&DB, "me", &inventory, false).unwrap().0,
                n >= 4
            );
        }
        let never: Expect = serde_json::from_value(
            json!({"op":"inventory","item":"stick","count":0,"atLeast":true}),
        )
        .unwrap();
        assert!(never.validate(false, &DB).is_err());
    }
    #[test]
    fn exact_attack_does_not_match_neighbours_sweeps_or_duplicate_events() {
        let uuid = uuid::Uuid::from_u128(123);
        let mut check: Expect =
            serde_json::from_value(json!({"op":"paper_event","action":"attack"})).unwrap();
        check.bind_attack(&mut Some(uuid)).unwrap();
        let other = uuid::Uuid::from_u128(456);
        assert!(check.bind_attack(&mut Some(other)).is_err());
        let mut data = read(9, 0);
        data["extended"] = true.into();
        data["uuid"] = json!(other);
        assert!(!check.evaluate(&DB, "me", &data, true).unwrap().0);
        data["eventCursor"] = 15.into();
        let hit = |id, target, cause| json!({"action":"attack","pair":id,"seq":id,"attacker":other,"victim":target,"target":target,"cause":cause});
        data["events"] = json!([
            hit(10, other, "ENTITY_ATTACK"),
            hit(11, uuid, "ENTITY_SWEEP_ATTACK")
        ]);
        assert!(!check.evaluate(&DB, "me", &data, false).unwrap().0);
        data["events"]
            .as_array_mut()
            .unwrap()
            .push(hit(12, uuid, "ENTITY_ATTACK"));
        assert_eq!(
            check.evaluate(&DB, "me", &data, false).unwrap().1["pair"],
            12
        );
        data["events"]
            .as_array_mut()
            .unwrap()
            .push(hit(13, uuid, "ENTITY_ATTACK"));
        assert_eq!(
            check.evaluate(&DB, "me", &data, false).unwrap_err().0["error"],
            "AMBIGUOUS_EVENT"
        );
    }
    #[test]
    fn follow_up_must_be_later_and_unambiguous() {
        let mut event = json!({"tick":10,"followUp":{}});
        let data = json!({"tick":12});
        assert!(!target_sample(&event, &data).unwrap());
        for tick in [9, 10, 11, 12, 13] {
            event["followUp"] = json!({"tick":tick,"health":17.5,"gameMode":"SURVIVAL"});
            assert_eq!(
                target_sample(&event, &data).is_ok(),
                matches!(tick, 11 | 12)
            );
        }
        for error in ["AMBIGUOUS_EVENT", "TARGET_CHANGED"] {
            event["followUp"] = json!({"error":error});
            assert_eq!(target_sample(&event, &data).unwrap_err().0["error"], error);
        }
        let mut check: Expect =
            serde_json::from_value(json!({"op":"paper_event","action":"damage","followUp":true}))
                .unwrap();
        check.validate(true, &DB).unwrap();
        let mut state = read(3, 0);
        assert_eq!(
            check.evaluate(&DB, "me", &state, true).unwrap_err().0["error"],
            "OBSERVER_UPGRADE_REQUIRED"
        );
        state["followUp"] = true.into();
        assert!(!check.evaluate(&DB, "me", &state, true).unwrap().0);
        state["tick"] = 12.into();
        state["eventCursor"] = 4.into();
        state["events"] = json!([{"seq":4,"tick":11,"action":"damage","followUp":{}}]);
        assert!(!check.evaluate(&DB, "me", &state, false).unwrap().0);
        assert!(check.evaluate(&DB, "me", &state, true).unwrap().0);
        state["events"][0]["followUp"] = json!({"tick":12,"health":19.0,"gameMode":"SURVIVAL"});
        assert!(check.evaluate(&DB, "me", &state, false).unwrap().0);
    }

    #[test]
    fn one_snapshot_and_a_strict_event_boundary() {
        let mut check = group();
        assert!(check.validate(false, &DB).is_err());
        check.validate(true, &DB).unwrap();
        assert_eq!(check.selection(), (vec![[0, 0, 0], [1, 0, 0]], 3, vec![]));
        assert!(!check.evaluate(&DB, "me", &read(10, 0), true).unwrap().0);
        assert_eq!(check.selection().1, 11);
        assert!(!check.evaluate(&DB, "me", &read(10, 4), false).unwrap().0);
        assert!(!check.evaluate(&DB, "me", &read(11, 0), false).unwrap().0);
        let (ok, observed) = check.evaluate(&DB, "me", &read(11, 4), false).unwrap();
        assert!(ok);
        assert_eq!(observed[1]["seq"], 11);
        assert_eq!(observed[2], 4);
        assert_eq!(observed[3], "minecraft:air");
        assert_eq!(
            check.evaluate(&DB, "me", &read(11, 0), true).unwrap_err().0["error"],
            "EVENT_ALREADY_MATCHED"
        );
        assert_eq!(
            check
                .evaluate(&DB, "other", &read(11, 4), false)
                .unwrap_err()
                .0["error"],
            "STALE_MARKER"
        );
        let mut lost = read(12, 4);
        lost["droppedThrough"] = 11.into();
        assert_eq!(
            check.evaluate(&DB, "me", &lost, false).unwrap_err().0["error"],
            "EVENT_GAP"
        );
        lost["blocks"][0] = Value::Null;
        assert_eq!(
            group().evaluate(&DB, "me", &lost, true).unwrap_err().0["error"],
            "BLOCK_NOT_OBSERVED"
        );
    }

    #[test]
    fn server_clock_requires_an_observer_and_is_not_a_state_assertion() {
        let server = json!({"op":"ticks","source":"paper","count":1});
        let clock: Expect = serde_json::from_value(server.clone()).unwrap();
        assert!(clock.validate(false, &DB).is_err());
        clock.validate(true, &DB).unwrap();
        let client: Expect = serde_json::from_value(json!({"op":"ticks","count":1})).unwrap();
        client.validate(false, &DB).unwrap();
        let group: Expect =
            serde_json::from_value(json!({"op":"paper_all","checks":[server,server]})).unwrap();
        assert!(group.validate(true, &DB).is_err());
    }

    #[test]
    fn reject_empty_large_nested_or_mixed_groups() {
        let paper = json!({"op":"paper_inventory","item":"stick","count":1});
        let nested = json!({"op":"paper_all","checks":[paper,paper]});
        for checks in [
            vec![],
            vec![paper.clone()],
            vec![paper.clone(); 9],
            vec![paper.clone(), nested],
            vec![paper, json!({"op":"closed"})],
        ] {
            let check: Expect =
                serde_json::from_value(json!({"op":"paper_all","checks":checks})).unwrap();
            assert!(check.validate(true, &DB).is_err());
        }
    }
}

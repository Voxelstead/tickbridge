//! Wait on actual state transitions. A cursor can prove a new event, while
//! a matching state alone cannot establish that the last action caused it.
use crate::{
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
    },
    PaperInventory {
        item: String,
        count: usize,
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

pub fn name_valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && name
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

impl Expect {
    pub fn validate(&self, observer: bool) -> Outcome<()> {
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
            Self::Inventory { item, count } | Self::PaperInventory { item, count } => {
                name_valid(item) && *count <= 100000
            }
            Self::Block { at, expected } | Self::PaperBlock { at, expected } => {
                valid(*at) && name_valid(expected)
            }
            Self::PaperPosition { at, radius } => {
                at.iter().all(|v| v.abs() < 30000000.)
                    && (0.001..=8.).contains(&radius.unwrap_or(0.25))
            }
            Self::PaperPlugin { plugin, .. } => text(plugin),
            Self::PaperEvent {
                since,
                action,
                target,
                ..
            } => {
                since
                    .as_ref()
                    .is_none_or(|m| text(&m.session) && text(&m.generation))
                    && name_valid(action)
                    && target.as_deref().is_none_or(text)
            }
            Self::PaperAll { checks } => {
                (2..=8).contains(&checks.len())
                    && checks.iter().all(|c| {
                        !matches!(c, Self::PaperAll { .. })
                            && c.paper()
                            && c.validate(observer).is_ok()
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
            Self::Inventory { item, count } => {
                let inv = &s.inventory.player;
                if !inv.synced {
                    return Ok((false, Value::Null, client));
                }
                let n = inv.count(db, item);
                (n == *count, n.into(), client)
            }
            Self::Block { at, expected } => {
                let block = s.world.get(*at).and_then(|id| db.block(id));
                (
                    block.is_some_and(|b| b.name == *expected),
                    json!(block.map(|b| &b.name)),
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
                if !w.synced || inv.pending_click {
                    return Ok((false, Value::Null, client));
                }
                let stack = if let Self::Slot { slot, .. } = self {
                    let Some(v) = w.slots.get(*slot) else {
                        return Ok((false, Value::Null, client));
                    };
                    v
                } else {
                    &inv.cursor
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
                    s.inventory.active().synced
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
                let Some(w) = inv.menu.as_ref().filter(|w| {
                    w.synced && !inv.pending_click && title.as_ref().is_none_or(|t| t == &w.title)
                }) else {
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
                s.inventory.menu.is_none(),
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
                | Self::PaperPlugin { .. }
                | Self::PaperEvent { .. }
                | Self::PaperAll { .. }
        )
    }

    fn checks(&self) -> &[Self] {
        match self {
            Self::PaperAll { checks } => checks,
            single => std::slice::from_ref(single),
        }
    }

    // One nonce and tick for the entire predicate. An unarmed event only
    // needs the cursor on the first read, never the history preceding it.
    fn selection(&self) -> (Vec<Pos>, u8) {
        let mut blocks = Vec::new();
        let mut mask = 0;
        for check in self.checks() {
            match check {
                Self::PaperBlock { at, .. } => blocks.push(*at),
                Self::PaperInventory { .. } => mask |= 1,
                Self::PaperPlugin { .. } => mask |= 2,
                Self::PaperEvent { since: Some(_), .. } => mask |= 8,
                _ => {}
            }
        }
        (blocks, mask)
    }

    async fn paper_sample(&mut self, p: &Player, g: u64, before: bool) -> Outcome {
        let (blocks, mask) = self.selection();
        let v = crate::observer::read(p, g, &blocks, mask).await?;
        let session = {
            let s = p.state();
            s.check(g)?;
            s.session.clone()
        };
        let (matched, observed) = self.evaluate(&session, &v, before)?;
        Ok(
            json!({"source":"paper","tick":v["tick"],"observed":observed,"matched":matched,
            "paperMarker":{"generation":v["generation"],"session":session,"after":v["eventCursor"]}}),
        )
    }

    fn evaluate(&mut self, session: &str, v: &Value, before: bool) -> Outcome<(bool, Value)> {
        let Self::PaperAll { checks } = self else {
            return self.check_one(session, v, 0, before);
        };
        let mut block = 0;
        let mut observed = Vec::with_capacity(checks.len());
        let mut matched = true;
        let mut old_event = false;
        for check in checks {
            let (ok, value) = check.check_one(session, v, block, before)?;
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
            Self::PaperInventory { item, count } => {
                last = v["inventory"][format!("minecraft:{item}")]
                    .as_u64()
                    .unwrap_or(0)
                    .into();
                last == *count
            }
            Self::PaperPlugin { plugin, enabled } => {
                last = v["plugins"][plugin.as_str()]["enabled"].clone();
                last == enabled.unwrap_or(true)
            }
            Self::PaperBlock { expected, .. } => {
                last = v["blocks"][block].clone();
                if before && last.is_null() {
                    return Err("BLOCK_NOT_OBSERVED".into());
                }
                last == format!("minecraft:{expected}")
            }
            Self::PaperEvent {
                since,
                action,
                target,
                cancelled,
            } => {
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
                let hit = v["events"].as_array().and_then(|events| {
                    events.iter().find(|e| {
                        e["seq"]
                            .as_u64()
                            .is_some_and(|n| n > since.after && n <= cursor)
                            && e["action"] == *action
                            && target.as_ref().is_none_or(|v| e["target"] == *v)
                            && cancelled.is_none_or(|v| e["cancelled"] == v)
                    })
                });
                last = hit.cloned().unwrap_or(Value::Null);
                hit.is_some()
            }
            _ => return Err("INVALID_EXPECTATION".into()),
        };
        Ok((matched, last))
    }

    async fn independent(&mut self, p: &Player, g: u64, ms: u64) -> Outcome {
        let mut last = Value::Null;
        let mut delay = 50;
        let work = async {
            loop {
                let mut sample = self.paper_sample(p, g, false).await?;
                if sample["matched"] == true {
                    return Ok(sample);
                }
                last = sample["observed"].take();
                tokio::time::sleep(Duration::from_millis(delay)).await;
                delay = (delay * 2).min(250);
            }
        };
        match tokio::time::timeout(Duration::from_millis(ms), work).await {
            Ok(result) => result,
            Err(_) => Err(Fault(
                json!({"ok":false,"error":"TIMEOUT","observed":last,"matched":false,"source":"paper"}),
            )),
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
        let result=p.until(Duration::from_millis(timeout),|s|{
            s.check(g)?;
            let (matches,value,source)=self.sample(s,&p.db,since,start)?;
            if matches{
                let mut out=json!({"matched":true,"observed":value,"source":source,"cursor":s.seq,"marker":s.marker()});
                if matches!(self,Self::Entity{..}) && let Some(e)=value.as_i64().and_then(|id|s.entities.get(&(id as i32))){
                    out["uuid"]=json!(e.uuid);
                    out["at"]=json!(e.at);
                }
                if self.has_ref() && s.inventory.active().synced && !s.inventory.pending_click {
                    out["ref"]=crate::action::reference(s).into();
                }
                return Ok(Some(out));
            }
            last=value;
            Ok(None)
        }).await;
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

#[cfg(test)]
mod tests {
    use super::*;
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
    fn one_snapshot_and_a_strict_event_boundary() {
        let mut check = group();
        assert!(check.validate(false).is_err());
        check.validate(true).unwrap();
        assert_eq!(check.selection(), (vec![[0, 0, 0], [1, 0, 0]], 3));
        assert!(!check.evaluate("me", &read(10, 0), true).unwrap().0);
        assert_eq!(check.selection().1, 11);
        assert!(!check.evaluate("me", &read(10, 4), false).unwrap().0);
        assert!(!check.evaluate("me", &read(11, 0), false).unwrap().0);
        let (ok, observed) = check.evaluate("me", &read(11, 4), false).unwrap();
        assert!(ok);
        assert_eq!(observed[1]["seq"], 11);
        assert_eq!(observed[2], 4);
        assert_eq!(observed[3], "minecraft:air");
        assert_eq!(
            check.evaluate("me", &read(11, 0), true).unwrap_err().0["error"],
            "EVENT_ALREADY_MATCHED"
        );
        assert_eq!(
            check.evaluate("other", &read(11, 4), false).unwrap_err().0["error"],
            "STALE_MARKER"
        );
        let mut lost = read(12, 4);
        lost["droppedThrough"] = 11.into();
        assert_eq!(
            check.evaluate("me", &lost, false).unwrap_err().0["error"],
            "EVENT_GAP"
        );
        lost["blocks"][0] = Value::Null;
        assert_eq!(
            group().evaluate("me", &lost, true).unwrap_err().0["error"],
            "BLOCK_NOT_OBSERVED"
        );
    }

    #[test]
    fn server_clock_requires_an_observer_and_is_not_a_state_assertion() {
        let server = json!({"op":"ticks","source":"paper","count":1});
        let clock: Expect = serde_json::from_value(server.clone()).unwrap();
        assert!(clock.validate(false).is_err());
        clock.validate(true).unwrap();
        let client: Expect = serde_json::from_value(json!({"op":"ticks","count":1})).unwrap();
        client.validate(false).unwrap();
        let group: Expect =
            serde_json::from_value(json!({"op":"paper_all","checks":[server,server]})).unwrap();
        assert!(group.validate(true).is_err());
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
            assert!(check.validate(true).is_err());
        }
    }
}

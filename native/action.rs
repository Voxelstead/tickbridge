use crate::{
    config::Config,
    expect::{Expect, name_valid, timeout},
    navigation::{self, Direction, center, distance, valid},
    server::{Fault, Outcome},
    state::{Guard, Player, State},
    wire::{text, var},
    world::Pos,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Down,
    Up,
    North,
    South,
    West,
    East,
}
#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Button {
    Left,
    Right,
    ShiftLeft,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Jump,
    Walk {
        direction: Direction,
        ms: u16,
    },
    Goto {
        at: navigation::Waypoint,
        radius: Option<u8>,
    },
    Look {
        at: Pos,
    },
    Chat {
        text: String,
    },
    Command {
        text: String,
    },
    Hotbar {
        slot: u8,
    },
    Use {
        expected: String,
    },
    Activate {
        at: Pos,
        expected: String,
    },
    Place {
        at: Pos,
        item: String,
        against: Option<Side>,
    },
    Dig {
        at: Pos,
        expected: String,
        ms: Option<u16>,
    },
    Interact {
        #[serde(rename = "entityId")]
        entity_id: Option<i32>,
        uuid: Option<uuid::Uuid>,
        expected: String,
    },
    Attack {
        #[serde(rename = "entityId")]
        entity_id: Option<i32>,
        uuid: Option<uuid::Uuid>,
        expected: String,
    },
    Click {
        r#ref: String,
        slot: Option<u16>,
        expected: String,
        button: Option<Button>,
    },
    Close {
        r#ref: String,
    },
    Trade {
        r#ref: String,
        index: u16,
    },
    Recipe {
        r#ref: String,
        id: Option<i32>,
        item: Option<String>,
    },
    Respawn,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Request {
    pub action: Action,
    pub expect: Option<Expect>,
    pub timeout_ms: Option<u64>,
    pub marker: Option<Value>,
}

fn location(b: &mut Vec<u8>, [x, y, z]: Pos) {
    let packed =
        (i64::from(x & 0x3ffffff) << 38) | (i64::from(z & 0x3ffffff) << 12) | i64::from(y & 4095);
    b.extend(packed.to_be_bytes());
}

impl Action {
    pub fn window_ref(&mut self) -> Option<&mut String> {
        match self {
            Self::Click { r#ref, .. }
            | Self::Trade { r#ref, .. }
            | Self::Close { r#ref }
            | Self::Recipe { r#ref, .. } => Some(r#ref),
            _ => None,
        }
    }

    pub fn validate(&self, cfg: &Config) -> Outcome<()> {
        use Action::*;
        let grant = match self {
            Jump | Walk { .. } | Goto { .. } | Look { .. } | Respawn => "move",
            Chat { .. } => "chat",
            Command { text } => {
                return if cfg.commands.contains(text) {
                    Ok(())
                } else {
                    Err("NOT_ALLOWED".into())
                };
            }
            Activate { .. } | Use { .. } | Interact { .. } => "interact",
            Attack { .. } => "combat",
            Hotbar { .. } | Click { .. } | Close { .. } | Trade { .. } => "inventory",
            Recipe { .. } => "craft",
            Place { .. } | Dig { .. } => "build",
        };
        if !cfg.granted(grant) {
            return Err("NOT_ALLOWED".into());
        }
        let ok = match self {
            Walk { ms, .. } => (50..=3000).contains(ms),
            Goto { at, radius } => at.valid() && radius.unwrap_or(1) <= 4,
            Look { at } => valid(*at),
            Chat { text } => {
                !text.trim().is_empty()
                    && !text.trim_start().starts_with('/')
                    && text.encode_utf16().count() <= 200
                    && !text.chars().any(|c| c.is_control() || c == '§')
            }
            Jump | Command { .. } | Close { .. } | Respawn => true,
            Hotbar { slot } => *slot < 9,
            Use { expected } => name_valid(expected),
            Interact {
                entity_id,
                expected,
                ..
            }
            | Attack {
                entity_id,
                expected,
                ..
            } => entity_id.is_none_or(|n| n >= 0) && name_valid(expected),
            Activate { at, expected } => valid(*at) && name_valid(expected),
            Place { at, item, .. } => valid(*at) && name_valid(item),
            Dig { at, expected, ms } => {
                valid(*at) && name_valid(expected) && ms.is_none_or(|v| (50..=5000).contains(&v))
            }
            Click {
                r#ref,
                slot,
                expected,
                ..
            } => slot.map_or(r#ref == "$menu", |n| n < 256) && name_valid(expected),
            Trade { index, .. } => *index < 256,
            Recipe { id, item, .. } => match (id, item) {
                (Some(n), None) => (0..=1_000_000).contains(n),
                (None, Some(name)) => name_valid(name),
                _ => false,
            },
        };
        if !ok {
            return Err("INVALID_ACTION".into());
        }
        Ok(())
    }

    pub async fn run(&self, p: &Player, g: u64) -> Outcome<()> {
        let db = &p.db;
        use Action::*;
        if p.state().flight.is_some() {
            return Err("LANDING".into());
        }
        match self {
            Jump => return navigation::jump(p, g).await,
            Walk { direction, ms } => return navigation::walk(p, g, *direction, *ms).await,
            Goto { at, radius } => return navigation::goto(p, g, *at, radius.unwrap_or(1)).await,
            Look { at } => return navigation::look(p, g, *at).await,
            _ => {}
        }
        let (packet, guard, finish) = {
            let mut s = p.state();
            s.check(g)?;
            let mut guard = Guard::None;
            let mut finish = None;
            let b = match self {
                Chat { text: msg } => {
                    guard = Guard::Message;
                    let mut b = db.play("chat")?;
                    text(&mut b, msg);
                    let now = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_err(|_| "CLOCK_ERROR")?
                        .as_millis() as i64;
                    b.extend(now.to_be_bytes());
                    b.extend([0; 13]); // salt, unsigned, offset 0, empty acknowledged set
                    if db.protocol >= 770 {
                        b.push(0)
                    } // checksum
                    b
                }
                Command { text: cmd } => {
                    guard = Guard::Message;
                    let mut b = db.play("chat_command")?;
                    text(&mut b, &cmd[1..]);
                    b
                }
                Hotbar { slot } => {
                    let mut b = db.play("set_carried_item")?;
                    b.extend(i16::from(*slot).to_be_bytes());
                    guard = Guard::Select(s.inventory.changes, *slot as usize);
                    b
                }
                Use { expected } => {
                    check_hand(p, &s, expected)?;
                    guard = Guard::Inventory(s.inventory.changes);
                    let mut b = db.play("use_item")?;
                    b.push(0);
                    var(&mut b, next(&mut s)?);
                    if db.protocol >= 767 {
                        for value in s.rotation {
                            b.extend(value.to_be_bytes())
                        }
                    }
                    b
                }
                Activate { at, expected } | Dig { at, expected, .. } => {
                    let id = check_block(p, &s, *at, expected)?;
                    guard = Guard::Block(*at, id, s.teleport);
                    if let Dig { ms, .. } = self {
                        if s.mode != 1 {
                            let ms = ms.ok_or("DIG_DURATION_REQUIRED")?;
                            finish = Some((ms, *at, id, s.teleport));
                        }
                        dig(p, *at, 0, next(&mut s)?)?
                    } else {
                        on_block(p, *at, 1, next(&mut s)?)?
                    }
                }
                Place { at, item, against } => {
                    check_hand(p, &s, item)?;
                    let (axis, offset, face) = match against.as_ref().unwrap_or(&Side::Down) {
                        Side::Down => (1, -1, 1),
                        Side::Up => (1, 1, 0),
                        Side::North => (2, -1, 3),
                        Side::South => (2, 1, 2),
                        Side::West => (0, -1, 5),
                        Side::East => (0, 1, 4),
                    };
                    let mut support = *at;
                    support[axis] += offset;
                    if !s
                        .world
                        .get(support)
                        .and_then(|id| db.block(id))
                        .is_some_and(|b| b.safe)
                    {
                        return Err("UNSAFE_SUPPORT".into());
                    }
                    guard = Guard::Place {
                        at: *at,
                        id: check_block(p, &s, *at, "air")?,
                        support,
                        under: s.world.get(support).ok_or("UNLOADED")?,
                        inventory: s.inventory.changes,
                        teleport: s.teleport,
                    };
                    on_block(p, support, face, next(&mut s)?)?
                }
                Attack {
                    entity_id,
                    uuid,
                    expected,
                }
                | Interact {
                    entity_id,
                    uuid,
                    expected,
                } => {
                    let pos = s.position.ok_or("NOT_CONNECTED")?;
                    let fits = |e: &crate::state::Entity| {
                        db.entities[e.kind] == *expected
                            && uuid.is_none_or(|id| e.uuid == id)
                            && distance(e.at, pos) <= 3.0
                    };
                    let (id, e) = if let Some(id) = entity_id {
                        (id, s.entities.get(id).ok_or("UNKNOWN_ENTITY")?)
                    } else {
                        let mut candidates = s.entities.iter().filter(|(_, e)| fits(e));
                        let hit = candidates.next().ok_or("UNKNOWN_ENTITY")?;
                        if candidates.next().is_some() || s.stats.truncated {
                            return Err("AMBIGUOUS_ENTITY".into());
                        }
                        hit
                    };
                    if !fits(e) {
                        return Err("ENTITY_MISMATCH_OR_OUT_OF_REACH".into());
                    }
                    guard = Guard::Entity(*id, e.uuid, s.teleport);
                    let attack = matches!(self, Attack { .. });
                    let mut b = db.play(if db.protocol >= 775 && attack {
                        "attack"
                    } else {
                        "interact"
                    })?;
                    var(&mut b, *id);
                    if db.protocol < 775 {
                        if attack {
                            b.extend([1, 0])
                        } else {
                            b.extend([0, 0, 0])
                        }
                    } else if !attack {
                        b.extend([0, 0, 0])
                    }
                    b
                }
                Click {
                    r#ref,
                    slot,
                    expected,
                    button,
                } => {
                    check_ref(&s, r#ref)?;
                    let w = s.inventory.active();
                    let slot = slot.ok_or("SLOT_REQUIRED")?;
                    let item = w.slots.get(slot as usize).ok_or("INVALID_SLOT")?;
                    if item.as_ref().map_or("empty", |v| db.items[v.id].as_str()) != expected {
                        return Err("ITEM_MISMATCH".into());
                    }
                    guard = Guard::Click(s.inventory.changes);
                    let mut b = db.play("container_click")?;
                    w.write_id(&mut b, db);
                    var(&mut b, w.revision);
                    b.extend(slot.to_be_bytes());
                    b.extend(match button {
                        Some(Button::Right) => [1, 0],
                        Some(Button::ShiftLeft) => [0, 1],
                        _ => [0, 0],
                    });
                    // No speculative slot hashes. Accept the server's reconciliation.
                    b.extend([0, 0]);
                    b
                }
                Close { r#ref } | Trade { r#ref, .. } | Recipe { r#ref, .. } => {
                    check_ref(&s, r#ref)?;
                    let w = s.inventory.active();
                    guard = Guard::Inventory(s.inventory.changes);
                    match self {
                        Trade { index, .. } if w.kind == "merchant" => {
                            let offer = s
                                .inventory
                                .offers
                                .as_ref()
                                .and_then(|list| list.get(usize::from(*index)))
                                .ok_or("UNKNOWN_OFFER")?;
                            if offer["disabled"] != false {
                                return Err("OFFER_DISABLED".into());
                            }
                            let mut b = db.play("select_trade")?;
                            var(&mut b, i32::from(*index));
                            b
                        }
                        Recipe { id, item, .. } if w.id == 0 || w.kind == "crafting" => {
                            let id = s.book.select(db, *id, item.as_deref(), w.id == 0)?;
                            guard = Guard::Recipe(s.inventory.changes, s.book.revision, id);
                            let mut b = db.play("place_recipe")?;
                            w.write_id(&mut b, db);
                            s.book.write_id(&mut b, id);
                            b.push(0);
                            b
                        }
                        Close { .. } if w.id != 0 => {
                            guard = Guard::Close(s.inventory.changes);
                            let mut b = db.play("container_close")?;
                            w.write_id(&mut b, db);
                            b
                        }
                        _ => return Err("WRONG_MENU".into()),
                    }
                }
                Respawn => {
                    if !s.health.is_some_and(|v| v.0 <= 0.) {
                        return Err("NOT_DEAD".into());
                    }
                    let mut b = db.play("client_command")?;
                    b.push(0);
                    b
                }
                _ => unreachable!(),
            };
            (b, guard, finish)
        };
        p.guarded(g, packet, guard).await?;
        if let Some((ms, at, id, teleport)) = finish {
            tokio::time::sleep(Duration::from_millis(ms.into())).await;
            let sequence = {
                let mut s = p.state();
                s.check(g)?;
                let current = s.world.get(at).ok_or("UNLOADED")?;
                if current != id {
                    if db.block(current).is_some_and(|b| b.air()) {
                        return Ok(());
                    }
                    return Err("TARGET_CHANGED".into());
                }
                next(&mut s)?
            };
            // 26.3 inserted CHANGE_DESTROY_DIRECTION before abort and stop.
            let stop = if p.db.protocol >= 777 { 3 } else { 2 };
            p.guarded(
                g,
                dig(p, at, stop, sequence)?,
                Guard::Block(at, id, teleport),
            )
            .await?;
        }
        Ok(())
    }
}

fn next(s: &mut State) -> Outcome<i32> {
    s.sequence = s.sequence.checked_add(1).ok_or("SEQUENCE_LIMIT")?;
    Ok(s.sequence)
}
fn dig(p: &Player, at: Pos, action: i32, sequence: i32) -> Outcome<Vec<u8>> {
    let mut b = p.db.play("player_action")?;
    var(&mut b, action);
    location(&mut b, at);
    b.push(1);
    var(&mut b, sequence);
    Ok(b)
}
fn on_block(p: &Player, at: Pos, face: i32, sequence: i32) -> Outcome<Vec<u8>> {
    let mut b = p.db.play("use_item_on")?;
    b.push(0);
    location(&mut b, at);
    var(&mut b, face);
    let mut hit = [0.5f32; 3];
    hit[[1, 2, 0][face as usize / 2]] = if face % 2 == 0 { 0. } else { 1. };
    for v in hit {
        b.extend(v.to_be_bytes())
    }
    b.push(0);
    if p.db.protocol >= 768 {
        b.push(0); // world border hit
    }
    var(&mut b, sequence);
    Ok(b)
}
fn check_block(p: &Player, s: &State, at: Pos, expected: &str) -> Outcome<u16> {
    let id = s.world.get(at).ok_or("UNLOADED")?;
    let mut eye = s.position.ok_or("NOT_CONNECTED")?;
    eye[1] += 1.62;
    if distance(eye, center(at)) > 4.5 {
        return Err("OUT_OF_REACH".into());
    }
    if !p.db.block(id).is_some_and(|b| b.name == expected) {
        return Err("BLOCK_MISMATCH".into());
    }
    Ok(id)
}
fn check_hand(p: &Player, s: &State, expected: &str) -> Outcome<()> {
    let inv = &s.inventory;
    let slot = 36 + inv.held.ok_or("UNKNOWN_HELD")?;
    if !inv.player.synced
        || inv
            .player
            .slots
            .get(slot)
            .and_then(|v| v.as_ref())
            .is_none_or(|v| p.db.items[v.id] != expected)
    {
        return Err("HELD_MISMATCH".into());
    }
    Ok(())
}

pub fn reference(s: &State) -> String {
    let w = s.inventory.active();
    format!(
        "{}.{}.{}.{}.{}",
        s.session, s.generation, w.id, w.revision, s.inventory.changes
    )
}
fn check_ref(s: &State, id: &str) -> Outcome<()> {
    if s.inventory.pending_click || !s.inventory.active().synced || reference(s) != id {
        return Err("STALE_WINDOW".into());
    }
    Ok(())
}

impl Request {
    pub fn validate(&self, cfg: &Config) -> Outcome<()> {
        self.action.validate(cfg)?;
        if let Some(expect) = &self.expect {
            expect.validate(cfg.observer)?
        }
        timeout(self.timeout_ms)?;
        Ok(())
    }

    pub async fn run(mut self, p: &Player) -> Outcome {
        let (mut g, since) = {
            let s = p.state();
            if !s.ready() {
                return Err("NOT_CONNECTED".into());
            }
            if self.marker.as_ref().is_some_and(|v| *v != s.marker()) {
                return Err("STALE_MARKER".into());
            }
            (s.generation, s.seq)
        };
        let since = if matches!(self.action, Action::Chat { .. } | Action::Command { .. }) {
            p.message_slot(g).await?
        } else {
            since
        };
        let already_matched = match &mut self.expect {
            Some(test) => {
                test.already_matched(p, g, timeout(self.timeout_ms)?)
                    .await?
            }
            None => false,
        };
        if let Err(mut e) = self.action.run(p, g).await {
            e.0["effect"] = json!({"status":"unconfirmed"});
            return Err(e);
        }
        let mut out = json!({"effect":{"status":"unconfirmed"},"after":since});
        // A disconnect or backend reconfiguration cannot satisfy respawn.
        let before = g;
        if matches!(self.action, Action::Respawn) {
            p.until(Duration::from_millis(timeout(self.timeout_ms)?), |s| {
                if s.generation > g + 1
                    || s.error.is_some()
                    || (s.generation == g + 1 && !s.respawned)
                {
                    return Err("SESSION_CHANGED");
                }
                Ok((s.generation == g + 1 && s.ready()).then_some(()))
            })
            .await
            .map_err(|error| {
                Fault(json!({"ok":false,"error":error,"effect":{"status":"unconfirmed"}}))
            })?;
            g += 1;
            out["respawn"] = true.into();
            out["effect"] = json!({"status":"observed","scope":"respawnPacket"});
        }
        if let Some(expect) = self.expect {
            let transition = matches!(expect, Expect::NextWorld { .. });
            let value = expect
                .wait(
                    p,
                    if transition { before } else { g },
                    timeout(self.timeout_ms)?,
                    since,
                )
                .await
                .map_err(|mut e| {
                    e.0["effect"] = out["effect"].clone();
                    e
                })?;
            if transition {
                g = value["marker"]["generation"]
                    .as_u64()
                    .ok_or("SESSION_CHANGED")?;
            }
            if already_matched {
                out["effect"]["alreadyMatched"] = true.into();
            } else if value["source"] == "paper" {
                out["effect"]["status"] = "serverObserved".into();
                out["effect"]["scope"] = "condition".into();
            } else if matches!(value["source"].as_str(), Some("client" | "serverPacket")) {
                out["effect"]["status"] = "observed".into();
                out["effect"]["scope"] = "condition".into();
            }
            out["condition"] = value;
        }
        let s = p.state();
        if s.check(g).is_err() {
            return Err(Fault(
                json!({"ok":false,"error":"SESSION_CHANGED","effect":{"status":"unconfirmed"}}),
            ));
        }
        out["marker"] = s.marker();
        out["position"] = json!(s.position);
        if s.estimated {
            out["positionSource"] = "predicted".into()
        }
        Ok(out)
    }
}

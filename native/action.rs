use crate::{
    aim::{self, Aim, Contact},
    config::Config,
    expect::{Expect, name_valid, timeout},
    navigation::{self, Direction, distance, valid},
    server::{Fault, Outcome},
    state::{Guard, Player, State},
    wire::{text, var},
    world::Pos,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
#[repr(u8)]
pub enum Side {
    Down,
    Up,
    North,
    South,
    West,
    East,
}
impl Side {
    pub(crate) fn offset(self) -> Pos {
        let n = self as u8;
        let mut delta = [0; 3];
        delta[[1, 2, 0][usize::from(n / 2)]] = 2 * i32::from(n % 2) - 1;
        delta
    }
    fn support(self, at: Pos) -> (Pos, u8) {
        let delta = self.offset();
        (std::array::from_fn(|i| at[i] + delta[i]), self as u8 ^ 1)
    }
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
        at: navigation::Destination,
        radius: Option<u8>,
    },
    Look {
        at: Pos,
        face: Option<Side>,
    },
    Chat {
        text: String,
    },
    Command {
        text: String,
    },
    Hotbar {
        slot: Option<u8>,
        item: Option<String>,
    },
    Use {
        expected: String,
    },
    Activate {
        at: Pos,
        #[serde(default)]
        aim: Aim,
        expected: String,
    },
    Place {
        at: Pos,
        #[serde(default)]
        aim: Aim,
        item: String,
        against: Option<Side>,
    },
    Dig {
        at: Pos,
        #[serde(default)]
        aim: Aim,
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

    pub fn validate(&self, cfg: &Config, p: &Player) -> Outcome<()> {
        let db = &p.db;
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
        let turn = matches!(
            self,
            Activate { aim: Aim::Auto, .. }
                | Dig { aim: Aim::Auto, .. }
                | Place {
                    aim: Aim::Auto | Aim::Edge,
                    ..
                }
        );
        if !cfg.granted(grant) || (turn && !cfg.granted("move")) {
            return Err("NOT_ALLOWED".into());
        }
        let ok = match self {
            Walk { ms, .. } => (50..=3000).contains(ms),
            Goto { at, radius } => at.resolve(p)?.valid() && radius.unwrap_or(1) <= 4,
            Look { at, .. } => valid(*at),
            Chat { text } => {
                !text.trim().is_empty()
                    && !text.trim_start().starts_with('/')
                    && text.encode_utf16().count() <= 200
                    && !text.chars().any(|c| c.is_control() || c == '§')
            }
            Jump | Command { .. } | Close { .. } | Respawn => true,
            Hotbar { slot, item } => {
                (slot.is_some() || item.is_some())
                    && slot.is_none_or(|n| n < 9)
                    && item.as_deref().is_none_or(name_valid)
            }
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
            Activate { at, expected, aim } => {
                *aim != Aim::Edge && valid(*at) && crate::expect::block_valid(db, expected)
            }
            Place {
                at,
                item,
                aim,
                against,
            } => {
                valid(*at)
                    && name_valid(item)
                    && (*aim != Aim::Edge
                        || matches!(
                            against,
                            Some(Side::North | Side::South | Side::East | Side::West)
                        ))
            }
            Dig {
                at,
                expected,
                ms,
                aim,
            } => {
                *aim != Aim::Edge
                    && valid(*at)
                    && crate::expect::block_valid(db, expected)
                    && ms.is_none_or(|v| (50..=5000).contains(&v))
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

    pub async fn run(&self, p: &Player, g: u64) -> Outcome<Option<Contact>> {
        let db = &p.db;
        use Action::*;
        if p.state().flight.is_some() {
            return Err("LANDING".into());
        }
        match self {
            Jump => return navigation::jump(p, g).await.map(|_| None),
            Walk { direction, ms } => {
                return navigation::walk(p, g, *direction, *ms).await.map(|_| None);
            }
            Goto { at, radius } => {
                return navigation::goto(p, g, at.resolve(p)?, radius.unwrap_or(1))
                    .await
                    .map(|_| None);
            }
            Look { at, face } => {
                let offset = face.map_or([0.; 3], |f| f.offset().map(|n| f64::from(n) * 0.5));
                return navigation::look(p, g, *at, offset).await.map(|_| None);
            }
            _ => {}
        }
        if let Place {
            at,
            item,
            against: Some(side),
            aim: Aim::Edge,
        } = self
        {
            let (support, _) = side.support(*at);
            {
                let s = p.state();
                s.check(g)?;
                check_hand(p, &s, item)?;
                check_block(p, &s, *at, "air")?;
            }
            navigation::edge(p, g, support, *at).await?;
        }
        let mut contact = None;
        let mut turn = None;
        let (packet, guard, finish) = {
            let mut s = p.state();
            s.check(g)?;
            let mut guard = Guard::None;
            let mut finish = None;
            let mut target = |s: &State, at, mode, face| -> Outcome<Contact> {
                let hit = aim::solve(s, db, at, mode, face)?;
                if matches!(mode, Aim::Auto | Aim::Edge) && hit.rotation != s.rotation {
                    turn = Some((hit.rotation, s.teleport));
                }
                contact = Some(hit);
                Ok(hit)
            };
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
                Hotbar { slot, item } => {
                    let selected = if let Some(name) = item {
                        if s.inventory.pending() {
                            return Err("STALE_WINDOW".into());
                        }
                        s.inventory.player.hotbar(db, name, *slot)?
                    } else {
                        slot.ok_or("SLOT_REQUIRED")?
                    };
                    let mut b = db.play("set_carried_item")?;
                    b.extend(i16::from(selected).to_be_bytes());
                    guard = Guard::Select(s.inventory.changes, usize::from(selected));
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
                Activate { at, expected, aim }
                | Dig {
                    at, expected, aim, ..
                } => {
                    let id = check_block(p, &s, *at, expected)?;
                    let hit = target(&s, *at, *aim, None)?;
                    guard = Guard::Block(*at, id, s.teleport, hit);
                    if let Dig { ms, .. } = self {
                        if s.mode != 1 {
                            let ms = ms.ok_or("DIG_DURATION_REQUIRED")?;
                            finish = Some((ms, *at, id, s.teleport, hit));
                        }
                        dig(p, *at, 0, hit.face, next(&mut s)?)?
                    } else {
                        on_block(p, *at, hit, next(&mut s)?)?
                    }
                }
                Place {
                    at,
                    item,
                    against,
                    aim,
                } => {
                    check_hand(p, &s, item)?;
                    let (support, face) = against.unwrap_or(Side::Down).support(*at);
                    if !s
                        .world
                        .get(support)
                        .and_then(|id| db.block(id))
                        .is_some_and(|b| b.safe)
                    {
                        return Err("UNSAFE_SUPPORT".into());
                    }
                    let hit = target(&s, support, *aim, Some(face))?;
                    guard = Guard::Place {
                        contact: hit,
                        at: *at,
                        id: check_block(p, &s, *at, "air")?,
                        support,
                        under: s.world.get(support).ok_or("UNLOADED")?,
                        inventory: s.inventory.changes,
                        teleport: s.teleport,
                    };
                    on_block(p, support, hit, next(&mut s)?)?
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
                            && distance(e.at, pos) <= s.motion.physics.entity_reach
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
                    let sight = expected == "player";
                    if sight && !aim::visible_actor(&s, db, e.at) {
                        return Err("NO_CLEAR_HIT".into());
                    }
                    guard = Guard::Entity(*id, e.uuid, s.teleport, sight);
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
                    let pending = if matches!(button, Some(Button::ShiftLeft)) {
                        crate::inventory::Click::Shift(usize::from(slot))
                    } else {
                        crate::inventory::Click::Cursor
                    };
                    guard = Guard::Click(s.inventory.changes, pending);
                    let mut b = db.play("container_click")?;
                    w.write_id(&mut b, db);
                    var(&mut b, w.revision);
                    b.extend(slot.to_be_bytes());
                    b.extend(match button {
                        Some(Button::Right) => [1, 0],
                        Some(Button::ShiftLeft) => [0, 1],
                        _ => [0, 0],
                    });
                    b.push(0); // No predicted slot changes.
                    s.inventory.write_cursor(&mut b, db);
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
        if let Some((rotation, teleport)) = turn {
            navigation::turn(p, g, rotation, teleport).await?;
        }
        p.guarded(g, packet, guard).await?;
        if let Some((ms, at, id, teleport, hit)) = finish {
            tokio::time::sleep(Duration::from_millis(ms.into())).await;
            let sequence = {
                let mut s = p.state();
                s.check(g)?;
                let current = s.world.get(at).ok_or("UNLOADED")?;
                if current != id {
                    if db.block(current).is_some_and(|b| b.air()) {
                        return Ok(contact);
                    }
                    return Err("TARGET_CHANGED".into());
                }
                next(&mut s)?
            };
            // 26.3 inserted CHANGE_DESTROY_DIRECTION before abort and stop.
            let stop = if p.db.protocol >= 777 { 3 } else { 2 };
            p.guarded(
                g,
                dig(p, at, stop, hit.face, sequence)?,
                Guard::Block(at, id, teleport, hit),
            )
            .await?;
        }
        Ok(contact)
    }
}

fn next(s: &mut State) -> Outcome<i32> {
    s.sequence = s.sequence.checked_add(1).ok_or("SEQUENCE_LIMIT")?;
    Ok(s.sequence)
}
fn dig(p: &Player, at: Pos, action: i32, face: u8, sequence: i32) -> Outcome<Vec<u8>> {
    let mut b = p.db.play("player_action")?;
    var(&mut b, action);
    location(&mut b, at);
    b.push(face);
    var(&mut b, sequence);
    Ok(b)
}
fn on_block(p: &Player, at: Pos, contact: Contact, sequence: i32) -> Outcome<Vec<u8>> {
    let mut b = p.db.play("use_item_on")?;
    b.push(0);
    location(&mut b, at);
    let (face, hit) = contact.packet();
    var(&mut b, i32::from(face));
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
    aim::reach(s, at)?;
    if !crate::model::selector::matches(&p.db, id, expected) {
        return Err("BLOCK_MISMATCH".into());
    }
    Ok(id)
}
fn check_hand(p: &Player, s: &State, expected: &str) -> Outcome<()> {
    let inv = &s.inventory;
    let slot = 36 + inv.held.ok_or("UNKNOWN_HELD")?;
    if !inv.player.synced
        || inv.pending()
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
    if !s.inventory.view_ready() || reference(s) != id {
        return Err("STALE_WINDOW".into());
    }
    Ok(())
}

impl Request {
    pub fn validate(&self, cfg: &Config, p: &Player) -> Outcome<()> {
        self.action.validate(cfg, p)?;
        if let Some(expect) = &self.expect {
            expect.validate(cfg.observer, &p.db)?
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
            if let (
                Action::Attack {
                    entity_id, uuid, ..
                },
                Some(expect),
            ) = (&mut self.action, &mut self.expect)
            {
                if uuid.is_none()
                    && let Some(id) = entity_id
                {
                    *uuid = s.entities.get(id).map(|e| e.uuid);
                }
                expect.bind_attack(uuid)?;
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
        let contact = self.action.run(p, g).await.map_err(|mut e| {
            e.0["effect"] = json!({"status":"unconfirmed"});
            e
        })?;
        let mut out = json!({"effect":{"status":"unconfirmed"},"after":since});
        if let Some(c) = contact {
            out["contact"] = c.report();
        }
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

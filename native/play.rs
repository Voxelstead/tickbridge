//! Configuration and play state transitions. Phase-local packet IDs come
//! from the selected version table. Ignore optional packets with no consumers.
use crate::{
    nbt,
    registry::Registry,
    state::{Entity, Point, State},
    wire::{Input, invalid, text, var},
    world::Pos,
};
use serde_json::{Value, json};
use std::{io::Result, time::Instant};

pub const CHANNEL: &str = "agentlab:inspect";

fn registry(s: &mut State, r: &mut Input<'_>) -> Result<()> {
    if r.text(1024)? != "minecraft:dimension_type" {
        return Ok(());
    }
    s.dimensions.clear();
    for _ in 0..r.count(512)? {
        r.text(1024)?;
        let limits = if r.byte()? != 0 {
            let tag = nbt::read(r)?;
            tag.min_y.zip(tag.height)
        } else {
            None
        };
        s.dimensions.push(limits);
    }
    Ok(())
}

fn dimension(db: &Registry, s: &mut State, r: &mut Input<'_>) -> Result<()> {
    let kind = r.count(511)?;
    s.dimension = r.text(512)?.to_owned();
    if db.protocol <= 777 {
        r.long()?;
    }
    s.mode = r.byte()?;
    let (min, height) = s
        .dimensions
        .get(kind)
        .copied()
        .flatten()
        .ok_or_else(|| invalid("missing dimension limits"))?;
    s.world.reset(min, height)?;
    s.event("dimension", json!(s.dimension));
    Ok(())
}

fn point(r: &mut Input<'_>) -> Result<Point> {
    Ok([r.double()?, r.double()?, r.double()?])
}
pub fn movement(db: &Registry, p: Point, rotation: [f32; 2], ground: bool) -> Result<Vec<u8>> {
    let mut b = db.play("move_player_pos_rot")?;
    for v in p {
        b.extend(v.to_be_bytes())
    }
    for v in rotation {
        b.extend(v.to_be_bytes())
    }
    b.push(u8::from(ground));
    Ok(b)
}

fn teleport(db: &Registry, s: &mut State, r: &mut Input<'_>, out: &mut Vec<Vec<u8>>) -> Result<()> {
    let (id, mut at, mut rot, flags) = if db.protocol < 768 {
        let at = point(r)?;
        let rot = [r.float()?, r.float()?];
        let flags = i32::from(r.byte()?);
        (r.var()?, at, rot, flags)
    } else {
        let id = r.var()?;
        let at = point(r)?;
        point(r)?; // velocity
        (id, at, [r.float()?, r.float()?], r.int()?)
    };
    let old = s.position.unwrap_or_default();
    for i in 0..3 {
        if flags & (1 << i) != 0 {
            at[i] += old[i]
        }
        if at[i].abs() > 32_000_000. {
            return Err(invalid("teleport outside world"));
        }
    }
    for i in 0..2 {
        if flags & (8 << i) != 0 {
            rot[i] += s.rotation[i]
        }
        if !rot[i].is_finite() {
            return Err(invalid("rotation overflow"));
        }
    }
    let mut accept = db.play("accept_teleportation")?;
    var(&mut accept, id);
    if db.protocol >= 777 {
        for v in at {
            accept.extend(v.to_be_bytes())
        }
        for v in rot {
            accept.extend(v.to_be_bytes())
        }
    }
    out.push(accept);
    // Older servers apply their own destination on accept. An immediate
    // second position packet can be judged against the previous tick's
    // coordinates on a large teleport. Only send actual client motion.
    if db.protocol >= 768 {
        out.push(db.play("client_tick_end")?);
    }
    if !s.connected && db.protocol >= 769 {
        out.push(db.play("player_loaded")?)
    } else if s.estimated {
        s.stats.corrections += 1
    }
    s.teleport += 1;
    s.flight = None;
    s.position = Some(at);
    s.estimated = false;
    s.connected = true;
    s.rotation = rot;
    s.event("position", json!(at));
    Ok(())
}

fn block(s: &mut State, pos: Pos, id: usize) {
    let old = s.world.update(pos, id as u16);
    s.stats.block_updates += 1;
    if old != Some(id as u16) {
        s.event("block", json!([pos, id]));
    }
}

fn entity(s: &mut State, r: &mut Input<'_>, key: &str, db: &Registry) -> Result<()> {
    if key == "remove_entities" {
        for _ in 0..r.count(65536)? {
            s.entities.remove(&r.var()?);
        }
        return Ok(());
    }
    let id = r.var()?;
    if key == "add_entity" {
        let uuid = uuid::Uuid::from_bytes(r.bytes()?);
        let kind = r.count(db.entities.len() - 1)?;
        let at = point(r)?;
        if s.entities.len() < 2048 || s.entities.contains_key(&id) {
            s.entities.insert(id, Entity { kind, uuid, at });
        } else {
            s.stats.truncated = true
        }
    } else if let Some(e) = s.entities.get_mut(&id) {
        match key {
            "move_entity_pos" | "move_entity_pos_rot" => {
                for x in &mut e.at {
                    *x = ((*x * 4096.).round() + f64::from(r.short()? as i16)) / 4096.;
                }
            }
            "teleport_entity" if db.protocol >= 768 => {
                let mut at = point(r)?;
                r.take(32)?;
                let flags = r.int()?;
                for (i, x) in at.iter_mut().enumerate() {
                    if flags & (1 << i) != 0 {
                        *x += e.at[i]
                    }
                }
                e.at = at;
            }
            _ => e.at = point(r)?,
        }
    }
    Ok(())
}

pub fn handle(
    db: &Registry,
    s: &mut State,
    playing: &mut bool,
    key: &str,
    r: &mut Input<'_>,
    out: &mut Vec<Vec<u8>>,
    cfg: &crate::config::Config,
) -> Result<bool> {
    let play = *playing;
    match key {
        "disconnect" => {
            let reason = nbt::read(r)
                .map(|v| v.text.to_ascii_lowercase())
                .unwrap_or_default();
            if [
                "please install neoforge",
                "please install forge",
                "requires neoforge",
                "requires forge",
                "requires fabric",
                "missing required client mod",
                "multiplayer.disconnect.incompatible_mod",
            ]
            .iter()
            .any(|needle| reason.contains(needle))
            {
                return Err(invalid("CLIENT_MOD_REQUIRED"));
            }
            return Err(invalid("SERVER_DISCONNECT"));
        }
        "transfer" => return Err(invalid("TRANSFER_NOT_ALLOWED")),
        "code_of_conduct" => return Err(invalid("OPERATOR_CONSENT_REQUIRED")),
        "ping" | "keep_alive" => {
            let mut b = db.packet(play, if key == "ping" { "pong" } else { "keep_alive" })?;
            b.extend_from_slice(r.take(if key == "ping" { 4 } else { 8 })?);
            out.push(b);
        }
        "cookie_request" => {
            let mut b = db.packet(play, "cookie_response")?;
            text(&mut b, r.text(1024)?);
            b.push(0);
            out.push(b);
        }
        "resource_pack_push" => {
            let mut b = db.packet(play, "resource_pack")?;
            b.extend_from_slice(r.take(16)?);
            b.push(1);
            out.push(b);
            s.event("pack", json!("declined"));
        }
        "select_known_packs" => {
            let mut b = db.packet(false, key)?;
            b.push(0);
            out.push(b);
        }
        "registry_data" => registry(s, r)?,
        "finish_configuration" => {
            out.push(db.packet(false, key)?);
            *playing = true;
        }
        "start_configuration" => {
            s.reset(db);
            s.dimensions.clear();
            s.event("reconfigure", Value::Null);
            out.push(db.play("configuration_acknowledged")?);
            *playing = false;
        }
        "login" => {
            r.int()?;
            r.byte()?;
            for _ in 0..r.count(1024)? {
                r.text(512)?;
            }
            for _ in 0..3 {
                r.var()?;
            }
            r.take(3)?;
            s.reset(db);
            dimension(db, s, r)?;
            if cfg.observer {
                let mut b = db.play("custom_payload")?;
                text(&mut b, "minecraft:register");
                b.extend_from_slice(CHANNEL.as_bytes());
                if cfg.studio() {
                    b.push(0);
                    b.extend_from_slice(crate::studio::CHANNEL.as_bytes());
                }
                out.push(b);
            }
        }
        "respawn" => {
            s.reset_world(db);
            dimension(db, s, r)?;
            s.respawned = true;
        }
        "player_position" => teleport(db, s, r, out)?,
        "player_rotation" => {
            s.rotation = [r.float()?, r.float()?];
        }
        "set_chunk_cache_center" => s.center = [r.var()?, r.var()?],
        "chunk_batch_finished" => {
            let mut b = db.play("chunk_batch_received")?;
            b.extend(10f32.to_be_bytes());
            out.push(b);
        }
        "level_chunk_with_light" => {
            let start = Instant::now();
            s.world.load(r, db.protocol, s.center)?;
            s.stats.chunks += 1;
            s.stats.chunk_us += start.elapsed().as_micros() as u64;
        }
        "forget_level_chunk" => {
            let z = r.int()?;
            s.world.unload(r.int()?, z);
        }
        "block_update" => block(s, r.position()?, r.count(db.states - 1)?),
        "section_blocks_update" => {
            let k = r.long()?;
            let x = (k >> 42) as i32 * 16;
            let z = (k << 22 >> 42) as i32 * 16;
            let y = (k << 44 >> 44) as i32 * 16;
            for _ in 0..r.count(4096)? {
                let value = r.var_long()?;
                if value >> 12 >= db.states as u64 {
                    return Err(invalid("block state"));
                }
                let v = value as i32;
                block(
                    s,
                    [x + ((v >> 8) & 15), y + (v & 15), z + ((v >> 4) & 15)],
                    (value >> 12) as usize,
                );
            }
        }
        "block_changed_ack" => {
            s.last_ack = Some(r.var()?);
        }
        "set_time" => s.stats.server_tick = Some(r.long()?),
        "game_event" => {
            let kind = r.byte()?;
            let value = r.float()?;
            if kind == 3 {
                if !(0.0..=3.0).contains(&value) || value.fract() != 0.0 {
                    return Err(invalid("invalid game mode"));
                }
                s.mode = value as u8;
                s.event("mode", s.mode.into());
            }
        }
        "damage_event" => {
            let entity = r.var()?;
            let damage_type = r.var()?;
            let cause = r.count(i32::MAX as usize)?.checked_sub(1);
            let direct = r.count(i32::MAX as usize)?.checked_sub(1);
            s.event(
                "damage",
                json!({"entityId":entity,"damageTypeId":damage_type,"cause":cause,"direct":direct}),
            );
        }
        "set_health" => {
            let health = (r.float()?, r.var()?);
            if Some(health) != s.health {
                s.event("health", json!(health))
            }
            s.health = Some(health);
        }
        "merchant_offers" => {
            s.inventory.offers = crate::recipes::offers(&s.inventory, r, db).ok();
            s.inventory.changes += 1;
            s.event("offers", json!(s.inventory.offers.as_ref().map(Vec::len)));
        }
        "update_recipes" if db.protocol >= 768 => return Ok(false),
        "update_recipes" | "recipe" | "recipe_book_add" | "recipe_book_remove" => {
            if let Err(error) = s.book.update(key, r, db) {
                s.book = Default::default();
                s.event(
                    "recipesUnknown",
                    json!({"packet":key,"detail":error.to_string()}),
                );
            } else {
                s.event("recipes", s.book.len().into())
            }
        }
        "container_set_content"
        | "container_set_slot"
        | "set_cursor_item"
        | "set_player_inventory"
        | "container_close"
        | "open_screen"
        | "set_held_slot"
        | "set_carried_item" => {
            let before = s.inventory.changes;
            if let Err(error) = s.inventory.update(key, r, db) {
                s.inventory.invalidate();
                s.stats.inventory_errors += 1;
                s.event(
                    "inventoryUnknown",
                    json!({"packet":key,"detail":error.to_string()}),
                );
            } else if matches!(key, "container_close" | "open_screen") {
                s.event("menu", json!(s.inventory.menu.as_ref().map(|m| &m.title)));
            } else if before != s.inventory.changes {
                s.event("inventory", s.inventory.changes.into())
            }
        }
        "add_entity"
        | "remove_entities"
        | "move_entity_pos"
        | "move_entity_pos_rot"
        | "entity_position_sync"
        | "teleport_entity" => entity(s, r, key, db)?,
        "system_chat"
        | "disguised_chat"
        | "set_action_bar_text"
        | "set_title_text"
        | "set_subtitle_text" => {
            if let Ok(tag) = nbt::read(r) {
                let kind = match key {
                    "system_chat" => "chat",
                    "disguised_chat" => "playerChat",
                    "set_action_bar_text" => "actionBar",
                    "set_subtitle_text" => "subtitle",
                    _ => "title",
                };
                s.event(kind, tag.text.into())
            }
        }
        "set_score"
        | "set_objective"
        | "set_display_objective"
        | "reset_score"
        | "boss_event"
        | "player_chat"
        | "sound"
        | "sound_entity"
        | "level_particles" => {
            if let Some((kind, info)) = s.hud.packet(db, key, r)? {
                s.event(kind, info);
            }
        }
        "custom_payload"
            if cfg.observer && play && (s.observer.is_some() || s.studio.is_some()) =>
        {
            let slot = match r.text(1024)? {
                CHANNEL if r.0.len() <= 32768 => &mut s.observer,
                crate::studio::CHANNEL if r.0.len() <= 1024 => &mut s.studio,
                _ => return Ok(false),
            };
            if slot.is_some()
                && let Ok(v) = serde_json::from_slice::<Value>(r.0)
                && let Some((nonce, dest)) = slot
                && v["nonce"] == *nonce
                && v["uuid"] == s.uuid
                && dest.is_none()
            {
                *dest = Some(v);
            }
        }
        _ => return Ok(false),
    }
    Ok(true)
}

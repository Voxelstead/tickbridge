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

// Enchantments are a data-pack registry from 1.21 onwards. The
// order on this connection, not a local table, gives wire IDs meaning.
fn enchantment_names(r: &mut Input<'_>) -> Result<Vec<String>> {
    let mut names = vec![];
    for _ in 0..r.count(8192)? {
        names.push(r.text(256)?.to_owned());
        match r.byte()? {
            0 => {}
            1 if r.byte()? == 10 => nbt::skip_compound(r)?,
            _ => return Err(invalid("enchantment definition")),
        }
    }
    if !r.0.is_empty() {
        return Err(invalid("trailing enchantment data"));
    }
    Ok(names)
}
fn registry(s: &mut State, r: &mut Input<'_>) -> Result<()> {
    match r.text(1024)? {
        "minecraft:enchantment" => {
            // An optional name lookup cannot authorize item equivalence
            // after malformed, oversized or unrecognized definitions.
            s.enchantments = enchantment_names(r).unwrap_or_default();
            return Ok(());
        }
        "minecraft:dimension_type" => {}
        _ => return Ok(()),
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

// Relative velocity is independent of relative position since 1.21.2.
// Rotate only the old motion into the new view before adding selected
// components. A correction still supersedes any queued voluntary arc.
fn redirected(mut v: Point, old: [f32; 2], rot: [f32; 2], flags: i32) -> Point {
    if flags & 256 != 0 {
        for k in [1, 0] {
            let (sin, cos) = (f64::from(old[k]) - f64::from(rot[k]))
                .to_radians()
                .sin_cos();
            (v[k], v[2]) = (v[k] * cos + v[2] * sin, v[2] * cos - v[k] * sin);
        }
    }
    std::array::from_fn(|i| if flags & (32 << i) != 0 { v[i] } else { 0. })
}

fn teleport(
    db: &Registry,
    s: &mut State,
    r: &mut Input<'_>,
    out: &mut Vec<Vec<u8>>,
    allowed: bool,
) -> Result<()> {
    let (id, mut at, velocity, mut rot, flags) = if db.protocol < 768 {
        let at = point(r)?;
        let rot = [r.float()?, r.float()?];
        let flags = i32::from(r.byte()?);
        (r.var()?, at, [0.; 3], rot, flags | ((flags & 7) << 5))
    } else {
        let id = r.var()?;
        let at = point(r)?;
        (id, at, point(r)?, [r.float()?, r.float()?], r.int()?)
    };
    if !r.0.is_empty() {
        return Err(invalid("player position trailer"));
    }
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
    rot[1] = rot[1].clamp(-90., 90.);
    let prior = redirected(s.motion.pending_velocity(), s.rotation, rot, flags);
    let impulse: Point = std::array::from_fn(|i| velocity[i] + prior[i]);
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
    s.motion.stop("correction");
    s.motion.check_floor = false;
    s.position = Some(at);
    s.estimated = false;
    s.connected = true;
    s.rotation = rot;
    s.event("position", json!(at));
    if impulse != [0.; 3] {
        crate::motion::start(s, db, impulse, allowed, "teleport");
    }
    Ok(())
}

fn block(s: &mut State, pos: Pos, id: usize) {
    let old = s.world.update(pos, id as u16);
    s.stats.block_updates += 1;
    if old != Some(id as u16) {
        if old.is_some_and(|v| v != 0)
            && let Some([x, y, z]) = s.position
            && (f64::from(pos[0]) + 0.5 - x).abs() < 0.8
            && (f64::from(pos[2]) + 0.5 - z).abs() < 0.8
            && (0.0..=1.5).contains(&(y - f64::from(pos[1])))
        {
            s.motion.check_floor = true;
        }
        s.event("block", json!([pos, id]));
    }
}

// 26.3 changed absolute and relative entity motion together. Keep only the
// endpoint, do not allocate a path, and never publish a partially read vector.
fn sync_endpoint(r: &mut Input<'_>, protocol: i32) -> Result<Point> {
    match r.var()? {
        0 => point(r),
        1 => {
            let steps = r.count(128)?;
            if steps == 0 {
                return Err(invalid("empty entity path"));
            }
            let mut end = [0.; 3];
            for _ in 0..steps {
                end = point(r)?;
                r.var()?; // tick offset
            }
            if protocol >= 778 && r.byte()? > 1 {
                // startImmediately, only on stepped paths
                return Err(invalid("invalid path start flag"));
            }
            Ok(end)
        }
        _ => Err(invalid("unknown entity path type")),
    }
}

fn relative_endpoint(r: &mut Input<'_>, mut at: Point, protocol: i32) -> Result<Point> {
    // Bits 1.. carry the step count. Bit 0 is onGround.
    let steps = if protocol >= 777 {
        r.count(2 * 128 + 1)? >> 1
    } else {
        0
    };
    if steps > 0 && protocol >= 778 && r.byte()? > 1 {
        // VecDelta.Stepped puts startImmediately BEFORE the list, unlike PositionPath.
        return Err(invalid("invalid relative start flag"));
    }
    for _ in 0..steps.max(1) {
        if steps > 0 {
            r.var()?; // tick offset
        }
        for x in &mut at {
            let delta = r.short()? as i16;
            if delta != 0 {
                *x = ((*x * 4096. + 0.5).floor() + f64::from(delta)) / 4096.;
            }
        }
    }
    Ok(at)
}

// All supported releases share the same rounding rule. In particular a
// zero delta keeps the exact sub-grid coordinate. Decode into a temporary:
// an incomplete rotation or trailer must never move a tracked entity.
fn endpoint(r: &mut Input<'_>, key: &str, protocol: i32, from: Point) -> Result<Point> {
    let path = protocol >= 777;
    let relative = matches!(key, "move_entity_pos" | "move_entity_pos_rot");
    let at = if relative {
        let at = relative_endpoint(r, from, protocol)?;
        if key == "move_entity_pos_rot" {
            r.take(2)?;
        }
        at
    } else if key == "entity_position_sync" && path {
        let at = sync_endpoint(r, protocol)?;
        r.float()?;
        r.float()?;
        if protocol >= 778 {
            r.float()?;
        }
        at
    } else {
        let mut at = point(r)?;
        if protocol >= 768 {
            point(r)?; // velocity
            r.float()?;
            r.float()?;
            if key == "teleport_entity" {
                let flags = r.int()?;
                for (i, x) in at.iter_mut().enumerate() {
                    if flags & (1 << i) != 0 {
                        *x += from[i];
                    }
                }
            }
        } else {
            r.take(2)?;
        }
        at
    };
    if !(relative && path) && r.byte()? > 1 {
        return Err(invalid("invalid motion ground flag"));
    }
    if !r.0.is_empty() {
        return Err(invalid("trailing entity motion data"));
    }
    if at.iter().any(|x| x.abs() > 32_000_000.) {
        return Err(invalid("entity motion out of bounds"));
    }
    Ok(at)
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
        e.at = endpoint(r, key, db.protocol, e.at)?;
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
            s.enchantments.clone_from(&db.enchantments);
            s.event("reconfigure", Value::Null);
            out.push(db.play("configuration_acknowledged")?);
            *playing = false;
        }
        "login" => {
            let entity = r.int()?;
            r.byte()?;
            for _ in 0..r.count(1024)? {
                r.text(512)?;
            }
            for _ in 0..3 {
                r.var()?;
            }
            r.take(3)?;
            s.reset(db);
            s.entity_id = Some(entity);
            dimension(db, s, r)?;
            if cfg.observer {
                let mut b = db.play("custom_payload")?;
                text(&mut b, "minecraft:register");
                b.extend_from_slice(CHANNEL.as_bytes());
                if cfg.studio() {
                    b.push(0);
                    b.extend_from_slice(crate::studio::CHANNEL.as_bytes());
                    if cfg.revisions() {
                        b.push(0);
                        b.extend_from_slice(crate::studio::EDIT.as_bytes());
                    }
                }
                out.push(b);
            }
        }
        "respawn" => {
            // The final byte is the keep-data bitset on all supported
            // wires. Carry over attributes only on explicit request.
            let keep = r.0.last().is_some_and(|flags| flags & 1 != 0);
            let physics = s.motion.physics;
            s.reset_world(db);
            dimension(db, s, r)?;
            if keep {
                s.motion.physics = physics;
            }
            s.respawned = true;
        }
        "player_position" => teleport(db, s, r, out, cfg.granted("move"))?,
        "update_attributes" => {
            if Some(r.var()?) != s.entity_id {
                return Ok(false);
            }
            s.motion.physics.update(r, db)?;
        }
        "player_abilities" => s.motion.flying = r.byte()? & 2 != 0,
        "set_entity_motion" | "add_entity_motion" => {
            crate::motion::packet(r, s, db, cfg.granted("move"), key == "add_entity_motion")?
        }
        "explode" if db.protocol < 778 => {
            if let Some(vector) = crate::motion::explosion(r, db.protocol)? {
                crate::motion::start(s, db, vector, cfg.granted("move"), "explosion");
            }
        }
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
        "award_stats" => s.stats.awards += 1,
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
                s.inventory.invalidate(key);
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
                crate::studio::EDIT if cfg.revisions() && r.0.len() <= 8192 => &mut s.studio,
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

#[cfg(test)]
mod endpoint_tests {
    use super::*;

    fn vec3(at: Point) -> Vec<u8> {
        at.into_iter().flat_map(f64::to_be_bytes).collect()
    }

    #[test]
    fn redirected_velocity_and_pose_are_published_together() {
        let db = Registry::load("26.4.1").unwrap();
        let mut s = State::new(&db, 0, 1);
        s.position = Some([4., 5., 6.]);
        s.connected = true;
        crate::motion::start(&mut s, &db, [0., 0., 0.25], true, "set");
        let body = [
            vec![2],
            vec3([1., 2., 3.]),
            vec3([0.1, 0., 0.]),
            90_f32.to_be_bytes().to_vec(),
            vec![0; 4],
            (1_i32 | 32 | 256).to_be_bytes().to_vec(),
        ]
        .concat();
        for len in 0..body.len() {
            let mut replies = vec![];
            assert!(teleport(&db, &mut s, &mut Input(&body[..len]), &mut replies, true).is_err());
            assert!(replies.is_empty());
            assert_eq!(s.position, Some([4., 5., 6.]));
            assert_eq!(s.motion.pending_velocity(), [0., 0., 0.25]);
        }
        let mut tx = vec![];
        teleport(&db, &mut s, &mut Input(&body), &mut tx, true).unwrap();
        assert_eq!(s.position, Some([5., 2., 3.]));
        assert_eq!(s.motion.pending_velocity(), [-0.15, 0., 0.]);
        teleport(&db, &mut s, &mut Input(&body), &mut vec![], false).unwrap();
        assert_eq!(s.motion.report(None)["status"], "moveNotGranted");
        assert!(!s.motion.active());
    }

    #[test]
    fn linear_and_stepped_paths_preserve_negative_and_fractional_coordinates() {
        let a = [0.5, 97.52, -78.5];
        let b = [-2.25, 96., 32.5];
        let linear = [vec![0], vec3(a)].concat();
        assert_eq!(sync_endpoint(&mut Input(&linear), 777).unwrap(), a);
        let stepped = [vec![1, 2], vec3(a), vec![0], vec3(b), vec![3]].concat();
        assert_eq!(sync_endpoint(&mut Input(&stepped), 777).unwrap(), b);
        for i in 0..stepped.len() {
            assert!(sync_endpoint(&mut Input(&stepped[..i]), 777).is_err());
        }
        for bad in [&[1, 0][..], &[2], &[1, 129, 1]] {
            assert!(sync_endpoint(&mut Input(bad), 777).is_err());
        }
        let nan = [vec![0], vec3([0., f64::NAN, 0.])].concat();
        assert!(sync_endpoint(&mut Input(&nan), 777).is_err());
    }

    #[test]
    fn entity_fixtures_for_every_release_reject_short_and_long_frames() {
        let a = [-1.5 / 4096., 25.123456, -14.875];
        let b = [0.5, 65., -0.75];
        for &(version, protocol, ..) in crate::registry::RELEASES {
            let mut cases = Vec::new();
            for key in ["move_entity_pos", "move_entity_pos_rot"] {
                let mut bytes = vec![];
                if protocol >= 777 {
                    bytes.push(1);
                }
                bytes.extend([0, 1, 0, 0, 0, 0]);
                if key.ends_with("rot") {
                    bytes.extend([40, 50]);
                }
                if protocol < 777 {
                    bytes.push(1);
                }
                cases.push((key, bytes, [0., a[1], a[2]]));
                if protocol >= 777 {
                    let mut stepped = vec![5];
                    if protocol >= 778 {
                        stepped.push(1);
                    }
                    stepped.extend([0, 0, 1, 0, 0, 0, 0, 3, 255, 255, 0, 0, 0, 1]);
                    if key.ends_with("rot") {
                        stepped.extend([127, 248]);
                    }
                    if protocol >= 778 {
                        let mut invalid = stepped.clone();
                        invalid[1] = 2;
                        assert!(endpoint(&mut Input(&invalid), key, protocol, a).is_err());
                    }
                    cases.push((key, stepped, [-1. / 4096., a[1], a[2] + 1. / 4096.]));
                }
            }
            let mut t = vec3(b);
            if protocol >= 768 {
                t.extend([0; 32]);
                let mut sync = if protocol >= 777 {
                    [
                        vec![1, 2],
                        vec3(a),
                        vec![0],
                        vec3(b),
                        if protocol >= 778 { vec![2, 1] } else { vec![2] },
                        vec![0; if protocol >= 778 { 12 } else { 8 }],
                    ]
                    .concat()
                } else {
                    t.clone()
                };
                if protocol >= 777 {
                    let mut linear = vec![0];
                    linear.extend(vec3(b));
                    linear.extend(vec![0; if protocol >= 778 { 12 } else { 8 }]);
                    linear.push(0);
                    cases.push(("entity_position_sync", linear, b));
                }
                sync.push(1);
                cases.push(("entity_position_sync", sync, b));
                t.extend([0, 0, 0, 0]);
            } else {
                t.extend([0, 0]);
            }
            t.push(0);
            cases.push(("teleport_entity", t, b));
            for (key, mut bytes, expected) in cases {
                assert_eq!(
                    endpoint(&mut Input(&bytes), key, protocol, a).unwrap(),
                    expected,
                    "{version} {key}"
                );
                for i in 0..bytes.len() {
                    assert!(
                        endpoint(&mut Input(&bytes[..i]), key, protocol, a).is_err(),
                        "{version} {key} {i}"
                    );
                }
                bytes.push(0);
                assert!(endpoint(&mut Input(&bytes), key, protocol, a).is_err());
            }
        }
    }

    #[test]
    fn relative_frame_count_is_packed_with_ground_and_deltas_accumulate() {
        let a = [0.5, 97.52, -78.5];
        let mut bytes = vec![1, 16, 0, 0, 0, 240, 0];
        let b = relative_endpoint(&mut Input(&bytes), a, 777).unwrap();
        assert_eq!(b, [1.5, 97.52, -79.5]);
        bytes[0] = 5;
        bytes.insert(1, 0);
        bytes.extend([1, 8, 0, 0, 0, 0, 0]);
        for i in 0..bytes.len() {
            assert!(relative_endpoint(&mut Input(&bytes[..i]), a, 777).is_err());
        }
        let end = relative_endpoint(&mut Input(&bytes), a, 777).unwrap();
        assert_eq!(end, [2., 97.52, -79.5]);
    }
}

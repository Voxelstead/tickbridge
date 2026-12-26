//! Bounded client-side HUD and short-lived effects. Never use player chat to
//! acknowledge a server command, or report filtered content as displayed.
use crate::{
    nbt,
    registry::Registry,
    wire::{Input, invalid},
};
use serde_json::{Value, json};
use std::{collections::BTreeMap, io::Result};

#[derive(Default)]
pub struct Hud {
    scores: BTreeMap<(String, String), (i32, Option<String>)>,
    bosses: BTreeMap<String, (String, f32)>,
    incomplete: bool,
}

fn player_chat(r: &mut Input<'_>, protocol: i32) -> Result<Option<Value>> {
    if protocol >= 770 {
        r.var()?;
    }
    r.take(16)?;
    r.var()?;
    if r.byte()? != 0 {
        r.take(256)?;
    }
    let plain = r.text(1024)?;
    r.take(16)?;
    for _ in 0..r.count(20)? {
        if r.var()? == 0 {
            r.take(256)?;
        }
    }
    let display = if r.byte()? != 0 {
        Some(nbt::read(r)?.text)
    } else {
        None
    };
    if r.var()? != 0 {
        return Ok(None);
    }
    Ok(Some(
        display
            .map(Value::String)
            .unwrap_or_else(|| Value::from(plain)),
    ))
}

fn sound(r: &mut Input<'_>, db: &Registry, moving: bool) -> Result<Value> {
    let id = r.count(1 << 20)?;
    let name = if id == 0 {
        let name = r.text(512)?;
        if r.byte()? != 0 {
            r.float()?;
        }
        Some(name.strip_prefix("minecraft:").unwrap_or(name))
    } else {
        db.sounds.get(id - 1).map(String::as_str)
    };
    let mut event = json!({"name":name,"category":r.var()?});
    if name.is_none() {
        event["holder"] = id.into()
    }
    if moving {
        event["entityId"] = r.var()?.into()
    } else {
        event["at"] = json!([
            r.int()? as f64 / 8.,
            r.int()? as f64 / 8.,
            r.int()? as f64 / 8.
        ])
    }
    event["volume"] = r.float()?.into();
    event["pitch"] = r.float()?.into();
    Ok(event)
}

fn particles(r: &mut Input<'_>, db: &Registry) -> Result<Value> {
    let modern = db.protocol >= 777;
    let mut id = 0;
    if modern {
        id = r.count(1 << 20)?;
        let name = db.particles.get(id).map(String::as_str);
        // Only parse coordinates after known zero-payload options. Other
        // particle codecs have variant-specific fields before the position.
        if !matches!(
            name,
            Some(
                "flame"
                    | "smoke"
                    | "heart"
                    | "crit"
                    | "explosion"
                    | "portal"
                    | "poof"
                    | "cloud"
                    | "splash"
                    | "end_rod"
                    | "large_smoke"
                    | "happy_villager"
                    | "angry_villager"
            )
        ) {
            return Ok(json!({"name":name,"id":id}));
        }
    }
    r.take(if db.protocol < 769 { 1 } else { 2 })?;
    let at = [r.double()?, r.double()?, r.double()?];
    r.take(if modern { 24 } else { 16 })?;
    let count = if modern { r.var()? } else { r.int()? };
    if !modern {
        id = r.count(1 << 20)?
    }
    Ok(json!({"name":db.particles.get(id),"at":at,"count":count}))
}

impl Hud {
    pub fn summary(&self) -> Value {
        let scores: Vec<_> = self
            .scores
            .iter()
            .take(32)
            .map(|((objective, owner), (score, label))| match label {
                Some(text) => json!([objective, owner, score, text]),
                None => json!([objective, owner, score]),
            })
            .collect();
        json!({"scores":scores,"bosses":self.bosses,"truncated":self.incomplete||self.scores.len()>32})
    }
    pub fn packet(
        &mut self,
        db: &Registry,
        key: &str,
        r: &mut Input<'_>,
    ) -> Result<Option<(&'static str, Value)>> {
        let event = match key {
            "player_chat" => {
                return Ok(player_chat(r, db.protocol)?.map(|text| ("playerChat", text)));
            }
            "sound" | "sound_entity" => ("sound", sound(r, db, key == "sound_entity")?),
            "level_particles" => ("particles", particles(r, db)?),
            "set_score" => {
                let owner = r.text(1024)?;
                let objective = r.text(256)?;
                let score = r.var()?;
                let label = (r.byte()? != 0)
                    .then(|| nbt::read(r).map(|t| t.text))
                    .transpose()?;
                let key = (objective.to_owned(), owner.to_owned());
                if self.scores.len() < 256 || self.scores.contains_key(&key) {
                    self.scores.insert(key, (score, label));
                } else {
                    self.incomplete = true;
                }
                ("score", json!([owner, objective, score]))
            }
            "reset_score" => {
                let owner = r.text(1024)?;
                let obj = (r.byte()? != 0).then(|| r.text(256)).transpose()?;
                self.scores
                    .retain(|(o, u), _| u != owner || obj.is_some_and(|n| n != o));
                ("resetScore", json!([owner, obj]))
            }
            "set_objective" => {
                let name = r.text(256)?;
                let op = r.byte()?;
                if op == 1 {
                    self.scores.retain(|(o, _), _| o != name)
                }
                let title = matches!(op, 0 | 2)
                    .then(|| nbt::read(r).map(|tag| tag.text))
                    .transpose()?;
                ("objective", json!([name, op, title]))
            }
            "set_display_objective" => ("displayObjective", json!([r.var()?, r.text(256)?])),
            "boss_event" => {
                let uuid = uuid::Uuid::from_bytes(r.bytes()?).to_string();
                let op = r.var()?;
                let title = matches!(op, 0 | 3)
                    .then(|| nbt::read(r).map(|t| t.text))
                    .transpose()?;
                let progress = matches!(op, 0 | 2).then(|| r.float()).transpose()?;
                let row = json!([uuid, op, title, progress]);
                match op {
                    0 if self.bosses.len() < 32 || self.bosses.contains_key(&uuid) => {
                        self.bosses.insert(
                            uuid,
                            (title.unwrap_or_default(), progress.unwrap_or_default()),
                        );
                    }
                    0 => self.incomplete = true,
                    1 => {
                        self.bosses.remove(&uuid);
                    }
                    2 | 3 => {
                        if let Some((name, hp)) = self.bosses.get_mut(&uuid) {
                            if let Some(t) = title {
                                *name = t
                            }
                            if let Some(v) = progress {
                                *hp = v
                            }
                        } else {
                            self.incomplete = true
                        }
                    }
                    _ => (),
                }
                ("boss", row)
            }
            _ => return Err(invalid("unexpected HUD packet")),
        };
        Ok(Some(event))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chat_and_board() {
        let mut bytes = vec![0; 19];
        bytes.extend(b"\x03abc");
        bytes.extend([0; 19]);
        assert_eq!(
            player_chat(&mut Input(&bytes), 779).unwrap(),
            Some(json!("abc"))
        );
        *bytes.last_mut().unwrap() = 1;
        assert!(player_chat(&mut Input(&bytes), 779).unwrap().is_none());
        let mut hud = Hud::default();
        let db = Registry::load("26.4.1").unwrap();
        hud.packet(&db, "set_score", &mut Input(b"\x03Bob\x04task\x09\0\0"))
            .unwrap();
        assert_eq!(hud.summary()["scores"], json!([["task", "Bob", 9]]));
        hud.packet(
            &db,
            "set_score",
            &mut Input(b"\x03Bob\x04task\x08\x01\x08\0\x04Left\0"),
        )
        .unwrap();
        assert_eq!(hud.summary()["scores"], json!([["task", "Bob", 8, "Left"]]));
        hud.packet(&db, "reset_score", &mut Input(b"\x03Bob\x00"))
            .unwrap();
        assert!(hud.scores.is_empty());
    }
}

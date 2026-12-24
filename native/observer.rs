//! Optional Paper read lane. Match the login identity and a per-request nonce,
//! then fence the server build, world and generation. No server controls.
use crate::{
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
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    include: Option<Vec<Field>>,
    #[serde(default)]
    blocks: Vec<Pos>,
}

fn message(nonce: &str, positions: &[Pos], mask: u8, negotiated: bool) -> String {
    use std::fmt::Write;
    let mut msg = nonce.to_owned();
    if negotiated && mask != 15 {
        let _ = write!(msg, " s{mask}");
    } else if positions.len() > 1 {
        msg.push_str(" b")
    }
    for [x, y, z] in positions {
        let _ = write!(msg, " {x} {y} {z}");
    }
    msg
}

pub async fn read(p: &Player, g: u64, positions: &[Pos], mask: u8) -> Outcome {
    let (version, build) = p.observer.as_ref().ok_or("OBSERVER_DISABLED")?;
    if positions.len() > 32 || !positions.iter().copied().all(valid) {
        return Err("INVALID_BLOCKS".into());
    }
    let _lane = tokio::time::timeout(Duration::from_secs(3), p.inspect.lock())
        .await
        .map_err(|_| "OBSERVER_BUSY")?;
    let nonce = uuid::Uuid::new_v4().to_string();
    let mut packet = p.db.play("custom_payload")?;
    text(&mut packet, CHANNEL);
    {
        let mut s = p.state();
        s.check(g)?;
        let msg = message(&nonce, positions, mask, s.selective);
        packet.extend(msg.as_bytes());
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
    let generation = v["generation"]
        .as_str()
        .filter(|v| uuid::Uuid::parse_str(v).is_ok())
        .ok_or("INVALID_OBSERVATION")?
        .to_owned();
    let world = v["world"].as_str().ok_or("INVALID_OBSERVATION")?.to_owned();
    if !v["tick"].is_i64()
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
    let mut s = p.state();
    s.check(g)?;
    let identity = (generation, world);
    if s.backend.as_ref().is_some_and(|id| *id != identity) || identity.1 != s.dimension {
        s.snapshots.clear();
        return Err("OBSERVER_WORLD_CHANGED".into());
    }
    s.backend = Some(identity);
    s.selective = v["select"] == 1;
    Ok(v)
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
    let Request { include, blocks } = parse(args)?;
    use Field::*;
    let fields = include.unwrap_or_else(|| vec![Pose, Vitals, Inventory]);
    if fields.len() > 8 || (fields.is_empty() && blocks.is_empty()) {
        return Err("INVALID_FIELDS".into());
    }
    let wants = |field| fields.contains(&field);
    let mask = [Inventory, Plugins, Performance, Events]
        .iter()
        .enumerate()
        .fold(0, |bits, (i, &field)| bits | (u8::from(wants(field)) << i));
    let g = p.state().generation;
    let started = Instant::now();
    let v = read(p, g, &blocks, mask).await?;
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
    if wants(Inventory) {
        let mut client = Value::Null;
        if s.inventory.player.synced {
            let mut counts = serde_json::Map::new();
            for entry in s.inventory.player.slots[9..45].iter().flatten() {
                let key = format!("minecraft:{}", p.db.items[entry.id]);
                let count = counts.entry(key).or_insert(Value::from(0));
                *count = (count.as_u64().unwrap_or(0) + entry.count as u64).into();
            }
            client = Value::Object(counts);
        }
        let matches = (!client.is_null()).then(|| client == v["inventory"]);
        out["inventory"] = json!({"server":v["inventory"],"matches":matches});
        if matches == Some(false) {
            out["inventory"]["client"] = client
        }
    }
    if wants(Menu) {
        out["menu"] = json!({"client":s.inventory.menu.as_ref().map(|m|&m.kind),"server":v["view"]})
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
    if !blocks.is_empty() || wants(Blocks) {
        let mut known = 0;
        out["blocks"]=Value::Array(blocks.iter().enumerate().map(|(i,&at)|{
            let client=s.world.get(at).and_then(|id|p.db.block(id)).map(|b|format!("minecraft:{}",b.name));
            let server=v["blocks"][i].as_str();
            if server.is_some(){known+=1;}
            json!({"at":at,"client":client,"server":server,"matches":client.as_deref().zip(server).map(|(a,b)|a==b)})
        }).collect());
        out["evidence"]["known"] = known.into();
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_negotiate_after_reply() {
        let points = [[1, 2, 3], [4, 5, 6]];
        assert_eq!(message("n", &points, 0, false), "n b 1 2 3 4 5 6");
        assert_eq!(message("n", &points, 2, true), "n s2 1 2 3 4 5 6");
        assert_eq!(message("n", &[], 0, true), "n s0");
        assert_eq!(message("n", &points[..1], 15, true), "n 1 2 3");
    }
}

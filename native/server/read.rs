use super::{Outcome, Server, parse, select_players};
use crate::state::{Player, lock};
use serde::Deserialize;
use serde_json::{Value, json};

impl Server {
    // Each player retains a separate socket, observation cursor and source.
    // Fan out reads only, validate the entire roster before scheduling IO.
    pub(super) async fn group_read(&self, tool: &str, mut args: Value) -> Outcome {
        let names: Vec<String> = parse(args["player"].take())?;
        let input = args.as_object_mut().ok_or("INVALID_ARGUMENTS")?;
        input.remove("player");
        let common = input
            .remove("common")
            .map(parse::<bool>)
            .transpose()?
            .unwrap_or(false);
        let readers = select_players(&self.players, &names)?;
        if args.to_string().len() > 16384 {
            return Err("INPUT_LIMIT".into());
        }
        let jobs = readers.into_iter().map(|p| {
            let input = args.clone();
            async move {
                let result = if tool == "mc_observe" {
                    observe(p, input)
                } else {
                    crate::observer::snapshot(p, input).await
                };
                result.map(|v| (p.name.clone(), v)).map_err(|e| {
                    let mut e = e.connection(p);
                    e.0["player"] = p.name.as_str().into();
                    e
                })
            }
        });
        let rows = futures_util::future::try_join_all(jobs).await?;
        Ok(roster(rows, common))
    }
}

// A shallow merge recovers each original result. In particular a missing
// field differs from JSON null. Never detach a cursor from its reader.
fn roster(mut rows: Vec<(String, Value)>, common: bool) -> Value {
    let mut out = json!({"atomic":false});
    if common {
        let mut shared = serde_json::Map::new();
        if let Some(((_, Value::Object(first)), rest)) = rows.split_first_mut()
            && !rest.is_empty()
        {
            first.retain(|key, value| {
                if matches!(
                    key.as_str(),
                    "marker"
                        | "paperMarker"
                        | "evidence"
                        | "source"
                        | "cursor"
                        | "tick"
                        | "lastPacketMs"
                        | "ref"
                ) || rest.iter().any(|(_, row)| row.get(key) != Some(value))
                {
                    return true;
                }
                shared.insert(key.clone(), value.take());
                false
            });
            for (_, row) in rest {
                if let Value::Object(map) = row {
                    for key in shared.keys() {
                        map.remove(key);
                    }
                }
            }
        }
        out["common"] = Value::Object(shared);
    }
    out["players"] = Value::Object(rows.into_iter().collect());
    out
}

pub(super) fn observe(p: &Player, args: Value) -> Outcome {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Request {
        fields: Option<Vec<String>>,
        #[serde(rename = "motionSamples")]
        motion_samples: Option<usize>,
        #[serde(rename = "aimAt")]
        aim_at: Option<crate::world::Pos>,
        #[serde(rename = "aimFace")]
        aim_face: Option<crate::action::Side>,
        slots: Option<Vec<usize>>,
        items: Option<Vec<String>>,
        entity: Option<String>,
        radius: Option<f64>,
        offset: Option<usize>,
        limit: Option<usize>,
    }
    let input: Request = parse(args)?;
    let filtered = input.entity.is_some()
        || input.radius.is_some()
        || input.offset.is_some()
        || input.limit.is_some();
    let items = input.items.as_deref();
    crate::inventory::check_items(&p.db, items)?;
    let fields = input.fields.unwrap_or_else(|| {
        if items.is_some() {
            return vec!["inventory".to_owned()];
        }
        if input.aim_at.is_some() {
            return vec!["aim".to_owned()];
        }
        if input.motion_samples.is_some() {
            return vec!["motion".to_owned()];
        }
        if filtered {
            return vec!["entities".to_owned()];
        }
        ["position", "health", "inventory", "world"]
            .map(str::to_owned)
            .into()
    });
    if fields.is_empty()
        || fields.len() > 8
        || input.motion_samples.is_some_and(|n| {
            !fields.iter().any(|f| f == "motion") || !(2..=crate::motion::trace::LIMIT).contains(&n)
        })
        || fields.iter().any(|f| f == "aim") != input.aim_at.is_some()
        || input.aim_face.is_some() && input.aim_at.is_none()
        || fields
            .iter()
            .enumerate()
            .any(|(i, f)| fields[..i].contains(f))
    {
        return Err("INVALID_ARGUMENTS".into());
    }
    let offset = input.offset.unwrap_or(0);
    // Existing mixed queries page entities. A receipt-only page can
    // request the latest edit without serializing the entire history.
    let receipts = p.revisions
        && fields.iter().any(|f| f == "edits")
        && !fields.iter().any(|f| f == "entities");
    let limit = input.limit.unwrap_or(if receipts { 64 } else { 32 });
    if receipts
        && (input.entity.is_some()
            || input.radius.is_some()
            || offset > 64
            || !(1..=64).contains(&limit))
    {
        return Err("INVALID_EDIT_FILTER".into());
    }
    if filtered
        && !receipts
        && (!fields.iter().any(|f| f == "entities")
            || input
                .entity
                .as_deref()
                .is_some_and(|s| !crate::expect::name_valid(s))
            || input.radius.is_some_and(|v| !(0.1..=128.).contains(&v))
            || offset > 2048
            || !(1..=64).contains(&limit))
    {
        return Err("INVALID_ENTITY_FILTER".into());
    }
    let slots = input.slots.as_deref();
    if items.is_some() && (slots.is_some() || !fields.iter().any(|f| f == "inventory")) {
        return Err("INVALID_ITEMS".into());
    }
    if slots.is_some_and(|ids| {
        ids.is_empty()
            || ids.len() > 8
            || !fields
                .iter()
                .any(|key| matches!(key.as_str(), "inventory" | "menu"))
            || ids
                .iter()
                .enumerate()
                .any(|(i, id)| *id >= 256 || ids[..i].contains(id))
    }) {
        return Err("INVALID_SLOTS".into());
    }
    let s = p.state();
    if !s.ready() {
        return Err("NOT_CONNECTED".into());
    }
    let mut out = json!({"marker":s.marker(),"cursor":s.seq,"source":"client","lastPacketMs":s.last_rx.elapsed().as_millis()});
    out["evidence"]["epoch"] = s.generation.into();
    for field in fields {
        match field.as_str() {
            "position" => {
                out["position"] = json!(s.position);
                out["rotation"] = json!(s.rotation);
                if s.flight.is_some() || s.motion.active() {
                    out["moving"] = true.into();
                }
                out["evidence"]["position"] = if s.estimated {
                    "predicted"
                } else {
                    "serverPacket"
                }
                .into();
            }
            "inventory" => {
                out["inventory"] = if items.is_some() {
                    out["evidence"]["inventoryScope"] = "selectedStorage".into();
                    s.inventory.player.storage(&p.db, items)
                } else if s.inventory.player.synced {
                    let mut rows = s.inventory.player.items(&p.db, slots);
                    if let Some(selected) = slots {
                        for (&id, row) in selected.iter().zip(&mut rows) {
                            if let Some(Some(stack)) = s.inventory.player.slots.get(id)
                                && row["components"].get("enchantments").is_some()
                            {
                                row["activeEnchantments"] = stack
                                    .enchantments(&s.enchantments)
                                    .map(Value::Object)
                                    .into();
                            }
                        }
                    }
                    Value::Array(rows)
                } else {
                    Value::Null
                };
                if slots.is_none() && items.is_none() {
                    for (n, key) in ["body", "saddle"].into_iter().enumerate() {
                        if let Some(item) = &s.inventory.equipment[n] {
                            out["directEquipment"][key] = item.json(&p.db, 41 + n);
                        }
                    }
                }
                out["held"] = json!(s.inventory.held);
                if s.inventory.predicted_held {
                    out["evidence"]["held"] = "predicted".into()
                }
                out["evidence"]["inventorySync"] = s.inventory.settled().into();
                if s.inventory.pending() {
                    out["evidence"]["pendingClick"] = true.into()
                }
            }
            "menu" => {
                if s.inventory.view_ready() {
                    out["cursorItem"] = s
                        .inventory
                        .active()
                        .cursor
                        .as_ref()
                        .map(|item| item.json(&p.db, 0))
                        .into();
                } else {
                    out["evidence"]["cursor"] = "unknown".into();
                }
                out["menu"] = s
                    .inventory
                    .menu
                    .as_ref()
                    .map_or(Value::Null, |m| m.summary(&p.db, slots));
                if s.inventory
                    .menu
                    .as_ref()
                    .is_some_and(|m| m.kind == "merchant")
                {
                    out["menu"]["offers"] = json!(s.inventory.offers);
                }
                if s.inventory.view_unknown {
                    out["evidence"]["menu"] = "unknown".into()
                } else if s.inventory.closing.is_some() {
                    out["evidence"]["menu"] = "predicted".into()
                }
                if s.inventory.pending() {
                    out["evidence"]["click"] = "unconfirmed".into()
                } else if s.inventory.view_ready() {
                    out["ref"] = crate::action::reference(&s).into()
                }
            }
            "health" => {
                out["health"] = json!(s.health.map(|v| v.0));
                out["food"] = json!(s.health.map(|v| v.1));
            }
            "world" => {
                out["dimension"] = json!(s.dimension);
                out["chunks"] = s.world.count().into();
                out["mode"] = s.mode.into();
            }
            "sync" => {
                out["sync"] = json!({
                    "inventorySync":s.inventory.settled(),"pendingClick":s.inventory.pending(),
                    "closed":s.inventory.confirmed_closed(),"heldPredicted":s.inventory.predicted_held,
                    "inventoryErrors":s.stats.inventory_errors,"corrections":s.stats.corrections,
                    "moving":s.flight.is_some() || s.motion.active()
                })
            }
            "metrics" => out["metrics"] = s.metrics(),
            "hud" => out["hud"] = s.hud.summary(),
            "aim" => {
                out["aim"] = crate::aim::probe(
                    &s,
                    &p.db,
                    input.aim_at.ok_or("AIM_TARGET_REQUIRED")?,
                    input.aim_face,
                )?
            }
            "motion" => out["motion"] = s.motion.report(input.motion_samples),
            "edits" if p.revisions => {
                out["edits"] = if receipts {
                    lock(&p.history).summary(offset, limit)
                } else {
                    lock(&p.history).summary(0, 64)
                }
            }
            "entities" => {
                let pos = s.position.unwrap_or_default();
                let mut entities: Vec<_> = s
                    .entities
                    .iter()
                    .filter(|(_, e)| {
                        input
                            .entity
                            .as_ref()
                            .is_none_or(|name| name == &p.db.entities[e.kind])
                    })
                    .map(|(&id, e)| {
                        let distance = (0..3).map(|i| (e.at[i] - pos[i]).powi(2)).sum::<f64>();
                        (distance, id, e)
                    })
                    .filter(|(distance, _, _)| input.radius.is_none_or(|r| *distance <= r * r))
                    .collect();
                let end = offset + limit;
                let more = entities.len() > end;
                let order = |a: &(f64, i32, &crate::state::Entity),
                             b: &(f64, i32, &crate::state::Entity)| {
                    a.0.total_cmp(&b.0).then(a.1.cmp(&b.1))
                };
                if more {
                    entities.select_nth_unstable_by(end, order);
                    entities.truncate(end);
                    out["next"] = end.into();
                }
                entities.sort_unstable_by(order);
                out["truncated"] = (more || s.stats.truncated).into();
                out["entities"]=Value::Array(entities.into_iter().skip(offset).map(|(_,id,e)|json!({"id":id,"uuid":e.uuid,"type":p.db.entities[e.kind],"at":e.at})).collect());
            }
            _ => return Err("INVALID_FIELD".into()),
        }
    }
    Ok(out)
}

pub(super) fn events(p: &Player, args: Value) -> Outcome {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Request {
        after: Option<u64>,
        limit: Option<usize>,
        kinds: Option<Vec<String>>,
        session: Option<String>,
    }
    let input: Request = parse(args)?;
    let limit = input.limit.unwrap_or(16);
    if !(1..=64).contains(&limit) {
        return Err("INVALID_LIMIT".into());
    }
    let s = p.state();
    if input.session.as_ref().is_some_and(|id| *id != s.session) {
        return Err("STALE_MARKER".into());
    }
    let first = s.events.front().map_or(s.seq + 1, |e| e.id);
    if input.kinds.as_ref().is_some_and(|k| {
        k.is_empty() || k.len() > 16 || k.iter().any(|name| !crate::config::identifier(name, 40))
    }) {
        return Err("INVALID_EVENT_FILTER".into());
    }
    let matches = |e: &&crate::state::Event| {
        input
            .kinds
            .as_ref()
            .is_none_or(|kinds| kinds.iter().any(|k| k == e.kind))
    };
    let after = input.after.unwrap_or_else(|| {
        s.events
            .iter()
            .rev()
            .filter(matches)
            .nth(limit)
            .map_or(first - 1, |e| e.id)
    });
    let gap = after < first - 1 || after > s.seq;
    let mut end = after.min(s.seq);
    let mut events = s.events.iter().filter(|e| e.id > after).filter(matches);
    let rows: Vec<_> = events
        .by_ref()
        .take(limit)
        .map(|e| {
            end = e.id;
            json!({"id":e.id,"ageMs":e.time.elapsed().as_millis(),"kind":e.kind,"data":e.data})
        })
        .collect();
    let more = events.next().is_some();
    if !more {
        end = s.seq
    }
    Ok(json!({"marker":s.marker(),"events":rows,"cursor":end,"more":more,"gap":gap}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn factored_roster_preserves_missing_fields_and_reader_provenance() {
        let row = json!({"hud":[1,"two"],"food":5,"inventory":null,"marker":{},"paperMarker":{},
            "cursor":7,"tick":11,"evidence":{"epoch":3},"source":"paper","ref":"a","lastPacketMs":9});
        let mut second = row.clone();
        let other = second.as_object_mut().unwrap();
        other.remove("inventory");
        other.insert("food".into(), 4.into());
        other.insert("moving".into(), true.into());
        let rows = vec![("a".into(), row), ("b".into(), second)];
        let full = roster(rows.clone(), false);
        assert!(full.get("common").is_none());
        let mut packed = roster(rows, true);
        assert_eq!(packed["common"], json!({"hud":[1,"two"]}));
        let shared = packed.as_object_mut().unwrap().remove("common").unwrap();
        for row in packed["players"].as_object_mut().unwrap().values_mut() {
            row.as_object_mut()
                .unwrap()
                .extend(shared.as_object().unwrap().clone());
        }
        assert_eq!(packed, full);
    }
}

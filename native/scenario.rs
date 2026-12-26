//! Validate a bounded, non-transactional workflow before sending anything.
//! Adjacent steps in a named group run concurrently on distinct players.
use crate::{
    action::{Action, Request as ActionRequest},
    config::{Config, identifier},
    expect::{Expect, timeout},
    ledger::Ledger,
    scene::{Scan, Tile},
    server::{Fault, Outcome, parse},
    state::{Player, lock},
};
use futures_util::{
    future::join_all,
    stream::{FuturesUnordered, StreamExt},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio_util::sync::CancellationToken;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Step {
    player: String,
    // Routes exist only during expansion. Keep the executable steps small.
    route: Option<Box<Route>>,
    capture: Option<Tile>,
    sample: Option<crate::observer::Sample>,
    together: Option<String>,
    action: Option<Action>,
    expect: Option<Expect>,
    timeout_ms: Option<u64>,
    marker: Option<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Workflow {
    #[serde(default)]
    join: bool,
    #[serde(default)]
    details: bool,
    #[serde(default)]
    summary: bool,
}

mod route;
use route::Route;

fn validate(steps: &mut [Step], cfg: &Config, players: &[Arc<Player>]) -> Outcome<Vec<usize>> {
    let mut samples = 0;
    let mut group = None;
    let mut names = HashSet::new();
    let mut participants = HashSet::new();
    let mut seen = HashSet::new();
    let mut menus: Vec<Option<bool>> = vec![None; cfg.players.len()];
    for (i, s) in steps.iter_mut().enumerate() {
        let mut check = || -> Outcome<usize> {
            let index = cfg
                .players
                .iter()
                .position(|name| name == &s.player)
                .ok_or("PLAYER_NOT_CONFIGURED")?;
            if s.capture.is_some() {
                if s.action.is_some() || s.sample.is_some() || s.expect.is_some() {
                    return Err("INVALID_CAPTURE".into());
                }
                timeout(s.timeout_ms)?;
                return Ok(index);
            }
            if let Some(read) = &s.sample {
                if s.action.is_some() || s.expect.is_some() || s.timeout_ms.is_some() {
                    return Err("INVALID_SAMPLE".into());
                }
                samples += 1;
                if samples > 8 {
                    return Err("SAMPLE_LIMIT".into());
                }
                read.validate(&players[index])?;
                // Sampling does not create or consume a menu reference.
                return Ok(index);
            }
            if s.action.is_none() && s.expect.is_none() {
                return Err("EMPTY_STEP".into());
            }
            if let Some(action) = &mut s.action {
                action.validate(cfg, &players[index])?;
                if action.window_ref().is_some_and(|r| r == "$menu") {
                    let has_slot = menus[index].ok_or("MENU_EXPECTATION_REQUIRED")?;
                    if !has_slot && matches!(action, Action::Click { slot: None, .. }) {
                        return Err("SLOT_REQUIRED".into());
                    }
                }
            }
            if let Some(expect) = &s.expect {
                expect.validate(cfg.observer, &players[index].db)?
            }
            timeout(s.timeout_ms)?;
            menus[index] = s
                .expect
                .as_ref()
                .filter(|e| e.has_ref())
                .map(|e| matches!(e, Expect::Menu { .. }));
            Ok(index)
        };
        let idx = check().map_err(|mut e| {
            e.0["step"] = i.into();
            e
        })?;
        if group != s.together.as_deref() || group.is_none() {
            group = s.together.as_deref();
            if let Some(label) = group
                && (!identifier(label, 32) || !seen.insert(label))
            {
                return Err("INVALID_GROUP".into());
            }
            names.clear();
        }
        if !names.insert(idx) {
            return Err("REPEATED_PLAYER_IN_GROUP".into());
        }
        participants.insert(idx);
    }
    let mut indices: Vec<_> = participants.into_iter().collect();
    indices.sort_unstable();
    Ok(indices)
}

struct Lanes<'a>(Vec<&'a Player>);
impl Drop for Lanes<'_> {
    fn drop(&mut self) {
        for p in &self.0 {
            *lock(&p.active) = None
        }
    }
}

enum Completion {
    Result(Value),
    Scan(Scan),
}

async fn step(
    p: &Player,
    s: Step,
    g: u64,
    index: usize,
    scan: Option<Scan>,
) -> Outcome<Completion> {
    let (since, marker) = {
        let state = p.state();
        state.check(g)?;
        let marker = (s.marker.is_some() || s.action.is_some()).then(|| state.marker());
        if s.marker.is_some() && s.marker != marker {
            return Err("STALE_MARKER".into());
        }
        (state.seq, marker)
    };
    if let Some(tile) = s.capture {
        let scan = scan.ok_or("CAPTURE_INCOMPLETE")?;
        return scan
            .record(p, g, index, tile, timeout(s.timeout_ms)?)
            .await
            .map(Completion::Scan);
    }
    let body = if let Some(sample) = s.sample {
        sample.read(p, g).await
    } else if let Some(action) = s.action {
        let request = ActionRequest {
            action,
            expect: s.expect,
            timeout_ms: s.timeout_ms,
            marker,
        };
        request.run(p).await
    } else {
        let expectation = s.expect.ok_or("EMPTY_STEP")?;
        expectation.wait(p, g, timeout(s.timeout_ms)?, since).await
    }?;
    Ok(Completion::Result(body))
}

async fn groups(
    steps: Vec<Step>,
    players: &[Arc<Player>],
    indices: &[usize],
    cfg: Arc<Config>,
    join: bool,
    done: &mut Vec<(usize, Value)>,
    pending: &mut Vec<(usize, usize)>,
) -> Outcome {
    let mut scans = Scan::plan(
        players.len(),
        indices.iter().flat_map(|&idx| {
            let owner = &players[idx].name;
            steps
                .iter()
                .filter(move |s| s.player == *owner)
                .filter_map(move |s| s.capture.map(|t| (idx, t)))
        }),
    )?;
    if join {
        for result in join_all(indices.iter().map(|&idx| players[idx].join(cfg.clone()))).await {
            result?;
        }
    }
    let mut epochs: Vec<_> = players.iter().map(|p| p.state().generation).collect();
    for &idx in indices {
        let checked = players[idx].state().check(epochs[idx]);
        checked.map_err(|e| Fault::from(e).connection(&players[idx]))?;
    }
    for (i, s) in steps.iter().enumerate() {
        if let Some(marker) = &s.marker {
            let p = players
                .iter()
                .find(|p| p.name == s.player)
                .ok_or("PLAYER_NOT_CONFIGURED")?;
            if *marker != p.state().marker() {
                return Err(
                    Fault(json!({"ok":false,"error":"STALE_MARKER","step":i})).connection(p)
                );
            }
        }
    }
    let mut menus: Vec<Option<(String, Option<u16>)>> = vec![None; players.len()];
    let mut steps = steps.into_iter().enumerate().peekable();
    let mut staged = Vec::new();
    // Drain every group completely. Later pushes reuse the empty queue.
    let mut tasks = FuturesUnordered::new();
    while steps.peek().is_some() {
        // A group is polled only after all of its window references resolve.
        // Cancellation drops every in-flight step before releasing the lanes.
        while let Some((i, mut s)) = steps.next() {
            let more = s.together.is_some()
                && steps
                    .peek()
                    .is_some_and(|(_, next)| s.together == next.together);
            let idx = cfg
                .players
                .iter()
                .position(|name| name == &s.player)
                .ok_or("PLAYER_NOT_CONFIGURED")?;
            if let Some(r) = s.action.as_mut().and_then(Action::window_ref)
                && r == "$menu"
            {
                let (reference, matched_slot) = menus[idx]
                    .take()
                    .ok_or_else(|| Fault(json!({"ok":false,"error":"STALE_WINDOW","step":i})))?;
                *r = reference;
                if let Some(Action::Click { slot, .. }) = &mut s.action
                    && slot.is_none()
                {
                    *slot = matched_slot;
                }
            }
            if s.action.is_some() {
                staged.push((i, idx));
            }
            let (player, epoch) = (&players[idx], epochs[idx]);
            let scan = if s.capture.is_some() {
                scans[idx].take()
            } else {
                None
            };
            tasks.push(async move {
                let menu = matches!(s.expect, Some(Expect::Menu { .. }));
                let result = step(player, s, epoch, i, scan).await;
                (i, idx, menu, result)
            });
            if !more {
                break;
            }
        }
        // Only a fully prepared group may have sent writes. Keep unresolved
        // indices outside the futures so timeouts and cancellation retain them.
        std::mem::swap(&mut staged, pending);
        while let Some((i, idx, menu, value)) = tasks.next().await {
            match value {
                Ok(Completion::Scan(scan)) => {
                    scans[idx] = Some(scan);
                    done.push((i, json!({"captured":true,"player":players[idx].name})));
                }
                Ok(Completion::Result(v)) => {
                    pending.retain(|(n, _)| *n != i);
                    if v.get("sample").is_some() {
                        done.push((i, v));
                        continue;
                    }
                    if let Some(g) = v["marker"]["generation"].as_u64() {
                        epochs[idx] = g;
                    }
                    let condition = v.get("condition").unwrap_or(&v);
                    let matched_slot = if menu {
                        condition["observed"]
                            .as_u64()
                            .and_then(|i| u16::try_from(i).ok())
                    } else {
                        None
                    };
                    menus[idx] = condition["ref"]
                        .as_str()
                        .map(|r| (r.to_owned(), matched_slot));
                    done.push((i, v));
                }
                Err(mut e) => {
                    e.0["step"] = i.into();
                    e.0["player"] = players[idx].name.as_str().into();
                    return Err(e.connection(&players[idx]));
                }
            }
        }
    }
    let mut scenes = serde_json::Map::new();
    for (idx, scan) in scans.into_iter().enumerate() {
        if let Some(scan) = scan {
            scenes.insert(players[idx].name.clone(), scan.finish(&players[idx])?);
        }
    }
    Ok(scenes.into())
}

pub async fn run(
    args: Value,
    players: &[Arc<Player>],
    cfg: Arc<Config>,
    ledger: &Mutex<Ledger>,
    ct: &CancellationToken,
) -> Outcome {
    let mut args = args;
    let params = args.as_object_mut().ok_or("REQUEST_ID_REQUIRED")?;
    let id = params.remove("requestId").ok_or("REQUEST_ID_REQUIRED")?;
    let id = id.as_str().ok_or("REQUEST_ID_REQUIRED")?;
    let checkpoint = params.remove("markersFrom");
    // The transport already owns this array. Let route expansion consume
    // it directly instead of deserializing all the nested Values twice.
    let Some(Value::Array(steps)) = params.remove("steps") else {
        return Err("INVALID_ARGUMENTS".into());
    };
    let Workflow {
        join,
        details,
        summary,
    } = parse(args)?;
    if details && summary {
        return Err("INVALID_ARGUMENTS".into());
    }
    let mut steps = route::expand(steps, details)?;
    let indices = validate(&mut steps, &cfg, players)?;
    let prior = if let Some(key) = checkpoint.as_ref() {
        if join {
            return Err("MARKERS_WITH_JOIN".into());
        }
        let previous = lock(ledger).scenario_markers(key.as_str().ok_or("INVALID_REQUEST_ID")?)?;
        // Bind each actor's first expanded step. The ordinary preflight
        // checks every marker before any group is polled. Later intentional
        // world changes follow the same rules as individual step markers.
        let mut seen = HashSet::new();
        for (i, s) in steps.iter_mut().enumerate() {
            if !seen.insert(s.player.as_str()) {
                continue;
            }
            let marker = previous.get(&s.player).ok_or("MARKER_REQUIRED")?;
            if s.marker.as_ref().is_some_and(|other| other != marker) {
                return Err(Fault(
                    json!({"ok":false,"error":"STALE_MARKER","step":i,"player":s.player}),
                ));
            }
            s.marker = Some(marker.clone());
        }
        Some(previous)
    } else {
        None
    };
    let mut lanes = Lanes(vec![]);
    let stop = ct.child_token();
    for &idx in &indices {
        let p = &players[idx];
        let mut active = lock(&p.active);
        if active.is_some() {
            return Err("PLAYER_BUSY".into());
        }
        *active = Some((id.to_owned(), stop.clone()));
        lanes.0.push(p)
    }
    let mut done = Vec::with_capacity(steps.len());
    let mut pending = Vec::new();
    let result = tokio::select! {
        biased;
        _=stop.cancelled()=>Err(Fault::from("CANCELLED")),
        value=tokio::time::timeout(Duration::from_secs(60),groups(steps,players,&indices,cfg,join,&mut done,&mut pending))=>value.unwrap_or_else(|_|Err("SCENARIO_TIMEOUT".into()))
    };
    done.sort_unstable_by_key(|(i, _)| *i);
    if let Err(mut e) = result {
        e.0["completed"] = json!(done.iter().map(|(i, _)| *i).collect::<Vec<_>>());
        if !pending.is_empty() {
            e.0["reconcile"] = Value::Array(
                pending
                    .into_iter()
                    .map(|(i, idx)| json!({"step":i,"player":players[idx].name}))
                    .collect(),
            );
        }
        let uncertain: Vec<_> = done
            .iter()
            .filter_map(|(i, v)| {
                matches!(
                    v["effect"]["status"].as_str(),
                    Some("unconfirmed" | "predicted")
                )
                .then_some(*i)
            })
            .collect();
        if !uncertain.is_empty() {
            e.0["unconfirmed"] = json!(uncertain);
        }
        e.0["effect"] = json!({"status":"unconfirmed","rollback":false});
        return Err(e);
    }
    let scenes = result?;
    let mut result = json!({"completed":done.len()});
    result["markers"] = Value::Object(
        indices
            .iter()
            .map(|&i| (players[i].name.clone(), players[i].state().marker()))
            .collect(),
    );
    if scenes.as_object().is_some_and(|s| !s.is_empty()) {
        result["scenes"] = scenes;
    }
    // Keep an earlier marker when a later step changed the session.
    for (_, v) in &mut done {
        if let Some(sample) = v.get_mut("sample").and_then(Value::as_object_mut)
            && sample["player"]
                .as_str()
                .is_some_and(|name| sample["marker"] == result["markers"][name])
        {
            sample.remove("marker");
        }
    }
    if let (Some(key), Some(previous)) = (checkpoint, prior)
        && let Some(map) = result["markers"].as_object()
        && map.iter().all(|(p, m)| previous.get(p) == Some(m))
    {
        result.as_object_mut().unwrap().remove("markers");
        result["markersFrom"] = key;
    }
    if summary {
        let mut samples = Vec::new();
        let mut counts = std::collections::BTreeMap::new();
        let mut uncertain = Vec::new();
        let mut contacts = std::collections::BTreeMap::new();
        for (i, v) in &mut done {
            if v["captured"] == true {
                continue;
            }
            if let Some(sample) = v.get_mut("sample") {
                let mut row = sample.take();
                row["step"] = (*i).into();
                samples.push(row);
                continue;
            }
            let status = if v["matched"] == true {
                &v["source"]
            } else {
                &v["effect"]["status"]
            };
            let status = status.as_str().unwrap_or("unconfirmed");
            *counts.entry(status).or_insert(0_u32) += 1;
            if let Some(method) = v["contact"]["method"].as_str() {
                *contacts.entry(method).or_insert(0_u32) += 1;
            }
            if matches!(status, "unconfirmed" | "predicted") {
                uncertain.push(*i);
            }
        }
        if !samples.is_empty() {
            result["samples"] = Value::Array(samples);
        }
        result["counts"] = json!(counts);
        if !contacts.is_empty() {
            result["contacts"] = json!(contacts);
        }
        result["evidenceScope"] = "conditions".into();
        if !uncertain.is_empty() {
            result["unconfirmed"] = json!(uncertain);
        }
        return Ok(result);
    }
    result["steps"] = Value::Array(
        done.into_iter()
            .map(|(_, mut v)| {
                if details || v.get("sample").is_some() {
                    return v;
                }
                if v["captured"] == true {
                    return "captured".into();
                }
                let status = if v["matched"] == true {
                    v.get_mut("source")
                } else {
                    v.get_mut("effect").and_then(|e| e.get_mut("status"))
                };
                status.map(Value::take).unwrap_or_default()
            })
            .collect(),
    );
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::task::{Context, Poll, Waker};

    #[tokio::test]
    async fn a_late_player_holds_the_next_group_and_results_stay_in_input_order() {
        let cfg: Config = serde_json::from_value(json!({
            "version":"26.3","host":"127.0.0.1","auth":"offline","players":["One","Two"]
        }))
        .unwrap();
        let db = Arc::new(crate::registry::Registry::load("26.3").unwrap());
        let players: Vec<_> = cfg
            .players
            .iter()
            .map(|name| {
                let p = Arc::new(Player::new(name, db.clone(), &cfg));
                p.state().position = Some([0., 64., 0.]);
                p.state().connected = true;
                p
            })
            .collect();
        let wait =
            |name, group| json!({"player":name,"together":group,"expect":{"op":"ticks","count":1}});
        let args = json!({"requestId":"relay","details":true,"steps":[
            wait("One","a"),wait("Two","a"),wait("Two","b"),wait("One","b")
        ]});
        let ledger = Mutex::new(Ledger::default());
        let stop = CancellationToken::new();
        let mut job = std::pin::pin!(run(args, &players, Arc::new(cfg), &ledger, &stop));
        let mut cx = Context::from_waker(Waker::noop());
        let advance = |i: usize, ticks| {
            players[i].state().tick += ticks;
            players[i].notify();
        };
        assert!(job.as_mut().poll(&mut cx).is_pending());
        advance(0, 1);
        assert!(job.as_mut().poll(&mut cx).is_pending());
        // The extra tick cannot count towards group B before Two finishes A.
        advance(0, 1);
        advance(1, 2);
        assert!(job.as_mut().poll(&mut cx).is_pending());
        advance(1, 1);
        assert!(job.as_mut().poll(&mut cx).is_pending());
        advance(0, 3);
        let Poll::Ready(Ok(result)) = job.as_mut().poll(&mut cx) else {
            panic!("both groups should have finished")
        };
        assert_eq!(result["completed"], 4);
        let observed: Vec<_> = result["steps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["observed"].as_u64().unwrap())
            .collect();
        assert_eq!(observed, [1, 2, 1, 3]);
        assert!(players.iter().all(|p| lock(&p.active).is_none()));
    }
}

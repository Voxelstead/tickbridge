//! Validate a bounded, non-transactional workflow before sending anything.
//! Adjacent steps in a named group run concurrently on distinct players.
use crate::{
    action::{Action, Request as ActionRequest},
    config::{Config, identifier},
    expect::{Expect, timeout},
    server::{Fault, Outcome, parse},
    state::{Player, lock},
};
use futures_util::{
    future::join_all,
    stream::{FuturesUnordered, StreamExt},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashSet, sync::Arc, time::Duration};
use tokio_util::sync::CancellationToken;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Step {
    player: String,
    together: Option<String>,
    action: Option<Action>,
    expect: Option<Expect>,
    timeout_ms: Option<u64>,
    marker: Option<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Workflow {
    steps: Vec<Step>,
    #[serde(default)]
    join: bool,
    #[serde(default)]
    details: bool,
}

fn validate(steps: &mut [Step], cfg: &Config) -> Outcome<Vec<usize>> {
    if !(1..=24).contains(&steps.len()) {
        return Err("SCENARIO_LENGTH".into());
    }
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
            if s.action.is_none() && s.expect.is_none() {
                return Err("EMPTY_STEP".into());
            }
            if let Some(action) = &mut s.action {
                action.validate(cfg)?;
                if action.window_ref().is_some_and(|r| r == "$menu") {
                    let has_slot = menus[index].ok_or("MENU_EXPECTATION_REQUIRED")?;
                    if !has_slot && matches!(action, Action::Click { slot: None, .. }) {
                        return Err("SLOT_REQUIRED".into());
                    }
                }
            }
            if let Some(expect) = &s.expect {
                expect.validate(cfg.observer)?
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

async fn step(p: &Player, s: Step, g: u64) -> Outcome {
    let (since, marker) = {
        let state = p.state();
        state.check(g)?;
        if s.marker.as_ref().is_some_and(|v| *v != state.marker()) {
            return Err("STALE_MARKER".into());
        }
        (state.seq, state.marker())
    };
    if let Some(action) = s.action {
        let request = ActionRequest {
            action,
            expect: s.expect,
            timeout_ms: s.timeout_ms,
            marker: Some(marker),
        };
        request.run(p).await
    } else {
        let expectation = s.expect.ok_or("EMPTY_STEP")?;
        expectation.wait(p, g, timeout(s.timeout_ms)?, since).await
    }
}

async fn groups(
    steps: Vec<Step>,
    players: &[Arc<Player>],
    indices: &[usize],
    cfg: Arc<Config>,
    join: bool,
    done: &mut Vec<(usize, Value)>,
) -> Outcome<()> {
    if join {
        for result in join_all(indices.iter().map(|&idx| players[idx].join(cfg.clone()))).await {
            result?;
        }
    }
    let mut epochs: Vec<_> = players.iter().map(|p| p.state().generation).collect();
    for &idx in indices {
        players[idx].state().check(epochs[idx])?
    }
    for (i, s) in steps.iter().enumerate() {
        if let Some(marker) = &s.marker {
            let p = players
                .iter()
                .find(|p| p.name == s.player)
                .ok_or("PLAYER_NOT_CONFIGURED")?;
            if *marker != p.state().marker() {
                return Err(Fault(json!({"ok":false,"error":"STALE_MARKER","step":i})));
            }
        }
    }
    let mut menus: Vec<Option<(String, Option<u16>)>> = vec![None; players.len()];
    let mut steps = steps.into_iter().enumerate().peekable();
    while steps.peek().is_some() {
        // A group is polled only after all of its window references resolve.
        // Cancellation drops every in-flight step before releasing the lanes.
        let mut tasks = FuturesUnordered::new();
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
            let (player, epoch) = (&players[idx], epochs[idx]);
            tasks.push(async move {
                let menu = matches!(s.expect, Some(Expect::Menu { .. }));
                let result = step(player, s, epoch).await;
                (i, idx, menu, result)
            });
            if !more {
                break;
            }
        }
        while let Some((i, idx, menu, value)) = tasks.next().await {
            match value {
                Ok(v) => {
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
                    return Err(e);
                }
            }
        }
    }
    Ok(())
}

pub async fn run(
    args: Value,
    players: &[Arc<Player>],
    cfg: Arc<Config>,
    ct: &CancellationToken,
) -> Outcome {
    let mut args = args;
    let id = args
        .as_object_mut()
        .and_then(|v| v.remove("requestId"))
        .ok_or("REQUEST_ID_REQUIRED")?;
    let id = id.as_str().ok_or("REQUEST_ID_REQUIRED")?;
    let Workflow {
        mut steps,
        join,
        details,
    } = parse(args)?;
    let indices = validate(&mut steps, &cfg)?;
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
    let mut done = Vec::new();
    let result = tokio::select! {
        biased;
        _=stop.cancelled()=>Err(Fault::from("CANCELLED")),
        value=tokio::time::timeout(Duration::from_secs(60),groups(steps,players,&indices,cfg,join,&mut done))=>value.unwrap_or_else(|_|Err("SCENARIO_TIMEOUT".into()))
    };
    done.sort_unstable_by_key(|(i, _)| *i);
    if let Err(mut e) = result {
        e.0["completed"] = json!(done.iter().map(|(i, _)| *i).collect::<Vec<_>>());
        e.0["effect"] = json!({"status":"unconfirmed","rollback":false});
        return Err(e);
    }
    let mut result = json!({"completed":done.len(),"markers":indices.iter().map(|&i|(
        players[i].name.clone(),players[i].state().marker())).collect::<serde_json::Map<_,_>>()});
    result["steps"] = Value::Array(
        done.into_iter()
            .map(|(_, v)| {
                if details {
                    return v;
                }
                if v["matched"] == true {
                    return v["source"].clone();
                }
                v["effect"]["status"].clone()
            })
            .collect(),
    );
    Ok(result)
}

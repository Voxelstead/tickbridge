//! A finite grid walk compiles to ordinary checked steps. No alternate write
//! path. Validate every direction, target, grant, group and proof before join.
use super::{Action, Expect, Outcome, Step};
use crate::server::parse;
use crate::{
    action::Side,
    expect::Clock,
    navigation::{Destination, Waypoint, valid},
    world::Pos,
};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub(super) enum Route {
    Via { via: Vec<Waypoint>, source: Clock },
    Grid(GridSteps),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct GridSteps {
    from: Pos,
    moves: String,
    source: Clock,
    // At most one of place and dig. With neither, visit each waypoint.
    place: Option<String>,
    dig: Option<String>,
    ms: Option<u16>,
    against: Option<Side>,
    #[serde(default)]
    aim: crate::aim::Aim,
    follow: Option<usize>,
}

fn waypoint(target: Waypoint, paper: bool, tolerance: f64) -> (Action, Expect) {
    let radius = Some(tolerance);
    let expect = if paper {
        Expect::PaperPosition {
            at: target.center(),
            radius,
        }
    } else {
        Expect::Position { at: target, radius }
    };
    (
        Action::Goto {
            at: Destination::Point(target),
            radius: Some(0),
        },
        expect,
    )
}

impl Route {
    fn steps(self, base: &Step) -> Outcome<Vec<Step>> {
        // Bound each variable-sized input before expanding repeated steps.
        if base.action.is_some()
            || base.sample.is_some()
            || base.capture.is_some()
            || base.expect.is_some()
            || base.player.len() > 16
            || base
                .marker
                .as_ref()
                .is_some_and(|v| v.to_string().len() > 128)
        {
            return Err("INVALID_ROUTE".into());
        }
        let mut out = vec![];
        let mut push = |action, expect| {
            out.push(Step {
                player: base.player.clone(),
                marker: base.marker.clone(),
                timeout_ms: base.timeout_ms,
                together: None,
                route: None,
                capture: None,
                sample: None,
                action: Some(action),
                expect: Some(expect),
            })
        };
        match self {
            Self::Via { via, source } => {
                if !(1..=24).contains(&via.len()) || via.iter().any(|at| !at.valid()) {
                    return Err("INVALID_ROUTE".into());
                }
                for at in via {
                    let (action, expect) = waypoint(at, matches!(source, Clock::Paper), 0.07);
                    push(action, expect);
                }
            }
            Self::Grid(grid) => grid.steps(push)?,
        }
        Ok(out)
    }
}

impl GridSteps {
    fn steps(self, mut push: impl FnMut(Action, Expect)) -> Outcome<()> {
        let edge = self.aim == crate::aim::Aim::Edge;
        if edge
            && (self.against.is_some()
                || self.follow.is_some_and(|n| n != 1)
                || self.place.is_none())
            || !valid(self.from)
            || !(1..=64).contains(&self.moves.len())
            || self.place.as_ref().is_some_and(|name| name.len() > 96)
            || self.dig.as_ref().is_some_and(|name| name.len() > 512)
            || self.place.is_some() && self.dig.is_some()
            || self.aim != crate::aim::Aim::Implicit && self.place.is_none() && self.dig.is_none()
            || self.ms.is_some() && self.dig.is_none()
            || (self.against.is_some() || self.follow.is_some()) && self.place.is_none()
            || self.follow.is_some_and(|n| !(1..=4).contains(&n))
        {
            return Err("INVALID_ROUTE".into());
        }
        let mut at = self.from;
        let paper = matches!(self.source, Clock::Paper);
        for (i, ch) in self.moves.bytes().enumerate() {
            let (axis, d, side) = match ch.to_ascii_lowercase() {
                b'n' => (2, -1, Side::South),
                b's' => (2, 1, Side::North),
                b'w' => (0, -1, Side::East),
                b'e' => (0, 1, Side::West),
                b'u' => (1, 1, Side::Down),
                b'd' => (1, -1, Side::Up),
                _ => return Err("INVALID_ROUTE".into()),
            };
            if edge && axis == 1 {
                return Err("INVALID_ROUTE".into());
            }
            at[axis] += d;
            let block = |expected| {
                if paper {
                    Expect::PaperBlock {
                        at,
                        expected,
                        sync: true,
                    }
                } else {
                    Expect::Block { at, expected }
                }
            };
            if let Some(item) = &self.place {
                push(
                    Action::Place {
                        at,
                        aim: self.aim,
                        item: item.clone(),
                        against: Some(self.against.unwrap_or(side)),
                    },
                    block(item.clone()),
                );
                if !edge
                    && !self
                        .follow
                        .is_some_and(|n| (i + 1) % n == 0 || i + 1 == self.moves.len())
                {
                    continue;
                }
            } else if let Some(expected) = &self.dig {
                push(
                    Action::Dig {
                        at,
                        aim: self.aim,
                        expected: expected.clone(),
                        ms: self.ms,
                    },
                    block("air".into()),
                );
                continue;
            }
            let mut feet = at;
            if self.place.is_some() {
                feet[1] += 1;
            }
            let (action, expect) = waypoint(feet.into(), paper, 0.34);
            push(action, expect)
        }
        Ok(())
    }
}

// Expand explicitly listed players on the same barrier. The session
// marker belongs to one player, so guarded steps must still be separate.
// Decode the shared body by reference. Never clone arbitrary input trees.
fn participants(mut body: Value) -> Outcome<Vec<Step>> {
    let Some(Value::Array(names)) = body.get_mut("player") else {
        return Ok(vec![parse(body)?]);
    };
    let names = std::mem::take(names);
    if !(2..=8).contains(&names.len())
        || !body["marker"].is_null()
        || names
            .iter()
            .any(|name| name.as_str().is_none_or(|s| s.len() > 16))
    {
        return Err("INVALID_PLAYERS".into());
    }
    names
        .into_iter()
        .map(|name| {
            body["player"] = name;
            Step::deserialize(&body).map_err(|_| "INVALID_ARGUMENTS".into())
        })
        .collect()
}

// Transpose adjacent routes into barriers. Internal names are generated
// for *all* groups, so user labels cannot alias a generated barrier.
pub(super) fn expand(steps: Vec<Value>, details: bool) -> Outcome<Vec<Step>> {
    if !(1..=24).contains(&steps.len()) {
        return Err("SCENARIO_LENGTH".into());
    }
    if steps
        .iter()
        .all(|s| s["route"].is_null() && !s["player"].is_array())
    {
        let mut out = Vec::with_capacity(steps.len());
        for step in steps {
            out.push(parse(step)?);
        }
        return Ok(out);
    }
    let mut steps = steps.into_iter().peekable();
    let mut out = Vec::new();
    let mut labels = HashSet::new();
    let limit = if details { 24 } else { 96 };
    while let Some(mut item) = steps.next() {
        let group = item["together"].as_str().map(str::to_owned);
        if let Some(label) = &group
            && (!crate::config::identifier(label, 32) || !labels.insert(label.clone()))
        {
            return Err("INVALID_GROUP".into());
        }
        let mut lanes = Vec::new();
        let mut width = 0;
        loop {
            for mut step in participants(item)? {
                let items = match step.route.take() {
                    Some(r) => r.steps(&step)?,
                    None => vec![step],
                };
                if width != 0 && items.len() != width {
                    return Err("UNEQUAL_ROUTES".into());
                }
                width = items.len();
                if out.len() + (lanes.len() + 1) * width > limit {
                    return Err("SCENARIO_LENGTH".into());
                }
                lanes.push(items.into_iter());
            }
            if group.is_none()
                || steps
                    .peek()
                    .is_none_or(|s| s["together"].as_str() != group.as_deref())
            {
                break;
            }
            item = steps.next().ok_or("INVALID_GROUP")?;
        }
        for _ in 0..width {
            let label = (lanes.len() > 1).then(|| out.len().to_string());
            for lane in &mut lanes {
                let mut s = lane.next().ok_or("INVALID_ROUTE")?;
                s.together.clone_from(&label);
                out.push(s);
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn roster_respects_barriers_and_expansion_budgets() {
        let run = |who: Value, count: usize, details| {
            expand(
                vec![
                    json!({"player":who,"together":"A","route":{"via":vec![[1,2,3];count],"source":"client"}}),
                    json!({"player":"Three","together":"A","route":{"via":vec![[1,2,3];count],"source":"client"}}),
                    json!({"player":["Two","One"],"expect":{"op":"closed"}}),
                ],
                details,
            )
        };
        let steps = run(json!(["One", "Two"]), 2, true).unwrap();
        assert_eq!(steps.len(), 8);
        let names = steps.iter().map(|s| s.player.as_str()).collect::<Vec<_>>();
        assert_eq!(
            names,
            ["One", "Two", "Three", "One", "Two", "Three", "Two", "One"]
        );
        assert_eq!(steps[0].together, steps[2].together);
        assert!(steps[3].together.is_some());
        assert_ne!(steps[0].together, steps[3].together);
        assert_ne!(steps[3].together, steps[6].together);
        assert_eq!(steps[6].together, steps[7].together);
        for who in [
            json!([]),
            json!(["One"]),
            json!(["One", 0]),
            json!(["x".repeat(17), "y"]),
            json!(vec!["X"; 9]),
        ] {
            assert!(run(who, 1, false).is_err());
        }
        assert!(run(json!(["One", "Two"]), 8, true).is_err());
        assert!(run(json!(["One", "Two", "Four"]), 24, false).is_err());
        assert!(
            expand(
                vec![json!({"player":["One","Two"],"marker":{},"sample":["vitals"]})],
                false
            )
            .is_err()
        );
    }

    #[test]
    fn exact_waypoints_use_the_same_groups_markers_and_observer_conditions() {
        let run = |via: serde_json::Value| {
            expand(serde_json::from_value(json!([
            {"player":"One","marker":{"session":"test"},"route":{"via":via,"source":"paper"}}
        ])).unwrap(),false)
        };
        for bad in [
            json!([]),
            json!(vec![[1, 2, 3]; 25]),
            json!([[0, 1.123, 3]]),
            json!([[0, 1, 30000000]]),
        ] {
            assert!(run(bad).is_err())
        }
        let mixed = json!({"via":[[1,1,1]],"source":"client","moves":"n","from":[0,0,0]});
        assert!(serde_json::from_value::<Route>(mixed).is_err());
        for patch in [
            json!({"player":"a".repeat(256)}),
            json!({"marker":{"session":"x".repeat(256)}}),
        ] {
            let mut input = json!({"player":"One","route":{"via":[[1,2,3]],"source":"client"}});
            input
                .as_object_mut()
                .unwrap()
                .extend(patch.as_object().unwrap().clone());
            assert!(expand(vec![input], false).is_err());
        }
        let steps = run(json!([[0, 0, 0], [-5, 1.5, 2]])).unwrap();
        assert_eq!(steps.len(), 2);
        assert!(matches!(
            steps[1].expect,
            Some(Expect::PaperPosition {
                at: [-4.5, 1.5, 2.5],
                radius: Some(0.07)
            })
        ));
        assert_eq!(steps[1].marker, Some(json!({"session":"test"})));
        let db = crate::registry::Registry::load("26.3").unwrap();
        let mut cfg:crate::config::Config=serde_json::from_value(json!({"host":"127.0.0.1","auth":"offline","players":["One"],"version":"26.3","observer":true,"allow":[]})).unwrap();
        let players = vec![std::sync::Arc::new(crate::state::Player::new(
            "One",
            std::sync::Arc::new(db),
            &cfg,
        ))];
        let mut steps = steps;
        assert!(super::super::validate(&mut steps, &cfg, &players).is_err());
        cfg.allow.push("move".into());
        super::super::validate(&mut steps, &cfg, &players).unwrap();
        cfg.observer = false;
        assert!(super::super::validate(&mut steps, &cfg, &players).is_err());
    }

    #[test]
    fn transpose_verified_routes_validate_all_grants_before_join() {
        let run = |moves: &str, details| {
            expand(serde_json::from_value(json!([
            {"player":"One","together":"pair","route":{"from":[0,0,0],"moves":moves,"place":"stone","follow":2,"source":"paper"}},
            {"player":"Two","together":"pair","route":{"from":[5,0,0],"moves":"NN","place":"stone","follow":2,"source":"paper"}}
        ])).unwrap(),details)
        };
        let db = crate::registry::Registry::load("26.3").unwrap();
        let mut steps = run("ES", false).unwrap();
        assert_eq!(steps.len(), 6);
        assert!(matches!(
            steps[2].action,
            Some(Action::Place {
                at: [1, 0, 1],
                against: Some(Side::North),
                ..
            })
        ));
        assert!(matches!(
            steps[4].expect,
            Some(Expect::PaperPosition {
                at: [1.5, 1., 1.5],
                ..
            })
        ));
        assert_eq!(steps[4].together, steps[5].together);
        let mut cfg:crate::config::Config=serde_json::from_value(json!({"host":"127.0.0.1","auth":"offline","players":["One","Two"],"version":"26.3","observer":true,"allow":["build"]})).unwrap();
        let db = std::sync::Arc::new(db);
        let players: Vec<_> = cfg
            .players
            .iter()
            .map(|name| std::sync::Arc::new(crate::state::Player::new(name, db.clone(), &cfg)))
            .collect();
        assert_eq!(
            super::super::validate(&mut steps, &cfg, &players)
                .unwrap_err()
                .0["step"],
            4
        );
        cfg.allow.push("move".into());
        assert_eq!(
            super::super::validate(&mut steps, &cfg, &players).unwrap(),
            vec![0, 1]
        );
        cfg.observer = false;
        assert!(super::super::validate(&mut steps, &cfg, &players).is_err());
        assert!(run("E?", false).is_err());
        assert!(run("E", false).is_err());
        assert!(run(&"E".repeat(64), true).is_err());
    }
}

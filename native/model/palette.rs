//! Oklab palette search. Optional ordered gradients expose the actual colour
//! error and the number of material changes rather than hiding that trade-off.
use super::{Block, Query, Registry, oklab, oklab_error as error};
use crate::server::Outcome;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Distinct {
    Color,
    Family,
}

type Lab = [f64; 3];

struct Sample<'a> {
    block: &'a Block,
    rgb: [u8; 3],
    lab: Lab,
}
fn nearest(samples: &[Sample<'_>], target: Lab) -> usize {
    (0..samples.len())
        .min_by(|&i, &j| error(samples[i].lab, target).total_cmp(&error(samples[j].lab, target)))
        .unwrap()
}

// Strictly increasing projection along the gradient. For each endpoint only
// the best eligible predecessor and best in-family predecessor can win.
// Equal-projection buckets enter the frontier together, never within a step.
fn sequence(samples: &[Sample<'_>], targets: &[Lab], penalty: f64) -> Option<Vec<usize>> {
    let n = samples.len();
    let projection: Vec<_> = samples
        .iter()
        .map(|s| {
            (0..3)
                .map(|k| s.lab[k] * (targets.last().unwrap()[k] - targets[0][k]))
                .sum::<f64>()
        })
        .collect();
    let mut order: Vec<_> = (0..n).collect();
    order.sort_by(|&i, &j| projection[i].total_cmp(&projection[j]));
    let mut cost: Vec<_> = samples.iter().map(|s| error(s.lab, targets[0])).collect();
    let mut paths = Vec::with_capacity(targets.len() - 1);
    let family = |i: usize| samples[i].block.swatch.family.as_ref();
    for &target in &targets[1..] {
        let mut next = vec![f64::INFINITY; n];
        let mut preceding = vec![0; n];
        let (mut best, mut families) = (None, BTreeMap::new());
        let mut eligible = 0;
        for &i in &order {
            while eligible < n && projection[order[eligible]] < projection[i] {
                let j = order[eligible];
                eligible += 1;
                if !cost[j].is_finite() {
                    continue;
                }
                let entry = (cost[j], j);
                if best.is_none_or(|v| entry < v) {
                    best = Some(entry);
                }
                let row = families.entry(family(j)).or_insert(entry);
                if entry < *row {
                    *row = entry;
                }
            }
            if let Some((score, prev)) = best {
                let mut candidate = (score + penalty.powi(2), prev);
                if let Some(&same) = families.get(family(i))
                    && same < candidate
                {
                    candidate = same;
                }
                next[i] = candidate.0 + error(samples[i].lab, target);
                preceding[i] = candidate.1;
            }
        }
        paths.push(preceding);
        cost = next;
    }
    let mut at = (0..n)
        .filter(|&i| cost[i].is_finite())
        .min_by(|&i, &j| cost[i].total_cmp(&cost[j]))?;
    let mut chosen = vec![at];
    for links in paths.iter().rev() {
        at = links[at];
        chosen.push(at);
    }
    chosen.reverse();
    Some(chosen)
}

fn metrics(samples: &[Sample<'_>], targets: &[Lab], choice: &[usize]) -> Value {
    let errors = choice
        .iter()
        .zip(targets)
        .map(|(&i, &t)| error(samples[i].lab, t));
    let rms = (errors.clone().sum::<f64>() / targets.len() as f64).sqrt();
    let max = errors.fold(0., f64::max).sqrt();
    let changes = choice
        .windows(2)
        .filter(|p| samples[p[0]].block.swatch.family != samples[p[1]].block.swatch.family)
        .count();
    let round = |x: f64| (x * 100.).round() / 100.;
    json!({"rms":round(rms),"max":round(max),"familyChanges":changes})
}

pub(super) fn lookup(
    db: &Registry,
    q: &Query,
    query: &str,
    offset: usize,
    limit: usize,
    mut out: Value,
) -> Outcome {
    let start = oklab(q.color.ok_or("COLOR_REQUIRED")?);
    let n = q.steps.unwrap_or(6);
    if (q.steps.is_some() || q.family_cost.is_some()) && q.to_color.is_none()
        || !(2..=32).contains(&n)
        || q.family_cost.is_some_and(|c| !(0.0..=100.0).contains(&c))
    {
        return Err("INVALID_GRADIENT".into());
    }
    let (axis, positive) = match q.face.as_deref().unwrap_or("top") {
        "top" => (1, true),
        "side" => (0, true),
        "bottom" => (1, false),
        _ => return Err("INVALID_FACE".into()),
    };
    if q.families
        .as_ref()
        .is_some_and(|v| v.is_empty() || v.len() > 16 || v.iter().any(|f| f.len() > 32))
        || q.form.as_ref().is_some_and(|s| s.len() > 32)
        || q.noise.is_some_and(|[a, b]| a < 0. || b > 100. || a > b)
    {
        return Err("INVALID_QUERY".into());
    }
    if q.distinct.is_some() && q.to_color.is_some() {
        return Err("INVALID_QUERY".into());
    }
    let expanded = q.expanded.unwrap_or(q.form.is_some());
    let mut choices = Vec::new();
    for b in &db.blocks {
        if !(if expanded {
            b.studio_state(b.default)
        } else {
            b.palette
        }) || !b.name.contains(query)
        {
            continue;
        }
        let sw = &b.swatch;
        if q.form
            .as_deref()
            .is_some_and(|form| sw.form.as_ref() != form)
            || q.noise
                .is_some_and(|[a, z]| sw.noise.is_none_or(|noise| noise < a || noise > z))
        {
            continue;
        }
        let rgb = b.face_color(b.default, axis, positive);
        choices.push(Sample {
            block: b,
            rgb,
            lab: oklab(rgb),
        });
    }
    // The full block, a slab and its stairs may all inherit the same
    // colour. Stable tie order also applies to the gradient solver.
    if expanded || db.profile.is_some() {
        choices.sort_by_key(|s| match s.block.swatch.source.as_ref() {
            "custom" => 0,
            "measured" => 1,
            "family" => 2,
            _ => 3,
        });
    }
    let mut baseline = None;
    let preview = q.preview.unwrap_or(false);
    let mut strip = Vec::new();
    let targets = q.to_color.map(|end| {
        let end = oklab(end);
        (0..n)
            .map(|i| {
                std::array::from_fn(|k| start[k] + (end[k] - start[k]) * i as f64 / (n - 1) as f64)
            })
            .collect::<Vec<_>>()
    });
    if let Some(t) = &targets
        && !choices.is_empty()
        && (q.family_cost.is_some() || q.families.is_some())
    {
        let raw: Vec<_> = t.iter().map(|&v| nearest(&choices, v)).collect();
        baseline = Some(metrics(&choices, t, &raw));
    }
    if let Some(families) = &q.families {
        choices.retain(|s| families.iter().any(|f| f == s.block.swatch.family.as_ref()));
    }
    if let Some(t) = &targets {
        if choices.is_empty() {
            return Err("NO_GRADIENT_MATCH".into());
        }
        let choice = if let Some(c) = q.family_cost {
            sequence(&choices, t, c).ok_or("NO_ORDERED_GRADIENT")?
        } else {
            t.iter().map(|&v| nearest(&choices, v)).collect()
        };
        out["gradient"] = json!(
            choice
                .iter()
                .map(|&i| &choices[i].block.name)
                .collect::<Vec<_>>()
        );
        if preview {
            strip.extend(choice.iter().map(|&i| choices[i].block));
        }
        if baseline.is_some() || q.details == Some(true) || preview {
            out["errorOklab100"] = metrics(&choices, t, &choice);
            if let Some(base) = baseline {
                out["nearestBeforeFamilyFilter"] = base;
            }
        }
    }
    choices.sort_by_cached_key(|s| error(s.lab, start).to_bits());
    if let Some(distinct) = &q.distinct {
        out["candidates"] = choices.len().into();
        match distinct {
            Distinct::Color => {
                let mut seen = HashSet::new();
                choices.retain(|s| seen.insert(s.rgb));
            }
            Distinct::Family => {
                let mut seen = HashSet::new();
                choices.retain(|s| seen.insert(s.block.swatch.family.as_ref()));
            }
        }
    }
    out["total"] = choices.len().into();
    if choices.len() > offset + limit {
        out["next"] = (offset + limit).into();
    }
    out["source"] = (if db.profile.is_some() {
        "customizedSwatches"
    } else if expanded {
        "studioSwatches"
    } else if q.face.is_some() {
        "measuredSwatches"
    } else {
        "measuredTopSwatches"
    })
    .into();
    if preview {
        if targets.is_none() {
            strip.extend(choices.iter().skip(offset).take(limit).map(|s| s.block));
        }
        if !strip.is_empty() {
            crate::render::board(db, &strip, targets.is_some(), &mut out)?;
        }
    }
    let details = q
        .details
        .unwrap_or(expanded || preview || q.distinct.is_some() || db.profile.is_some());
    if details {
        out["columns"] = json!([
            "block",
            "rgb",
            "family",
            "form",
            "source",
            "noise",
            "errorOklab100"
        ]);
    }
    out["matches"] = Value::Array(
        choices
            .iter()
            .skip(offset)
            .take(limit)
            .map(|s| {
                let b = s.block;
                if details {
                    json!([
                        b.name,
                        s.rgb,
                        b.swatch.family,
                        b.swatch.form,
                        b.swatch.source,
                        b.swatch.noise,
                        (error(s.lab, start).sqrt() * 100.).round() / 100.
                    ])
                } else {
                    json!([b.name, s.rgb])
                }
            })
            .collect(),
    );
    Ok(out)
}

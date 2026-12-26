//! Swatch provenance across a design or a projected frame. Sum all
//! states of a type before sorting. Page only the rows, never the totals.
use super::{Capture, Format};
use crate::{registry::Registry, world::UNKNOWN};
use serde_json::{Value, json};
use std::collections::BTreeMap;

// The identity operation is always implicit. Each array lists clockwise
// degrees, with the second applied after a local X reflection.
fn operations(mask: u8) -> Value {
    let angles = |start: i32, stop: i32| {
        (start..stop)
            .filter(|&i| mask & (1u8 << i) != 0)
            .map(|i| i % 4 * 90)
            .collect::<Vec<i32>>()
    };
    json!({"rotate":angles(1,4),"mirror":angles(4,8)})
}

pub(super) fn survey(
    c: &Capture,
    db: &Registry,
    format: Format,
    offset: usize,
    limit: usize,
    mut out: Value,
) -> Value {
    let grid = &c.grid;
    let mut counts = vec![0u32; db.states];
    let mut unique = Vec::new();
    let mut unknown = 0;
    let mut count = |i: usize, id: u16| {
        if id == UNKNOWN {
            unknown += 1;
            return;
        }
        let n = &mut counts[usize::from(id)];
        if *n == 0 && !matches!(format, Format::Materials) {
            unique.push((id, i));
        }
        *n += 1;
    };
    let orient = matches!(format, Format::Orientation);
    let scope = if orient && let Some(plan) = &c.plan {
        for &target in &plan.targets {
            let j = usize::from(target);
            count(j, grid.ids[j]);
        }
        "targets"
    } else {
        for (i, &id) in grid.ids.iter().enumerate() {
            count(i, id);
        }
        "volume"
    };
    if matches!(format, Format::Materials) {
        add(&mut out, db, &counts, offset, limit, true);
        return out;
    }

    let key = if orient {
        let mut blocked = 0;
        let mut limited = 0;
        let mut available = u8::MAX;
        let mut blocks = 0;
        unique.retain(|&(id, _)| {
            let b = db.block(id).unwrap();
            if b.air() {
                return false;
            }
            let n = counts[id as usize];
            blocks += n;
            let mask = db.orientations(b, id);
            available &= mask;
            if mask == u8::MAX {
                return false;
            }
            if mask == 1 {
                blocked += n;
            } else {
                limited += n;
            }
            true
        });
        out["orientation"] = json!({"scope":scope,"blocks":blocks,"blocked":blocked,"limited":limited,"unknown":unknown,
                    "columns":["state","blocks","firstLocal","reason","allowed"]});
        if unknown == 0 {
            out["orientation"]["allowed"] = operations(available);
        }
        "exceptions"
    } else {
        "palette"
    };
    unique.sort_unstable_by_key(|&(id, _)| (std::cmp::Reverse(counts[id as usize]), id));
    out["total"] = unique.len().into();
    if offset + limit < unique.len() {
        out["next"] = (offset + limit).into();
    }
    out[key] = Value::Array(
        unique
            .into_iter()
            .skip(offset)
            .take(limit)
            .map(|(id, i)| {
                let n = counts[id as usize];
                if !orient {
                    return json!([db.label(id), n]);
                }
                let b = db.block(id).unwrap();
                let mask = db.orientations(b, id);
                let reason = if mask > 1 {
                    "limited"
                } else if !b.studio_state(id) {
                    "outsideStudio"
                } else if db.collision(id).is_none() {
                    "unknownCollision"
                } else {
                    "noVerifiedOrbit"
                };
                json!([b.label(id), n, grid.local(i), reason, operations(mask)])
            })
            .collect(),
    );
    out
}

pub(crate) fn add(
    out: &mut Value,
    db: &Registry,
    counts: &[u32],
    offset: usize,
    limit: usize,
    cells: bool,
) {
    // Registry::load validates dense, contiguous state ranges.
    let mut types = Vec::new();
    let mut sources = BTreeMap::<_, (usize, u32)>::new();
    let mut families = BTreeMap::<_, u32>::new();
    let mut total = 0;
    for (i, b) in db.blocks.iter().enumerate() {
        if b.air() {
            continue;
        }
        let end = db
            .blocks
            .get(i + 1)
            .map_or(db.states, |next| usize::from(next.start));
        let n = counts[usize::from(b.start)..end].iter().sum::<u32>();
        if n == 0 {
            continue;
        }
        types.push((b, n));
        total += n;
        let entry = sources.entry(b.swatch.source.as_ref()).or_default();
        entry.0 += 1;
        entry.1 += n;
        *families.entry(b.swatch.family.as_ref()).or_default() += n;
    }
    types.sort_unstable_by_key(|(b, n)| (std::cmp::Reverse(*n), b.start));
    let measure = if cells { "blocks" } else { "firstHitPixels" };
    let mut summary = json!({
        "columns":["block",measure,"source","family","form"],
        "total":types.len(),(measure):total,
        "byFamily":families,
        "bySource":sources.into_iter().map(|(key,(k,n))|
            (key,json!({"types":k,(measure):n}))).collect::<BTreeMap<_,_>>()
    });
    let rows: Vec<_> = types
        .iter()
        .skip(offset)
        .take(limit)
        .map(|(b, n)| json!([b.name, n, b.swatch.source, b.swatch.family, b.swatch.form]))
        .collect();
    if cells && offset + rows.len() < types.len() {
        out["next"] = (offset + rows.len()).into();
    }
    summary["rows"] = rows.into();
    out["materials"] = summary;
}

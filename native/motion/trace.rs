//! Bound a motion reply by retaining *actual* samples. Split the segment
//! with the largest position error at the original tick, not the greatest
//! distance to the line (which loses acceleration even on a straight path).
use super::{Point, Value, json};
use crate::{navigation::distance, server::Outcome};
use serde::Deserialize;

pub(crate) const LIMIT: usize = 160;

#[derive(Clone, Copy)]
pub(super) struct Sample {
    pub at: Point,
    pub tick: u64,
}

impl Sample {
    fn json(self) -> Value {
        let [x, y, z] = self.at;
        json!([x, y, z, self.tick])
    }

    fn deviation(self, left: Self, right: Self) -> f64 {
        let t = (self.tick - left.tick) as f64 / (right.tick - left.tick) as f64;
        let predicted = std::array::from_fn(|i| left.at[i] + t * (right.at[i] - left.at[i]));
        distance(self.at, predicted)
    }
}

pub(crate) fn reduce(trace: &mut Value, budget: usize) -> Outcome<()> {
    let bad = "INVALID_OBSERVATION";
    let frames = trace["sampling"] == "clientTickEnd";
    if trace.get("sampling").is_some() && !frames
        || ["indices", "captured", "maxDeviation"]
            .iter()
            .any(|key| trace.get(*key).is_some())
    {
        return Err(bad.into());
    }
    if let Some(polls) = trace.get("polls") {
        let mut next = 0;
        let count = trace["positions"].as_array().ok_or(bad)?.len() as u64;
        for row in polls.as_array().ok_or(bad)? {
            let at = row.as_u64().ok_or(bad)?;
            if !frames || at < next || at >= count {
                return Err(bad.into());
            }
            next = at + 1;
        }
    }
    let rows = trace
        .get_mut("positions")
        .and_then(Value::as_array_mut)
        .filter(|a| a.len() <= LIMIT)
        .ok_or(bad)?;
    let count = rows.len();
    let mut points = Vec::<Sample>::with_capacity(count);
    let mut epoch = None;
    let mut previous = 0;
    for (i, row) in rows.iter().enumerate() {
        let (x, y, z, tick) = <(f64, f64, f64, i32)>::deserialize(row).map_err(|_| bad)?;
        // Normalize the signed Bukkit counter across wrap-around. Leave
        // the original wire ticks untouched in the selected rows.
        let tick = u64::try_from(tick.wrapping_sub(*epoch.get_or_insert(tick))).map_err(|_| bad)?;
        // Several received frames can share a server tick. Use ordinal
        // distance for that stream and retain the original server ticks.
        let p = Sample {
            at: [x, y, z],
            tick: if frames { i as u64 } else { tick },
        };
        if p.at.iter().any(|v| v.abs() > f64::from(i32::MAX))
            || tick < previous
            || (!frames && i != 0 && tick == previous)
        {
            return Err(bad.into());
        }
        previous = tick;
        points.push(p);
    }
    if let Some((selected, worst)) = select(&points, budget) {
        *rows = selected.iter().map(|&i| rows[i].take()).collect();
        if frames {
            trace["indices"] = json!(selected);
        }
        trace["captured"] = count.into();
        trace["maxDeviation"] = worst.into();
    }
    Ok(())
}

pub(super) fn sent(trace: &mut Value, points: &[Sample], budget: usize) {
    // Serialize only the selected steps. They describe packets that were
    // written, never server acknowledgement of a position.
    let rows = if let Some((selected, worst)) = select(points, budget) {
        trace["captured"] = points.len().into();
        trace["maxDeviation"] = worst.into();
        selected.into_iter().map(|i| points[i].json()).collect()
    } else {
        points.iter().map(|p| p.json()).collect()
    };
    trace["sent"] = Value::Array(rows);
}

fn select(points: &[Sample], budget: usize) -> Option<(Vec<usize>, f64)> {
    let count = points.len();
    if count <= budget {
        return None;
    }

    // At most 160 x 159 distances. No heap of candidates, recursion or
    // rounding of the output coordinates. Stop early on an exact fit.
    let mut selected = vec![0, count - 1];
    let worst = loop {
        let (mut max, mut split, mut slot) = (0., 0, 0);
        for (i, pair) in selected.windows(2).enumerate() {
            let (a, b) = (pair[0], pair[1]);
            for k in a + 1..b {
                let d = points[k].deviation(points[a], points[b]);
                if d > max {
                    (max, split, slot) = (d, k, i + 1);
                }
            }
        }
        if selected.len() >= budget || max == 0. {
            break max;
        }
        selected.insert(slot, split);
    };
    Some((selected, worst))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn retained_ticks_explain_slowdown_reversal_and_dwell() {
        // All points are on the x axis. A perpendicular error would be zero.
        let mut line = json!({"positions":[[0,0,0,0],[1,0,0,2],[4,0,0,3],[4,0,0,4],[2,0,0,8]]});
        let mut ends = line.clone();
        reduce(&mut ends, 2).unwrap();
        assert_eq!(ends["maxDeviation"], 3.25);
        assert_eq!(ends["captured"], 5);
        assert_eq!(ends["positions"], json!([[0, 0, 0, 0], [2, 0, 0, 8]]));
        reduce(&mut line, 3).unwrap();
        assert_eq!(line["positions"][1], json!([4, 0, 0, 3]));
        assert!((line["maxDeviation"].as_f64().unwrap() - 5. / 3.).abs() < 1e-12);
    }

    #[test]
    fn multiple_received_frames_in_one_tick_keep_order_and_error() {
        let mut t = json!({"sampling":"clientTickEnd","positions":[[0,0,0,5],[2,0,0,5],[0,0,0,5],[0,0,0,6]]});
        reduce(&mut t, 3).unwrap();
        assert_eq!(t["indices"], json!([0, 1, 3]));
        assert_eq!(
            t["positions"],
            json!([[0, 0, 0, 5], [2, 0, 0, 5], [0, 0, 0, 6]])
        );
        assert_eq!(t["maxDeviation"], 1.);
    }

    #[test]
    fn signed_tick_wrap_and_invalid_traces() {
        let mut t =
            json!({"positions":[[0,0,0,2147483647],[2,0,0,-2147483648],[4,0,0,-2147483647]]});
        let original = t.clone();
        reduce(&mut t, 160).unwrap();
        assert_eq!(t, original);
        reduce(&mut t, 2).unwrap();
        assert_eq!(t["maxDeviation"], 0.);
        for mut v in [
            json!({}),
            json!({"positions":[[1,2,3]]}),
            json!({"positions":[[1,2,3,7]], "indices":[3]}),
            json!({"sampling":"clientTickEnd","positions":[[1,2,3,7]],"polls":[1]}),
            json!({"sampling":"clientTickEnd","positions":[[1,2,3,7]],"polls":[0,0]}),
            json!({"positions":[[0,0,0,1],[0,0,0,1]]}),
            json!({"positions":[[0,0,0,9],[0,0,0,8]]}),
            json!({"positions":[[1e200,0,0,1]]}),
            json!({"positions":(0..=LIMIT).map(|i| [1,2,3,i]).collect::<Vec<_>>()}),
        ] {
            assert!(reduce(&mut v, 160).is_err());
        }
    }
}

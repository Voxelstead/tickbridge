//! Store exact retries in a bounded window. Keep tombstones for older IDs
//! so memory pressure can never turn an old retry into a second purchase.
use crate::server::{Fault, Outcome};
use serde_json::Value;
#[cfg(test)]
use serde_json::json;
use std::collections::{HashSet, VecDeque};

const CAPACITY: usize = 16384;

struct Entry {
    id: String,
    tool: String,
    // Keep the bounded JSON itself. Retaining a Value per tiny field can
    // inflate a 24-step workflow to many times the encoded size.
    args: Box<str>,
    reply: Option<Box<str>>,
}

#[derive(Default)]
pub struct Ledger {
    seen: HashSet<String>,
    recent: VecDeque<Entry>,
}

pub fn valid_id(id: &str) -> bool {
    (1..=80).contains(&id.len())
        && id
            .bytes()
            .all(|v| v.is_ascii_alphanumeric() || b"_.:-".contains(&v))
}

impl Ledger {
    pub fn remaining(&self) -> usize {
        CAPACITY - self.seen.len()
    }

    pub fn begin(&mut self, id: &str, tool: &str, args: &Value) -> Outcome<Option<Value>> {
        if !valid_id(id) {
            return Err("INVALID_REQUEST_ID".into());
        }
        let args = args.to_string();
        if args.len() > 16384 {
            return Err("INPUT_LIMIT".into());
        }
        if self.seen.contains(id) {
            let hit = self
                .recent
                .iter()
                .find(|r| r.id == id)
                .ok_or("RETRY_EXPIRED")?;
            if hit.tool != tool || hit.args.as_ref() != args {
                return Err("REQUEST_ID_CONFLICT".into());
            }
            let mut out: Value = serde_json::from_str(hit.reply.as_deref().ok_or("IN_PROGRESS")?)
                .map_err(|_| "RETRY_EXPIRED")?;
            out["replayed"] = true.into();
            return Ok(Some(out));
        }
        if self.remaining() == 0 {
            return Err("REQUEST_HISTORY_FULL".into());
        }
        if self.recent.len() >= 128 {
            let i = self
                .recent
                .iter()
                .position(|v| v.reply.is_some())
                .ok_or_else(|| Fault::from("BACKPRESSURE"))?;
            self.recent.remove(i);
        }
        self.seen.insert(id.into());
        self.recent.push_back(Entry {
            id: id.into(),
            tool: tool.into(),
            args: args.into_boxed_str(),
            reply: None,
        });
        Ok(None)
    }
    // Only completed scenarios with explicit markers can anchor a new
    // workflow. Never chase references or authorize from a tombstone.
    pub fn scenario_markers(&self, id: &str) -> Outcome<serde_json::Map<String, Value>> {
        #[derive(serde::Deserialize)]
        struct Receipt {
            ok: bool,
            markers: serde_json::Map<String, Value>,
        }
        let receipt = self
            .recent
            .iter()
            .rev()
            .find(|r| r.id == id && r.tool == "mc_scenario")
            .and_then(|r| r.reply.as_deref())
            .and_then(|s| serde_json::from_str::<Receipt>(s).ok())
            .filter(|r| r.ok)
            .ok_or("MARKERS_UNAVAILABLE")?;
        Ok(receipt.markers)
    }

    pub fn finish(&mut self, id: &str, value: &Value) {
        if let Some(entry) = self.recent.iter_mut().rev().find(|r| r.id == id) {
            let encoded = value.to_string();
            entry.reply = Some(if encoded.len() <= 32768 {
                encoded.into_boxed_str()
            } else {
                r#"{"ok":false,"error":"RETRY_EXPIRED"}"#.into()
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn equivalent_arguments_and_large_result_tombstones() {
        let mut l = Ledger::default();
        let a = json!({"name":"alpha","v":{"b":1,"a":2}});
        let b = json!({"v":{"a":2,"b":1},"name":"alpha"});
        l.begin("first", "write", &a).unwrap();
        l.finish("first", &json!({"ok":true,"context":"✓"}));
        let reply = l.begin("first", "write", &b).unwrap().unwrap();
        assert_eq!(reply, json!({"ok":true,"context":"✓","replayed":true}));
        l.begin("large", "write", &a).unwrap();
        l.finish("large", &json!({"ok":true,"value":"x".repeat(32768)}));
        let expired = l.begin("large", "write", &b).unwrap().unwrap();
        assert_eq!(expired["error"], "RETRY_EXPIRED");
        assert_eq!(l.remaining(), CAPACITY - 2);
    }
    #[test]
    fn only_a_recent_success_with_full_markers_can_be_reused() {
        let mut l = Ledger::default();
        for (id, reply) in [
            (
                "complete",
                json!({"ok":true,"markers":{"a":{"generation":4}}}),
            ),
            ("follow", json!({"ok":true,"markersFrom":"complete"})),
            ("error", json!({"ok":false,"markers":{}})),
            (
                "large",
                json!({"ok":true,"markers":{},"sample":"x".repeat(32768)}),
            ),
        ] {
            l.begin(id, "mc_scenario", &json!({})).unwrap();
            assert!(l.scenario_markers(id).is_err());
            l.finish(id, &reply);
        }
        assert_eq!(
            l.scenario_markers("complete").unwrap()["a"]["generation"],
            4
        );
        for id in ["follow", "error", "large", "missing"] {
            assert!(l.scenario_markers(id).is_err());
        }
        for i in 0..128 {
            let id = i.to_string();
            l.begin(&id, "mc_act", &json!({})).unwrap();
            l.finish(&id, &json!({"ok":true,"markers":{}}));
        }
        assert!(l.scenario_markers("complete").is_err());
        assert!(l.scenario_markers("125").is_err());
    }
    #[test]
    fn exact_retries_only() {
        let mut l = Ledger::default();
        for i in 0..200 {
            let id = i.to_string();
            assert!(l.begin(&id, "buy", &json!({})).unwrap().is_none());
            assert!(l.begin(&id, "buy", &json!({})).is_err());
            l.finish(&id, &json!({"ok":true}));
            assert_eq!(
                l.begin(&id, "buy", &json!({})).unwrap().unwrap()["replayed"],
                true
            );
            assert!(l.begin(&id, "sell", &json!({})).is_err());
        }
        assert!(l.begin("0", "buy", &json!({})).is_err());
    }
}

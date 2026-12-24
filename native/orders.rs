//! Only the bundled Paper LabShop. The plugin binds a per-player key to
//! a fixed offer in persistent player data. Never resubmit a click on timeout.
use crate::{
    action::Action,
    config::identifier,
    expect::Expect,
    observer,
    server::{Outcome, parse},
    state::Player,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fmt::Write, time::Duration};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    order: String,
}

struct Order {
    paid: bool,
    balance: u32,
    debits: u32,
}
fn parse_order(s: &str) -> Option<Order> {
    let (state, rest) = s.split_once(" balance=")?;
    let (balance, debits) = rest.split_once(" debits=")?;
    let paid = match state {
        "PAID price=20 units=4" => true,
        "ABSENT" => false,
        _ => return None,
    };
    Some(Order {
        paid,
        balance: balance.parse().ok()?,
        debits: debits.parse().ok()?,
    })
}

async fn query(p: &Player, g: u64, key: &str) -> Outcome<Order> {
    let seq = p.message_slot(g).await?;
    Action::Command {
        text: format!("/laborder {key}"),
    }
    .run(p, g)
    .await?;
    let prefix = format!("LAB ORDER {key} ");
    Ok(p.until(Duration::from_millis(3500), |s| {
        s.check(g)?;
        if s.events.front().is_some_and(|e| e.id > seq + 1) {
            return Err("EVENT_GAP");
        }
        let row = s
            .events
            .iter()
            .filter(|e| e.id > seq && e.kind == "chat")
            .find_map(|e| e.data.as_str()?.strip_prefix(&prefix));
        row.map(|text| parse_order(text).ok_or("INVALID_ORDER"))
            .transpose()
    })
    .await?)
}

pub async fn purchase(p: &Player, item: &str, args: Value) -> Outcome {
    let Request { order } = parse(args)?;
    if !identifier(&order, 72) {
        return Err("INVALID_ORDER_ID".into());
    }
    let mut key = String::with_capacity(64);
    for byte in Sha256::digest(order.as_bytes()) {
        write!(&mut key, "{byte:02x}").expect("writing to String");
    }
    let g = p.state().generation;
    let before = query(p, g, &key).await?;
    let count = |v: &Value| {
        v["inventory"][format!("minecraft:{item}")]
            .as_u64()
            .unwrap_or(0)
    };
    let initial = observer::read(p, g, &[], 1).await?;
    if !before.paid {
        p.message_slot(g).await?;
        let seq = {
            let s = p.state();
            s.check(g)?;
            if s.inventory.menu.is_some()
                || s.inventory.cursor.is_some()
                || s.inventory.pending_click
            {
                return Err("MENU_ALREADY_OPEN".into());
            }
            if before.balance < 20 {
                return Err("INSUFFICIENT_FUNDS".into());
            }
            s.seq
        };
        Action::Command {
            text: format!("/labshop {key}"),
        }
        .run(p, g)
        .await?;
        let menu = Expect::Menu {
            item: item.to_owned(),
            slot: Some(4),
            count: Some(4),
            title: Some("Lab Shop".into()),
            display: None,
            lore: None,
            model: None,
        }
        .wait(p, g, 4000, seq)
        .await?;
        let reference = menu["ref"].as_str().ok_or("STALE_WINDOW")?.to_owned();
        {
            let s = p.state();
            let w = s.inventory.menu.as_ref().ok_or("STALE_WINDOW")?;
            if w.slots.len() != 45 || s.inventory.cursor.is_some() {
                return Err("WRONG_MENU".into());
            }
        }
        Action::Click {
            r#ref: reference,
            slot: Some(4),
            expected: item.to_owned(),
            button: None,
        }
        .run(p, g)
        .await?;
    }
    let settle = async {
        let reconciled = before.paid;
        let units = count(&initial)
            .checked_add(if reconciled { 0 } else { 4 })
            .ok_or("UNRESOLVED_ORDER")?;
        // Paper can handle the next command before the queued inventory
        // click. Wait for the storage packet, then verify the durable order
        // and a fresh independent inventory. Never send another click here.
        p.until(Duration::from_secs(3), |s| {
            s.check(g)?;
            let inv = &s.inventory;
            Ok((inv.player.synced
                && !inv.pending_click
                && inv.player.count(&p.db, item) as u64 == units)
                .then_some(()))
        })
        .await?;
        let (receipt, proof) = if reconciled {
            (before, initial)
        } else {
            let after = query(p, g, &key).await?;
            let proof = observer::read(p, g, &[], 1).await?;
            if !after.paid
                || before.debits.checked_add(1) != Some(after.debits)
                || before.balance.checked_sub(20) != Some(after.balance)
                || count(&proof) != units
            {
                return Err("UNRESOLVED_ORDER".into());
            }
            (after, proof)
        };
        Ok(
            json!({"order":order,"reconciled":reconciled,"item":item,"units":units,
            "balance":receipt.balance,"debits":receipt.debits,"source":"paper","tick":proof["tick"]}),
        )
    };
    let result: Outcome = settle.await;
    result.map_err(|mut e| {
        e.0["effect"] = json!({"status":"unconfirmed","retryWithOrder":order});
        e
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_fixture_receipts_only() {
        assert!(!parse_order("ABSENT balance=100 debits=0").unwrap().paid);
        assert!(
            parse_order("PAID price=20 units=4 balance=80 debits=1")
                .unwrap()
                .paid
        );
        assert!(parse_order("PAID price=10 units=4 balance=80 debits=1").is_none());
        assert!(parse_order("PAID price=20 units=4 balance=80 debits=1 fake").is_none());
    }
}

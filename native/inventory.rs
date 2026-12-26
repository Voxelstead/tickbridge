//! Server revisions only. Do not predict successful clicks or carry old
//! contents forward when a component codec is missing.
use crate::{
    nbt,
    registry::Registry,
    wire::{Input, invalid},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::Result;

pub use crate::item::Item;

/// Window-zero indices stay numeric on the wire. The active view's
/// carried item has no numbered slot and can coexist with any of them.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum Slot {
    #[serde(rename = "cursor")]
    Cursor,
    #[serde(untagged)]
    Player(usize),
}
impl Slot {
    pub fn valid(self) -> bool {
        matches!(self, Self::Cursor | Self::Player(5..=45))
    }
}
impl std::fmt::Display for Slot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Cursor => f.write_str("cursor"),
            Self::Player(n) => n.fmt(f),
        }
    }
}

#[derive(Clone, Default)]
pub struct Window {
    pub id: i32,
    pub revision: i32,
    pub title: String,
    pub kind: String,
    pub slots: Vec<Option<Item>>,
    // The permanently resident player window and a container can each
    // retain a different carried stack. Only the active one accepts clicks.
    pub cursor: Option<Item>,
    pub synced: bool,
}

/// Shared storage semantics for selective client and Paper observations.
/// The returned set covers slots 9..45 of the player window only.
pub fn check_items(db: &Registry, items: Option<&[String]>) -> crate::server::Outcome<()> {
    if let Some(keys) = items
        && (!(1..=8).contains(&keys.len())
            || keys.iter().enumerate().any(|(i, k)| {
                !crate::expect::name_valid(k) || keys[..i].contains(k) || !db.items.contains(k)
            }))
    {
        return Err("INVALID_ITEMS".into());
    }
    Ok(())
}

impl Window {
    pub fn storage(&self, db: &Registry, keys: Option<&[String]>) -> Value {
        if !self.synced {
            return Value::Null;
        }
        let mut counts = serde_json::Map::new();
        if let Some(items) = keys {
            for key in items {
                counts.insert(format!("minecraft:{key}"), 0.into());
            }
        }
        for item in self.slots[9..45].iter().flatten() {
            let name = &db.items[item.id];
            if keys.is_none_or(|names| names.contains(name)) {
                let n = counts
                    .entry(format!("minecraft:{name}"))
                    .or_insert(Value::from(0));
                *n = (n.as_u64().unwrap_or(0) + item.count as u64).into();
            }
        }
        Value::Object(counts)
    }
    pub fn read_id(r: &mut Input<'_>, db: &Registry) -> Result<i32> {
        if db.protocol < 768 {
            Ok(i32::from(r.byte()?))
        } else {
            r.var()
        }
    }
    pub fn write_id(&self, out: &mut Vec<u8>, db: &Registry) {
        if db.protocol < 768 {
            out.push(self.id as u8)
        } else {
            crate::wire::var(out, self.id)
        }
    }
    pub fn items(&self, db: &Registry, slots: Option<&[usize]>) -> Vec<Value> {
        if let Some(selected) = slots {
            return selected
                .iter()
                .map(|&i| match self.slots.get(i) {
                    Some(Some(item)) => item.detail(db, i),
                    Some(None) => json!({"slot":i,"name":"empty","count":0}),
                    None => json!({"slot":i,"name":null}),
                })
                .collect();
        }
        self.slots
            .iter()
            .enumerate()
            .filter_map(|(i, item)| item.as_ref().map(|v| v.json(db, i)))
            .collect()
    }
    pub fn summary(&self, db: &Registry, slots: Option<&[usize]>) -> Value {
        json!({"id":self.id,"revision":self.revision,"title":self.title,"kind":self.kind,"synced":self.synced,"size":self.slots.len(),"items":self.items(db,slots)})
    }
    pub fn hotbar(
        &self,
        db: &Registry,
        name: &str,
        slot: Option<u8>,
    ) -> crate::server::Outcome<u8> {
        let items = self
            .slots
            .get(36..45)
            .filter(|_| self.synced)
            .ok_or("INVENTORY_UNSYNCED")?;
        let mut candidates = (0..9_u8).filter(|i| {
            slot.is_none_or(|n| n == *i)
                && items[usize::from(*i)]
                    .as_ref()
                    .is_some_and(|it| db.items[it.id] == name)
        });
        let found = candidates.next().ok_or("HOTBAR_MISMATCH")?;
        if candidates.next().is_some() {
            return Err("AMBIGUOUS_HOTBAR".into());
        }
        Ok(found)
    }
    pub fn count(&self, db: &Registry, item: &str) -> usize {
        // The output slot shows a potential craft, not a received stack.
        // Match Observer's storage scope (main inventory and hotbar).
        self.slots
            .get(9..45)
            .unwrap_or_default()
            .iter()
            .flatten()
            .filter(|v| db.items[v.id] == item)
            .map(|v| v.count)
            .sum()
    }
}

/// Ordinary pickup changes the carried stack. A quick move leaves it alone
/// and must reconcile the source slot. Neither is acknowledged by an
/// unrelated menu update (e.g. a timer or another shopper).
#[derive(Clone, Copy, PartialEq)]
pub enum Click {
    Cursor,
    Shift(usize),
}

#[derive(Default)]
pub struct Inventory {
    pub player: Window,
    pub menu: Option<Window>,
    // Since 1.21.6, direct indices 41 and 42 are BODY and SADDLE.
    // They never appear in the 46-slot player window or its storage count.
    pub equipment: [Option<Item>; 2],
    // The projected Item omits some components. Compare the complete
    // stack on the wire, without retaining its bytes or hashing other slots.
    offhand_key: Option<[u8; 32]>,
    pub held: Option<usize>,
    pub predicted_held: bool,
    // The local close can cross server packets for the same window. It is
    // no longer actionable, but its storage slots can still carry updates.
    pub closing: Option<Window>,
    // A bad screen transition loses the active window's identity. A
    // window-zero storage refresh alone cannot recover it.
    pub view_unknown: bool,
    pub pending_click: Option<Click>,
    pub changes: u64,
    pub offers: Option<Vec<Value>>,
}

fn read_slot(
    r: &mut Input<'_>,
    db: &Registry,
    offhand: bool,
    key: &mut Option<[u8; 32]>,
) -> Result<Option<Item>> {
    let start = r.0;
    let item = Item::read(r, db)?;
    if offhand {
        *key = item
            .as_ref()
            .map(|_| Sha256::digest(&start[..start.len() - r.0.len()]).into());
    }
    Ok(item)
}

impl Inventory {
    pub fn pending(&self) -> bool {
        self.pending_click.is_some()
    }

    /// The client does not simulate clicks. Advertise the last known
    /// material and count, with no component claims. Advertising an empty
    /// cursor unconditionally suppresses the server correction on deposit.
    pub fn write_cursor(&self, out: &mut Vec<u8>, db: &Registry) {
        use crate::wire::var;
        let Some(stack) = &self.active().cursor else {
            out.push(0);
            return;
        };
        if db.protocol >= 770 {
            // Optional plain HashedStack. The component patch is empty.
            out.push(1);
            var(out, stack.id as i32);
            var(out, stack.count as i32);
        } else {
            // ItemStack (766's positive byte count is also a one-byte VarInt).
            var(out, stack.count as i32);
            var(out, stack.id as i32);
        }
        out.extend([0, 0]);
    }

    fn set_cursor(&mut self, item: Option<Item>) {
        // Unnumbered cursor packets can cross a local close. Do not copy
        // a stack from a retiring container into the player window.
        if self.return_pending() {
            return;
        }
        self.menu.as_mut().unwrap_or(&mut self.player).cursor = item;
        if self.pending_click == Some(Click::Cursor) {
            self.pending_click = None;
        }
    }

    /// Client-initiated close and hotbar selection can complete silently.
    /// Only a newer, ordered Paper read may confirm them. Never use a
    /// snapshot taken across another inventory update to clear a guard.
    pub fn confirm_view(&mut self, revision: u64, observation: &Value) {
        if self.changes != revision {
            return;
        }
        if matches!(observation["view"].as_str(), Some("CRAFTING" | "CREATIVE")) {
            self.closing = None;
            self.view_unknown = false;
        }
        if self.predicted_held && self.held.is_some_and(|n| observation["held"]["slot"] == n) {
            self.predicted_held = false;
        }
    }

    pub fn settled(&self) -> bool {
        self.player.synced && !self.pending()
    }

    pub fn slot(&self, db: &Registry, names: &[String], slot: Slot) -> Option<Value> {
        let local = match slot {
            Slot::Player(id) if self.settled() => self.player.slots.get(id)?,
            Slot::Cursor if self.view_ready() && self.closing.is_none() => &self.active().cursor,
            _ => return None,
        };
        let Some(stack) = local else {
            return Some(json!({"name":"empty","count":0}));
        };
        let mut out =
            json!({"name":format!("minecraft:{}",db.items[stack.id]),"count":stack.count});
        let effects = stack.enchantments(names)?;
        if !effects.is_empty() {
            out["enchantments"] = Value::Object(effects)
        }
        Some(out)
    }

    pub fn confirmed_closed(&self) -> bool {
        !self.view_unknown && self.menu.is_none() && self.closing.is_none() && !self.pending()
    }
    fn return_pending(&self) -> bool {
        self.closing.as_ref().is_some_and(|w| w.cursor.is_some())
    }
    pub fn view_ready(&self) -> bool {
        !self.view_unknown && self.active().synced && !self.pending() && !self.return_pending()
    }
    pub fn active(&self) -> &Window {
        self.menu.as_ref().unwrap_or(&self.player)
    }
    pub fn invalidate(&mut self, packet: &str) {
        self.offers = None;
        if self.closing.is_some() || matches!(packet, "open_screen" | "container_close") {
            self.closing = None;
            self.menu = None;
            self.pending_click = None;
            self.view_unknown = true;
        }
        self.changes += 1;
        self.player.synced = false;
        self.player.slots.clear();
        self.player.cursor = None;
        self.equipment = [None, None];
        self.offhand_key = None;
        self.held = None;
        self.predicted_held = false;
        if let Some(w) = &mut self.menu {
            w.synced = false;
            w.cursor = None;
            w.slots.clear()
        }
    }
    pub fn update(&mut self, key: &str, r: &mut Input<'_>, db: &Registry) -> Result<()> {
        let mut changed = true;
        match key {
            "open_screen" => {
                self.offers = None;
                self.closing = None;
                self.pending_click = None;
                let id = r.var()?;
                if id <= 0 || (db.protocol < 768 && id > 253) {
                    return Err(invalid("invalid window id"));
                }
                let kind = db.menus[r.count(db.menus.len() - 1)?].clone();
                self.menu = Some(Window {
                    id,
                    kind,
                    title: nbt::read(r)?.text,
                    ..Window::default()
                });
            }
            "container_close" => {
                let id = Window::read_id(r, db)?;
                if self.active().id == id || self.closing.as_ref().is_some_and(|w| w.id == id) {
                    self.offers = None;
                    if id == 0 {
                        self.player.cursor = None;
                    }
                    self.menu = None;
                    self.closing = None;
                    self.pending_click = None
                }
            }
            "set_held_slot" | "set_carried_item" => {
                self.held = Some(r.count(8)?);
                self.predicted_held = false;
            }
            "set_cursor_item" => self.set_cursor(Item::read(r, db)?),
            // Before 1.21.2 the cursor and direct inventory refresh shared
            // the slot packet and used special window numbers -1 and -2.
            "container_set_slot" if db.protocol < 768 && matches!(r.0.first(), Some(254 | 255)) => {
                let window = r.byte()?;
                r.var()?;
                let slot = usize::from(r.short()?);
                let item = read_slot(r, db, window == 254 && slot == 40, &mut self.offhand_key)?;
                if window == 255 {
                    self.set_cursor(item);
                } else {
                    self.direct_slot(slot, item)?;
                }
            }
            "set_player_inventory" => {
                let id = r.count(45)?;
                let item = read_slot(r, db, id == 40, &mut self.offhand_key)?;
                if db.protocol >= 771 && matches!(id, 41 | 42) {
                    let slot = &mut self.equipment[id - 41];
                    changed = slot.is_some() || item.is_some();
                    *slot = item;
                } else {
                    self.direct_slot(id, item)?;
                }
            }
            "container_set_content" | "container_set_slot" => {
                let id = Window::read_id(r, db)?;
                let menu_open = self.menu.is_some();
                let active = self.active().id == id;
                let window = if id == 0 {
                    &mut self.player
                } else if let Some(w) = self
                    .menu
                    .as_mut()
                    .or(self.closing.as_mut())
                    .filter(|w| w.id == id)
                {
                    w
                } else {
                    return Err(invalid("untracked window"));
                };
                window.revision = r.var()?;
                let changed_slot = if key == "container_set_content" {
                    let n = r.count(256)?;
                    if id == 0 && n != 46 || n == 0 {
                        return Err(invalid("wrong window size"));
                    }
                    let items = (0..n)
                        .map(|i| read_slot(r, db, id == 0 && i == 45, &mut self.offhand_key))
                        .collect::<Result<Vec<_>>>()?;
                    window.cursor = Item::read(r, db)?;
                    if active {
                        self.pending_click = None;
                    }
                    window.slots = items;
                    window.synced = true;
                    None
                } else {
                    let slot = r.short()? as usize;
                    let offhand = id == 0 && slot == 45;
                    let previous = self.offhand_key;
                    let item = read_slot(r, db, offhand, &mut self.offhand_key)?;
                    if let Some(s) = window.slots.get_mut(slot) {
                        // Paper resends the offhand after opening a menu. Window
                        // 0 advances even if the active menu is unchanged.
                        if menu_open && offhand && window.synced {
                            changed = s.is_some() != item.is_some() || previous != self.offhand_key;
                        }
                        *s = item
                    } else {
                        return Err(invalid("slot outside window"));
                    }
                    if active && self.pending_click == Some(Click::Shift(slot)) {
                        self.pending_click = None;
                    }
                    Some(slot)
                };
                // Standard container screens append the player's main inventory
                // and hotbar in protocol order. Never infer a full sync from it.
                if id == 0 {
                    self.mirror_storage(changed_slot);
                } else if let Some(window) = self.menu.as_ref().or(self.closing.as_ref())
                    && window.synced
                    && window.slots.len() >= 36
                    && self.player.slots.len() == 46
                {
                    let start = window.slots.len() - 36;
                    if let Some(slot) = changed_slot {
                        if slot >= start {
                            self.player.slots[9 + slot - start].clone_from(&window.slots[slot]);
                        }
                    } else {
                        self.player.slots[9..45].clone_from_slice(&window.slots[start..]);
                    }
                }
            }
            _ => return Err(invalid("not an inventory packet")),
        }
        if !r.0.is_empty() {
            return Err(invalid("trailing inventory data"));
        }
        if key == "open_screen" {
            self.view_unknown = false;
        }
        if changed {
            self.changes += 1;
        }
        Ok(())
    }

    // A grant, clear or direct hotbar replacement can target the player
    // while a container is open. Keep both views consistent, without
    // manufacturing a menu revision or acknowledging a pending click.
    fn mirror_storage(&mut self, changed: Option<usize>) {
        if let Some(w) = self.menu.as_mut().or(self.closing.as_mut())
            && w.synced
            && w.slots.len() >= 36
            && self.player.synced
        {
            let start = w.slots.len() - 36;
            match changed {
                Some(i @ 9..=44) => w.slots[start + i - 9].clone_from(&self.player.slots[i]),
                None => w.slots[start..].clone_from_slice(&self.player.slots[9..45]),
                _ => {}
            }
        }
    }

    fn direct_slot(&mut self, id: usize, item: Option<Item>) -> Result<()> {
        let slot = match id {
            0..=8 => id + 36,
            9..=35 => id,
            36..=39 => 44 - id,
            40 => 45,
            _ => return Err(invalid("player slot")),
        };
        if let Some(s) = self.player.slots.get_mut(slot) {
            *s = item;
            self.mirror_storage(Some(slot));
        } else if let Some(w) = &mut self.menu
            && w.synced
            && w.slots.len() >= 36
            && (9..45).contains(&slot)
        {
            // A complete menu can arrive before window zero is restored.
            // Update its storage without fabricating a full inventory.
            let start = w.slots.len() - 36;
            w.slots[start + slot - 9] = item;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hotbar_requires_a_known_unique_item_or_an_explicit_slot() {
        let db = Registry::load("26.3").unwrap();
        let mut inv = Window::default();
        inv.slots.resize(46, None);
        assert!(inv.hotbar(&db, "stone", None).is_err());
        inv.synced = true;
        let id = db.items.iter().position(|v| v == "stone").unwrap() as u8;
        let item = Item::read(&mut Input(&[1, id, 0, 0]), &db).unwrap();
        inv.slots[9] = item.clone();
        assert!(inv.hotbar(&db, "stone", None).is_err());
        inv.slots[44] = item.clone();
        assert_eq!(inv.hotbar(&db, "stone", None).unwrap(), 8);
        inv.slots[36] = item;
        assert!(inv.hotbar(&db, "stone", None).is_err());
        assert_eq!(inv.hotbar(&db, "stone", Some(0)).unwrap(), 0);
        assert!(inv.hotbar(&db, "stone", Some(1)).is_err());
    }
    #[test]
    fn direct_equipment_is_separate_from_window_slots_in_every_supported_wire() {
        for &(version, ..) in crate::registry::RELEASES {
            let db = Registry::load(version).unwrap();
            let mut inv = Inventory::default();
            inv.player.synced = true;
            inv.player.slots.resize(46, None);
            inv.menu = Some(Window {
                id: 4,
                revision: 6,
                synced: true,
                slots: vec![None; 45],
                ..Window::default()
            });
            let id = db.items.iter().position(|v| v == "stone").unwrap() as u8;
            for index in [41, 42] {
                let clear = inv.update("set_player_inventory", &mut Input(&[index, 0]), &db);
                if db.protocol < 771 {
                    assert!(clear.is_err());
                    continue;
                }
                clear.unwrap();
                assert_eq!(inv.changes, 0);
                inv.update(
                    "set_player_inventory",
                    &mut Input(&[index, 1, id, 0, 0]),
                    &db,
                )
                .unwrap();
                assert_eq!(
                    inv.equipment[usize::from(index) - 41]
                        .as_ref()
                        .unwrap()
                        .count,
                    1
                );
                assert_eq!(inv.player.count(&db, "stone"), 0);
                inv.update("set_player_inventory", &mut Input(&[index, 0]), &db)
                    .unwrap();
                assert!(inv.player.synced && inv.equipment.iter().all(Option::is_none));
                assert_eq!(inv.changes, 2);
                inv.changes = 0;
            }
            if db.protocol >= 768 {
                inv.pending_click = Some(Click::Cursor);
                inv.update("set_player_inventory", &mut Input(&[0, 2, id, 0, 0]), &db)
                    .unwrap();
                assert_eq!(inv.player.count(&db, "stone"), 2);
                assert_eq!(inv.active().slots[36].as_ref().unwrap().count, 2);
                assert_eq!(inv.active().revision, 6);
                assert!(inv.pending());
                inv.update("container_set_slot", &mut Input(&[0, 3, 0, 36, 0]), &db)
                    .unwrap();
                assert!(inv.active().slots[36].is_none());
                assert!(inv.pending());
            }
            for bytes in [&[43, 0][..], &[42], &[41, 1], &[42, 0, 9]] {
                assert!(
                    inv.update("set_player_inventory", &mut Input(bytes), &db)
                        .is_err()
                );
            }
        }
    }
    #[test]
    fn paper_offhand_refresh_keeps_only_unchanged_menu_refs() {
        let db = Registry::load("26.3").unwrap();
        let mut inv = Inventory::default();
        inv.player.synced = true;
        inv.player.slots.resize(46, None);
        inv.menu = Some(Window {
            id: 3,
            revision: 1,
            synced: true,
            slots: vec![None; 45],
            ..Window::default()
        });
        for (rev, count, changes) in [(2, 0, 0), (3, 1, 1), (4, 1, 1), (5, 0, 2), (6, 0, 2)] {
            let mut packet = vec![0, rev, 0, 45, count];
            if count != 0 {
                packet.extend([1, 0, 0]);
            }
            inv.update("container_set_slot", &mut Input(&packet), &db)
                .unwrap();
            assert_eq!(inv.changes, changes);
            assert_eq!(inv.active().revision, 1);
            assert_eq!(inv.player.revision, i32::from(rev));
        }
        inv.update("container_set_slot", &mut Input(&[3, 2, 0, 4, 0]), &db)
            .unwrap();
        assert_eq!(inv.changes, 3);
    }
    #[test]
    fn offhand_identity_includes_omitted_components_and_direct_updates() {
        for version in ["1.20.6", "26.3"] {
            let db = Registry::load(version).unwrap();
            let mut inv = Inventory::default();
            let mut full = vec![0, 0, 46];
            full.extend([0; 45]);
            full.extend([1, 1, 0, 0, 0]);
            inv.update("container_set_content", &mut Input(&full), &db)
                .unwrap();
            inv.menu = Some(Window {
                id: 3,
                synced: true,
                ..Window::default()
            });
            inv.pending_click = Some(Click::Cursor);
            let echo = [0, 1, 0, 45, 1, 1, 0, 0];
            let removed = [0, 2, 0, 45, 1, 1, 0, 1, 1];
            for (packet, changes) in [(&echo[..], 1), (&removed[..], 2), (&removed[..], 2)] {
                inv.update("container_set_slot", &mut Input(packet), &db)
                    .unwrap();
                assert_eq!(inv.changes, changes);
            }
            if db.protocol < 768 {
                inv.update(
                    "container_set_slot",
                    &mut Input(&[254, 0, 0, 40, 1, 1, 0, 0]),
                    &db,
                )
                .unwrap();
            } else {
                inv.update("set_player_inventory", &mut Input(&[40, 1, 1, 0, 0]), &db)
                    .unwrap();
            }
            inv.update("container_set_slot", &mut Input(&echo), &db)
                .unwrap();
            assert_eq!(inv.changes, 3);
            assert!(inv.pending());
            inv.menu = None;
            inv.update("container_set_slot", &mut Input(&echo), &db)
                .unwrap();
            assert_eq!(inv.changes, 4);
        }
    }
    #[test]
    fn late_slots_update_only_their_own_storage_after_local_close() {
        let db = Registry::load("1.21.9").unwrap();
        let mut inv = Inventory::default();
        inv.player.synced = true;
        inv.player.slots.resize(46, None);
        inv.closing = Some(Window {
            id: 3,
            synced: true,
            slots: vec![None; 46],
            ..Window::default()
        });
        let id = db.items.iter().position(|v| v == "stone").unwrap() as u8;
        for (window, slot, count) in [(0, 9, 3), (3, 37, 1), (3, 1, 7)] {
            inv.update(
                "container_set_slot",
                &mut Input(&[window, 1, 0, slot, count, id, 0, 0]),
                &db,
            )
            .unwrap();
        }
        assert_eq!(inv.active().id, 0);
        assert_eq!(inv.player.count(&db, "stone"), 4);
        inv.update("container_close", &mut Input(&[3]), &db)
            .unwrap();
        assert!(inv.closing.is_none());
        assert!(
            inv.update("container_set_slot", &mut Input(&[3, 1, 0, 37, 0]), &db)
                .is_err()
        );
    }
    #[test]
    fn unrelated_packets_cannot_settle_pickup_or_quick_move() {
        for version in ["1.20.5", "1.21.5", "26.4.1"] {
            let db = Registry::load(version).unwrap();
            let mut inv = Inventory::default();
            let mut full = vec![0, 0, 46];
            full.extend([0; 47]);
            inv.update("container_set_content", &mut Input(&full), &db)
                .unwrap();
            inv.menu = Some(Window {
                id: 2,
                synced: true,
                slots: vec![None; 45],
                ..Window::default()
            });
            inv.pending_click = Some(Click::Cursor);
            inv.update("container_set_slot", &mut Input(&[2, 1, 0, 4, 0]), &db)
                .unwrap();
            inv.update("container_set_content", &mut Input(&full), &db)
                .unwrap();
            assert!(!inv.settled());
            let item = db.items.iter().position(|k| k == "stone").unwrap() as u8;
            let cursor = |inv: &mut Inventory| {
                if db.protocol < 768 {
                    inv.update(
                        "container_set_slot",
                        &mut Input(&[255, 0, 255, 255, 3, item, 0, 0]),
                        &db,
                    )
                    .unwrap();
                } else {
                    inv.update("set_cursor_item", &mut Input(&[3, item, 0, 0]), &db)
                        .unwrap();
                }
            };
            cursor(&mut inv);
            assert!(inv.settled());
            let mut wire = vec![];
            inv.write_cursor(&mut wire, &db);
            assert_eq!(
                wire,
                if db.protocol < 770 {
                    vec![3, item, 0, 0]
                } else {
                    vec![1, item, 3, 0, 0]
                }
            );
            inv.pending_click = Some(Click::Shift(4));
            cursor(&mut inv);
            for (window, id) in [(0, 4), (2, 5)] {
                inv.update(
                    "container_set_slot",
                    &mut Input(&[window, 2, 0, id, 0]),
                    &db,
                )
                .unwrap();
                assert!(!inv.settled());
            }
            inv.update("container_set_slot", &mut Input(&[2, 3, 0, 4, 0]), &db)
                .unwrap();
            assert!(inv.settled());
            let mut short = vec![0, 1, 45];
            short.extend([0; 46]);
            assert!(
                inv.update("container_set_content", &mut Input(&short), &db)
                    .is_err()
            );
        }
    }

    #[test]
    fn observer_only_confirms_the_unchanged_pending_view() {
        let mut inv = Inventory {
            held: Some(3),
            predicted_held: true,
            closing: Some(Window::default()),
            changes: 8,
            ..Inventory::default()
        };
        let observed = json!({"view":"CRAFTING","held":{"slot":3}});
        inv.confirm_view(7, &observed);
        inv.confirm_view(8, &json!({"view":"CHEST","held":{"slot":5}}));
        assert!(inv.predicted_held && !inv.confirmed_closed());
        inv.confirm_view(8, &observed);
        assert!(inv.confirmed_closed() && !inv.predicted_held);
    }
    #[test]
    fn cursor_follows_the_window_across_silent_and_forced_closes() {
        for version in ["1.20.5", "1.21.5", "26.4.1"] {
            let db = Registry::load(version).unwrap();
            let stone = db.items.iter().position(|k| k == "stone").unwrap() as u8;
            let load = |inv: &mut Inventory, id: u8, count: u8| {
                let size = if id == 0 { 46 } else { 63 };
                let mut bytes = vec![id, 1, size];
                bytes.resize(3 + usize::from(size), 0);
                bytes.extend([count, stone, 0, 0]);
                inv.update("container_set_content", &mut Input(&bytes), &db)
                    .unwrap();
            };
            let carry = |inv: &Inventory| {
                let mut bytes = vec![];
                inv.write_cursor(&mut bytes, &db);
                if db.protocol < 770 {
                    bytes[0]
                } else {
                    bytes[2]
                }
            };
            let mut inv = Inventory::default();
            load(&mut inv, 0, 4);
            for local in [false, true] {
                inv.update("open_screen", &mut Input(&[3, 0, 8, 0, 1, b'X']), &db)
                    .unwrap();
                load(&mut inv, 3, 2);
                // A refresh of a different window must not move this cursor.
                load(&mut inv, 0, 4);
                assert_eq!(carry(&inv), 2);
                if local {
                    inv.closing = inv.menu.take();
                    assert!(!inv.view_ready());
                    let rev = inv.changes;
                    inv.confirm_view(rev - 1, &json!({"view":"CRAFTING"}));
                    assert!(!inv.view_ready());
                    inv.confirm_view(rev, &json!({"view":"CRAFTING"}));
                } else {
                    inv.update("container_close", &mut Input(&[3]), &db)
                        .unwrap();
                }
                assert!(inv.view_ready());
                assert_eq!(carry(&inv), 4);
            }
        }
    }

    #[test]
    fn live_menu_keeps_direct_storage_updates_after_player_sync_loss() {
        let db = Registry::load("26.3").unwrap();
        let mut inv = Inventory::default();
        inv.invalidate("container_set_content");
        inv.update("open_screen", &mut Input(&[3, 0, 8, 0, 1, b'X']), &db)
            .unwrap();
        let mut bytes = vec![3, 0, 45];
        bytes.extend([0; 46]);
        inv.update("container_set_content", &mut Input(&bytes), &db)
            .unwrap();
        let stone = db.items.iter().position(|k| k == "stone").unwrap() as u8;
        inv.update(
            "set_player_inventory",
            &mut Input(&[5, 3, stone, 0, 0]),
            &db,
        )
        .unwrap();
        assert!(inv.view_ready());
        assert!(!inv.settled());
        assert_eq!(inv.active().slots[41].as_ref().map(|s| s.count), Some(3));
    }

    #[test]
    fn only_complete_inventory_is_evidence() {
        let db = Registry::load("26.4.1").unwrap();
        let mut inv = Inventory::default();
        let mut bytes = vec![0, 0, 46];
        bytes.extend([0; 47]);
        inv.update("container_set_content", &mut Input(&bytes), &db)
            .unwrap();
        assert!(inv.player.synced);
        let id = db.items.iter().position(|v| v == "stone").unwrap() as u8;
        inv.update(
            "container_set_slot",
            &mut Input(&[0, 1, 0, 36, 3, id, 0, 0]),
            &db,
        )
        .unwrap();
        assert_eq!(inv.player.count(&db, "stone"), 3);
        inv.update(
            "container_set_slot",
            &mut Input(&[0, 2, 0, 0, 4, id, 0, 0]),
            &db,
        )
        .unwrap();
        assert_eq!(inv.player.count(&db, "stone"), 3);
        assert!(
            inv.update(
                "container_set_slot",
                &mut Input(&[0, 2, 0, 36, 3, id, 1, 0, 255]),
                &db
            )
            .is_err()
        );
        inv.invalidate("container_set_slot");
        assert!(!inv.player.synced);
        assert!(inv.player.slots.is_empty());
    }
}

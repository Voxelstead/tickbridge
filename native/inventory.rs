//! Server revisions only. Do not predict successful clicks or carry old
//! contents forward when a component codec is missing.
use crate::{
    nbt,
    registry::Registry,
    wire::{Input, invalid},
};
use serde_json::{Value, json};
use std::io::Result;

pub use crate::item::Item;

#[derive(Clone, Default)]
pub struct Window {
    pub id: i32,
    pub revision: i32,
    pub title: String,
    pub kind: String,
    pub slots: Vec<Option<Item>>,
    pub synced: bool,
}

impl Window {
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

#[derive(Default)]
pub struct Inventory {
    pub player: Window,
    pub menu: Option<Window>,
    pub held: Option<usize>,
    pub predicted_held: bool,
    // The local close can cross server packets for the same window. It is
    // no longer actionable, but its storage slots can still carry updates.
    pub closing: Option<Window>,
    pub pending_click: bool,
    pub cursor: Option<Item>,
    pub changes: u64,
    pub offers: Option<Vec<Value>>,
}

impl Inventory {
    pub fn active(&self) -> &Window {
        self.menu.as_ref().unwrap_or(&self.player)
    }
    pub fn invalidate(&mut self) {
        self.offers = None;
        self.closing = None;
        self.changes += 1;
        self.player.synced = false;
        self.player.slots.clear();
        self.cursor = None;
        self.held = None;
        self.predicted_held = false;
        if let Some(w) = &mut self.menu {
            w.synced = false;
            w.slots.clear()
        }
    }
    pub fn update(&mut self, key: &str, r: &mut Input<'_>, db: &Registry) -> Result<()> {
        let mut changed = true;
        match key {
            "open_screen" => {
                self.offers = None;
                self.closing = None;
                self.pending_click = false;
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
                    self.menu = None;
                    self.closing = None;
                    self.pending_click = false
                }
            }
            "set_held_slot" | "set_carried_item" => {
                self.held = Some(r.count(8)?);
                self.predicted_held = false;
            }
            "set_cursor_item" => self.cursor = Item::read(r, db)?,
            // Before 1.21.2 the cursor and direct inventory refresh shared
            // the slot packet and used special window numbers -1 and -2.
            "container_set_slot" if db.protocol < 768 && matches!(r.0.first(), Some(254 | 255)) => {
                let window = r.byte()?;
                r.var()?;
                let slot = usize::from(r.short()?);
                let item = Item::read(r, db)?;
                if window == 255 {
                    self.cursor = item;
                } else {
                    self.direct_slot(slot, item)?;
                }
            }
            "set_player_inventory" => {
                let id = r.count(45)?;
                let item = Item::read(r, db)?;
                self.direct_slot(id, item)?;
            }
            "container_set_content" | "container_set_slot" => {
                let id = Window::read_id(r, db)?;
                let menu_open = self.menu.is_some();
                if self.active().id == id {
                    self.pending_click = false
                }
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
                    let items = (0..n)
                        .map(|_| Item::read(r, db))
                        .collect::<Result<Vec<_>>>()?;
                    self.cursor = Item::read(r, db)?;
                    window.slots = items;
                    window.synced = if id == 0 { n == 46 } else { n > 0 };
                    None
                } else {
                    let slot = r.short()? as usize;
                    let item = Item::read(r, db)?;
                    if let Some(s) = window.slots.get_mut(slot) {
                        // Paper resends an empty offhand after opening a menu.
                        // Keep window 0's new revision without invalidating the
                        // just-issued menu reference for this exact no-op.
                        changed =
                            !(menu_open && id == 0 && slot == 45 && s.is_none() && item.is_none());
                        *s = item
                    } else {
                        return Err(invalid("slot outside window"));
                    }
                    Some(slot)
                };
                // Standard container screens append the player's main inventory
                // and hotbar in protocol order. Never infer a full sync from it.
                if id != 0
                    && let Some(window) = self.menu.as_ref().or(self.closing.as_ref())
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
        if changed {
            self.changes += 1;
        }
        Ok(())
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
            *s = item
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
        for (rev, count, changes) in [(2, 0, 0), (3, 1, 1), (4, 0, 2), (5, 0, 2)] {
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
        inv.invalidate();
        assert!(!inv.player.synced);
        assert!(inv.player.slots.is_empty());
    }
}

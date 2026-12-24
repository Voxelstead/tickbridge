//! Server recipe display IDs are per session. A numeric recipe is only useful
//! with a matching menu revision. Never infer an offer price from the item ID.
use crate::{
    inventory::{Inventory, Item},
    registry::Registry,
    server::{Outcome, parse},
    state::Player,
    wire::{Input, invalid},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, io::Result};

pub fn offers(inv: &Inventory, r: &mut Input<'_>, db: &Registry) -> Result<Vec<Value>> {
    let id = crate::inventory::Window::read_id(r, db)?;
    if inv
        .menu
        .as_ref()
        .is_none_or(|m| m.id != id || m.kind != "merchant")
    {
        return Err(invalid("wrong merchant window"));
    }
    let mut list = Vec::new();
    for index in 0..r.count(64)? {
        let first = Item::template(r, db, true)?;
        let out = Item::read(r, db)?.ok_or_else(|| invalid("missing output"))?;
        let second = (r.byte()? != 0)
            .then(|| Item::template(r, db, true))
            .transpose()?;
        let disabled = r.byte()? != 0;
        let (used, max, _xp, special, scale, demand) =
            (r.int()?, r.int()?, r.int()?, r.int()?, r.float()?, r.int()?);
        let mut offer = json!({"index":index,"base":first.json(db,0),"result":out.json(db,2),
            "disabled":disabled,"used":used,"max":max});
        if let Some(item) = second {
            offer["second"] = item.json(db, 1)
        }
        if special != 0 || demand != 0 {
            offer["pricing"] = json!({"special":special,"scale":scale,"demand":demand})
        }
        list.push(offer);
    }
    r.var()?;
    r.var()?;
    r.take(2)?;
    if !r.0.is_empty() {
        return Err(invalid("trailing offer data"));
    }
    Ok(list)
}

#[derive(Clone, Copy)]
struct Recipe {
    kind: usize,
    result: Option<(usize, usize)>,
    size: Option<[usize; 2]>,
}

fn id_set(r: &mut Input<'_>, db: &Registry) -> Result<()> {
    let n = r.count(8193)?;
    if n == 0 {
        r.text(512)?;
    } else {
        for _ in 1..n {
            r.count(db.items.len() - 1)?;
        }
    }
    Ok(())
}

fn display(
    r: &mut Input<'_>,
    db: &Registry,
    depth: u8,
    nodes: &mut usize,
) -> Result<Option<(usize, usize)>> {
    if depth > 16 || *nodes == 0 {
        return Err(invalid("display limit"));
    }
    *nodes -= 1;
    let kind = &db.displays[r.count(db.displays.len() - 1)?];
    let child = |r: &mut Input<'_>, n: &mut usize| display(r, db, depth + 1, n);
    match kind.as_str() {
        "empty" | "any_fuel" => (),
        "item" => return Ok(Some((r.count(db.items.len() - 1)?, 1))),
        "item_stack" => {
            let item = if db.protocol >= 775 {
                Item::template(r, db, false)?
            } else {
                Item::read(r, db)?.ok_or_else(|| invalid("empty recipe display"))?
            };
            return Ok(Some((item.id, item.count)));
        }
        "tag" => {
            if db.protocol >= 777 {
                id_set(r, db)?
            } else {
                r.text(512)?;
            }
        }
        "with_any_potion" => {
            child(r, nodes)?;
        }
        "only_with_component" => {
            child(r, nodes)?;
            r.count(db.components.len() - 1)?;
        }
        "dyed" | "with_remainder" => {
            child(r, nodes)?;
            child(r, nodes)?;
        }
        "smithing_trim" => {
            child(r, nodes)?;
            child(r, nodes)?;
            if r.var()? == 0 {
                return Err(invalid("custom smithing pattern"));
            }
        }
        "composite" => {
            for _ in 0..r.count(256)? {
                child(r, nodes)?;
            }
        }
        _ => return Err(invalid("recipe display")),
    }
    Ok(None)
}

fn recipe(r: &mut Input<'_>, db: &Registry, nodes: &mut usize) -> Result<Recipe> {
    let kind = r.count(db.recipes.len() - 1)?;
    let mut size = None;
    let station = &db.recipes[kind];
    let inputs = match station.as_str() {
        "crafting_shapeless" => r.count(256)?,
        "crafting_shaped" => {
            size = Some([r.count(16)?, r.count(16)?]);
            r.count(256)?
        }
        "furnace" => 2,
        "stonecutter" => 1,
        "smithing" => 3,
        _ => return Err(invalid("unknown station")),
    };
    for _ in 0..inputs {
        display(r, db, 0, nodes)?;
    }
    let result = display(r, db, 0, nodes)?;
    display(r, db, 0, nodes)?;
    if station == "furnace" {
        r.var()?;
        r.float()?;
    }
    r.var()?;
    r.var()?;
    if r.byte()? != 0 {
        for _ in 0..r.count(256)? {
            id_set(r, db)?;
        }
    }
    r.byte()?;
    Ok(Recipe { kind, result, size })
}

// Before recipe displays, the server sends named recipes followed by
// unlock deltas. Only advertise unlocked, decoded outputs.
fn named(r: &mut Input<'_>, db: &Registry) -> Result<Recipe> {
    let kind = r.count(db.recipes.len() - 1)?;
    let category = db.recipes[kind].as_str();
    let mut size = None;
    let cooking = matches!(
        category,
        "smelting" | "smoking" | "blasting" | "campfire_cooking"
    );
    let slots = match category {
        "crafting_shaped" | "crafting_shapeless" => {
            r.text(1024)?;
            r.var()?;
            if category == "crafting_shaped" {
                let (x, y) = (r.count(16)?, r.count(16)?);
                size = Some([x, y]);
                x * y
            } else {
                r.count(256)?
            }
        }
        "stonecutting" => {
            r.text(1024)?;
            1
        }
        "smithing_trim" | "smithing_transform" => 3,
        _ if cooking => {
            r.text(1024)?;
            r.var()?;
            1
        }
        _ if category.starts_with("crafting_") => {
            r.var()?;
            return Ok(Recipe {
                kind,
                size,
                result: None,
            });
        }
        _ => return Err(invalid("unknown recipe serializer")),
    };
    for _ in 0..slots {
        for _ in 0..r.count(4096)? {
            Item::read(r, db)?;
        }
    }
    let result = if category == "smithing_trim" {
        None
    } else {
        Item::read(r, db)?.map(|it| (it.id, it.count))
    };
    if category == "crafting_shaped" {
        r.byte()?;
    }
    if cooking {
        r.float()?;
        r.var()?;
    }
    Ok(Recipe { kind, result, size })
}

#[derive(Default)]
pub struct Book {
    entries: BTreeMap<i32, Recipe>,
    named: Vec<(Box<str>, Recipe)>,
    complete: bool,
    pub revision: u64,
}

impl Book {
    pub fn len(&self) -> usize {
        self.entries.len()
    }
    fn unlock(&mut self, r: &mut Input<'_>) -> Result<()> {
        let action = r.count(2)?;
        r.take(8)?;
        if action == 0 {
            self.entries.clear();
            self.complete = true;
        }
        for _ in 0..r.count(8192)? {
            let key = r.text(512)?;
            if let Ok(index) = self
                .named
                .binary_search_by(|(name, _)| name.as_ref().cmp(key))
            {
                if action == 2 {
                    self.entries.remove(&(index as i32));
                } else {
                    self.entries.insert(index as i32, self.named[index].1);
                }
            } else {
                self.complete = false;
            }
        }
        if action == 0 {
            for _ in 0..r.count(8192)? {
                r.text(512)?;
            }
        }
        Ok(())
    }
    pub fn update(&mut self, key: &str, r: &mut Input<'_>, db: &Registry) -> Result<()> {
        if key == "update_recipes" {
            self.complete = false;
            self.entries.clear();
            self.named.clear();
            for _ in 0..r.count(8192)? {
                self.named.push((r.text(512)?.into(), named(r, db)?));
            }
            self.named.sort_unstable_by(|a, b| a.0.cmp(&b.0));
            if self.named.windows(2).any(|p| p[0].0 == p[1].0) {
                return Err(invalid("duplicate recipe"));
            }
        } else if key == "recipe" {
            self.unlock(r)?;
        } else if key == "recipe_book_remove" {
            for _ in 0..r.count(8192)? {
                self.entries.remove(&r.var()?);
            }
        } else {
            let n = r.count(8192)?;
            let mut rows = Vec::with_capacity(n);
            let mut nodes = 262144;
            for _ in 0..n {
                let id = r.count(1_000_000)? as i32;
                rows.push((id, recipe(r, db, &mut nodes)?));
            }
            if r.byte()? != 0 {
                self.entries.clear();
                self.complete = true;
            }
            self.entries.extend(rows);
        }
        if self.entries.len() > 8192 || !r.0.is_empty() {
            return Err(invalid("recipe limit or trailing bytes"));
        }
        self.revision += 1;
        Ok(())
    }
    pub fn has(&self, id: i32) -> bool {
        self.entries.contains_key(&id)
    }
    pub fn write_id(&self, out: &mut Vec<u8>, id: i32) {
        if let Some((name, _)) = self.named.get(id as usize) {
            crate::wire::text(out, name)
        } else {
            crate::wire::var(out, id)
        }
    }
    pub fn select(
        &self,
        db: &Registry,
        id: Option<i32>,
        item: Option<&str>,
        small: bool,
    ) -> Outcome<i32> {
        let mut choices = self.entries.iter().filter(|(k, r)| {
            db.recipes[r.kind].starts_with("crafting_")
                && (!small || r.size.is_none_or(|[x, y]| x <= 2 && y <= 2))
                && id.is_none_or(|n| n == **k)
                && item.is_none_or(|name| r.result.is_some_and(|(i, _)| db.items[i] == name))
        });
        let (&first, _) = choices.next().ok_or("UNKNOWN_RECIPE")?;
        if choices.next().is_some() {
            return Err("AMBIGUOUS_RECIPE".into());
        }
        Ok(first)
    }
}

pub fn lookup(p: &Player, args: Value) -> Outcome {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Request {
        player: String,
        kind: String,
        query: Option<String>,
        limit: Option<usize>,
        offset: Option<usize>,
    }
    let input: Request = parse(args)?;
    let query = input.query.as_deref().unwrap_or("");
    let query = query.strip_prefix("minecraft:").unwrap_or(query);
    let (limit, offset) = (input.limit.unwrap_or(16), input.offset.unwrap_or(0));
    if input.kind != "recipe"
        || input.player != p.name
        || !(1..=64).contains(&limit)
        || query.len() > 128
        || offset > 8192
    {
        return Err("INVALID_QUERY".into());
    }
    let s = p.state();
    if !s.ready() {
        return Err("NOT_CONNECTED".into());
    }
    let mut matched = 0;
    let mut entries = Vec::new();
    let mut unresolved = 0;
    for (&id, recipe) in &s.book.entries {
        let Some((result, count)) = recipe.result else {
            unresolved += 1;
            continue;
        };
        let item = &p.db.items[result];
        if !item.contains(query) {
            continue;
        }
        if matched >= offset && entries.len() < limit {
            entries.push(json!({"id":id,"item":item,"count":count,"type":p.db.recipes[recipe.kind],"size":recipe.size}));
        }
        matched += 1;
    }
    let mut out = json!({"kind":"recipe","total":matched,"unresolved":unresolved,"synced":s.book.complete,"marker":s.marker(),"entries":entries});
    if s.inventory.active().synced && !s.inventory.pending_click {
        out["ref"] = crate::action::reference(&s).into()
    }
    if matched > offset + entries.len() {
        out["next"] = (offset + entries.len()).into()
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn named_recipes_need_explicit_unlock() {
        let db = Registry::load("1.21.1").unwrap();
        let mut book = Book::default();
        let mut entries = vec![1];
        crate::wire::text(&mut entries, "minecraft:example");
        let kind = db
            .recipes
            .iter()
            .position(|k| k == "crafting_shapeless")
            .unwrap();
        // Empty group, category 0, one ingredient with one allowed stack.
        entries.extend([kind as u8, 0, 0, 1, 1, 1, 1, 0, 0, 4, 2, 0, 0]);
        book.update("update_recipes", &mut Input(&entries), &db)
            .unwrap();
        assert_eq!(book.len(), 0);
        let mut delta = vec![1, 0, 0, 0, 0, 0, 0, 0, 0, 1];
        crate::wire::text(&mut delta, "minecraft:example");
        book.update("recipe", &mut Input(&delta), &db).unwrap();
        let mut encoded = Vec::new();
        book.write_id(
            &mut encoded,
            book.select(&db, None, Some(&db.items[2]), true).unwrap(),
        );
        assert_eq!(encoded, &delta[10..]);
        delta[0] = 2;
        book.update("recipe", &mut Input(&delta), &db).unwrap();
        assert_eq!(book.len(), 0);
    }
    #[test]
    fn bounded_recursion_and_exact_end() {
        let db = Registry::load("26.4").unwrap();
        let mut book = Book::default();
        book.update("recipe_book_add", &mut Input(&[0, 1]), &db)
            .unwrap();
        assert!(book.complete);
        assert!(
            book.update("recipe_book_add", &mut Input(&[0, 1, 1]), &db)
                .is_err()
        );
        let data = [10u8, 1].repeat(24);
        assert!(display(&mut Input(&data), &db, 0, &mut 65536).is_err());
    }
}

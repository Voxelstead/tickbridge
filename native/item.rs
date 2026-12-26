//! Decode the component patch of a network stack. A plain stack needs no
//! allocations. Container and player views share optional, bounded details.
use crate::{
    nbt,
    registry::Registry,
    wire::{Input, invalid},
};
use serde_json::{Value, json};
use std::{io::Result, sync::Arc};

#[derive(Debug, Default)]
struct Details {
    display: Option<String>,
    model: Option<String>,
    lore: Vec<String>,
    properties: serde_json::Map<String, Value>,
}

#[derive(Clone, Debug)]
pub struct Item {
    pub id: usize,
    pub count: usize,
    data: Option<Arc<Details>>,
}

impl Item {
    pub fn read(r: &mut Input<'_>, db: &Registry) -> Result<Option<Self>> {
        Self::stack(r, db, 0, &mut 512)
    }

    fn stack(
        r: &mut Input<'_>,
        db: &Registry,
        depth: u8,
        budget: &mut usize,
    ) -> Result<Option<Self>> {
        let count = if db.protocol == 766 {
            usize::from(r.byte()?)
        } else {
            r.count(9999)?
        };
        if db.protocol == 766 && count > 127 {
            return Err(invalid("negative item count"));
        }
        if count == 0 {
            return Ok(None);
        }
        let id = r.count(db.items.len() - 1)?;
        Self::fields(r, db, id, count, false, depth, budget).map(Some)
    }

    pub fn template(r: &mut Input<'_>, db: &Registry, cost: bool) -> Result<Self> {
        Self::nested_template(r, db, cost, 0, &mut 512)
    }

    fn nested_template(
        r: &mut Input<'_>,
        db: &Registry,
        cost: bool,
        depth: u8,
        budget: &mut usize,
    ) -> Result<Self> {
        let id = r.count(db.items.len() - 1)?;
        let count = r.count(9999)?;
        if count == 0 {
            return Err(invalid("empty template"));
        }
        Self::fields(r, db, id, count, cost, depth, budget)
    }
    fn fields(
        r: &mut Input<'_>,
        db: &Registry,
        id: usize,
        count: usize,
        cost: bool,
        depth: u8,
        budget: &mut usize,
    ) -> Result<Self> {
        if depth > 6 {
            return Err(invalid("nested item depth"));
        }
        let added = r.count(128)?;
        let removed = if cost { 0 } else { r.count(128)? };
        let mut details = Details::default();
        for _ in 0..added {
            let tag = &db.components[r.count(db.components.len() - 1)?];
            let props = &mut details.properties;
            match tag.as_str() {
                "custom_name" | "item_name" => {
                    let value = nbt::read(r)?.text;
                    if details.display.is_none() || tag == "custom_name" {
                        details.display = Some(value)
                    }
                }
                "item_model" => details.model = Some(r.text(512)?.to_owned()),
                "lore" => {
                    let mut size = 0;
                    for _ in 0..r.count(256)? {
                        if db.protocol <= 769 && r.0.first() == Some(&0) {
                            r.byte()?;
                            continue;
                        }
                        let line = nbt::read(r)?.text;
                        size += line.len();
                        if details.lore.len() < 32 && size <= 4096 {
                            details.lore.push(line)
                        } else {
                            props.insert("loreTruncated".into(), true.into());
                        }
                    }
                }
                "custom_data"
                | "map_decorations"
                | "intangible_projectile"
                | "lock"
                | "recipes"
                | "debug_stick_state"
                | "bucket_entity_data"
                | "container_loot"
                | "entity_data"
                | "block_entity_data" => {
                    if db.protocol >= 773
                        && matches!(tag.as_str(), "entity_data" | "block_entity_data")
                    {
                        r.var()?;
                    }
                    nbt::read(r)?;
                }
                "max_stack_size" | "max_damage" | "damage" | "repair_cost" | "rarity"
                | "map_id" | "base_color" | "dye" => {
                    props.insert(tag.clone(), r.var()?.into());
                }
                "enchantable"
                | "map_post_processing"
                | "ominous_bottle_amplifier"
                | "additional_trade_cost"
                | "block_transformer"
                | "provides_pottery_pattern" => {
                    r.var()?;
                }
                "creative_slot_lock"
                | "fire_resistant"
                | "glider"
                | "waxed"
                | "hide_tooltip"
                | "hide_additional_tooltip" => {}
                "damage_resistant"
                | "tooltip_style"
                | "note_block_sound"
                | "provides_banner_patterns" => {
                    r.text(512)?;
                }
                "unbreakable" => {
                    if db.protocol <= 769 {
                        r.byte()?;
                    }
                    props.insert(tag.clone(), true.into());
                }
                "enchantment_glint_override" => {
                    props.insert(tag.clone(), (r.byte()? != 0).into());
                }
                "dyed_color" | "map_color" => {
                    props.insert(tag.clone(), r.int()?.into());
                    if tag == "dyed_color" && db.protocol <= 769 {
                        r.byte()?;
                    }
                }
                "minimum_attack_charge" | "potion_duration_scale" => {
                    r.float()?;
                }
                "custom_model_data" if db.protocol < 769 => {
                    props.insert(tag.clone(), r.var()?.into());
                }
                "custom_model_data" => {
                    let mut data = json!({});
                    for key in ["floats", "flags", "strings", "colors"] {
                        let n = r.count(256)?;
                        let mut values = Vec::with_capacity(n.min(16));
                        for i in 0..n {
                            let value = match key {
                                "floats" => Value::from(r.float()?),
                                "flags" => Value::from(r.byte()? != 0),
                                "strings" => Value::from(r.text(1024)?),
                                _ => Value::from(r.int()?),
                            };
                            if i < 16 && value.as_str().is_none_or(|t| t.len() <= 256) {
                                values.push(value)
                            } else {
                                data["truncated"] = true.into()
                            }
                        }
                        if n > 0 {
                            data[key] = Value::Array(values)
                        }
                    }
                    props.insert(tag.clone(), data);
                }
                "enchantments" | "stored_enchantments" => {
                    let mut pairs = Vec::new();
                    for i in 0..r.count(256)? {
                        let (key, level) = (r.var()?, r.var()?);
                        if i < 32 {
                            pairs.push(json!([key, level]))
                        } else {
                            props.insert("enchantmentsTruncated".into(), true.into());
                        }
                    }
                    if db.protocol <= 769 {
                        r.byte()?;
                    }
                    props.insert(tag.clone(), Value::Array(pairs));
                }
                "tooltip_display" => {
                    r.byte()?;
                    for _ in 0..r.count(128)? {
                        r.var()?;
                    }
                }
                "attribute_modifiers" => {
                    for _ in 0..r.count(256)? {
                        r.var()?;
                        if db.protocol == 766 {
                            r.take(16)?;
                        }
                        r.text(512)?;
                        r.double()?;
                        r.var()?;
                        r.var()?;
                        if db.protocol >= 771 && r.count(2)? == 2 {
                            nbt::read(r)?;
                        }
                    }
                    if db.protocol <= 769 {
                        r.byte()?;
                    }
                }
                "potion_contents" => {
                    props.insert(tag.clone(), potion(r, db.protocol)?);
                }
                "food" => {
                    r.var()?;
                    r.float()?;
                    r.byte()?;
                    if db.protocol < 768 {
                        r.float()?;
                        if db.protocol == 767 {
                            *budget = budget
                                .checked_sub(1)
                                .ok_or_else(|| invalid("nested item count"))?;
                            Self::stack(r, db, depth + 1, budget)?;
                        }
                        for _ in 0..r.count(128)? {
                            effect(r)?;
                            r.float()?;
                        }
                    }
                }
                "container" | "bundle_contents" | "charged_projectiles" => {
                    let slots = r.count(256)?;
                    *budget = budget
                        .checked_sub(slots)
                        .ok_or_else(|| invalid("nested item count"))?;
                    let mut children = Vec::new();
                    let mut occupied = 0;
                    for slot in 0..slots {
                        let item = if db.protocol < 775 {
                            Self::stack(r, db, depth + 1, budget)?
                        } else if tag == "container" && r.byte()? == 0 {
                            None
                        } else {
                            Some(Self::nested_template(r, db, false, depth + 1, budget)?)
                        };
                        if let Some(item) = item {
                            occupied += 1;
                            if depth == 0 && children.len() < 16 {
                                children.push(json!([slot, db.items[item.id], item.count]));
                            }
                        }
                    }
                    if depth == 0 {
                        props.insert(
                            tag.clone(),
                            json!({"occupied":occupied,"items":children,"truncated":occupied>16}),
                        );
                    }
                }
                "fireworks" => {
                    let flight = r.count(255)?;
                    let n = r.count(256)?;
                    for _ in 0..n {
                        explosion(r)?;
                    }
                    props.insert(tag.clone(), json!({"flight":flight,"explosions":n}));
                }
                "firework_explosion" => {
                    props.insert(tag.clone(), explosion(r)?.into());
                }
                "profile" => {
                    props.insert(tag.clone(), profile(r, db.protocol)?);
                }
                "trim" => {
                    let (material, pattern) = (r.var()?, r.var()?);
                    if material <= 0 || pattern <= 0 {
                        return Err(invalid("inline trim unsupported"));
                    }
                    if db.protocol <= 769 {
                        r.byte()?;
                    }
                    props.insert(
                        tag.clone(),
                        json!({"material":material-1,"pattern":pattern-1}),
                    );
                }
                "banner_patterns" => {
                    let mut layers = Vec::new();
                    for i in 0..r.count(128)? {
                        let pattern = r.var()?;
                        if pattern == 0 {
                            r.text(512)?;
                            r.text(512)?;
                        }
                        let dye = r.count(15)?;
                        if i < 16 {
                            layers.push(json!([pattern.checked_sub(1).filter(|n| *n >= 0), dye]));
                        }
                    }
                    props.insert(tag.clone(), Value::Array(layers));
                }
                "use_cooldown" => {
                    r.float()?;
                    if r.byte()? != 0 {
                        r.text(512)?;
                    }
                }
                "use_effects" => {
                    r.take(2)?;
                    r.float()?;
                }
                "block_state" => {
                    for _ in 0..r.count(128)? {
                        r.text(512)?;
                        r.text(512)?;
                    }
                }
                "written_book_content" | "writable_book_content" => {
                    props.insert("book".into(), book(r, tag == "written_book_content")?);
                }
                _ => return Err(invalid("unsupported item component")),
            }
        }
        for _ in 0..removed {
            r.count(db.components.len() - 1)?;
        }
        let data = (details.display.is_some()
            || details.model.is_some()
            || !details.lore.is_empty()
            || !details.properties.is_empty())
        .then(|| Arc::new(details));
        Ok(Self { id, count, data })
    }

    pub fn matches(&self, display: Option<&str>, model: Option<&str>, lore: Option<&str>) -> bool {
        let d = self.data.as_deref();
        display.is_none_or(|t| d.and_then(|m| m.display.as_deref()) == Some(t))
            && model.is_none_or(|t| d.and_then(|m| m.model.as_deref()) == Some(t))
            && lore.is_none_or(|t| d.is_some_and(|m| m.lore.iter().any(|line| line == t)))
    }

    pub fn json(&self, db: &Registry, slot: usize) -> Value {
        let mut out = json!({"name":db.items[self.id],"count":self.count,"slot":slot});
        if let Some(data) = &self.data {
            if let Some(s) = &data.display {
                out["display"] = s.as_str().into()
            }
            if let Some(s) = &data.model {
                out["model"] = s.as_str().into()
            }
        }
        out
    }

    // Only the active enchantment component participates in an equipment
    // comparison. Stored book effects and unrelated components are out of scope.
    pub fn enchantments(&self, names: &[String]) -> Option<serde_json::Map<String, Value>> {
        let mut out = serde_json::Map::new();
        if let Some(data) = &self.data {
            if data.properties.contains_key("enchantmentsTruncated") {
                return None;
            }
            if let Some(list) = data.properties.get("enchantments") {
                for pair in list.as_array()? {
                    let id = usize::try_from(pair[0].as_u64()?).ok()?;
                    let key = names.get(id)?;
                    let level = pair[1].as_i64()?;
                    if out.insert(key.clone(), level.into()).is_some() {
                        return None;
                    }
                }
            }
        }
        Some(out)
    }

    pub fn detail(&self, db: &Registry, slot: usize) -> Value {
        let mut out = self.json(db, slot);
        if let Some(data) = &self.data {
            if !data.lore.is_empty() {
                out["lore"] = json!(data.lore);
            }
            if !data.properties.is_empty() {
                out["components"] = json!(data.properties);
            }
        }
        out
    }
}

fn book(r: &mut Input<'_>, written: bool) -> Result<Value> {
    let mut out = json!({});
    if written {
        let title = r.text(512)?;
        out["title"] = if r.byte()? != 0 { r.text(512)? } else { title }.into();
        out["author"] = r.text(512)?.into();
        r.var()?;
    }
    let count = r.count(100)?;
    let mut pages = Vec::new();
    let mut total = 0;
    for _ in 0..count {
        let page = if written {
            let original = nbt::read(r)?.text;
            if r.0.first() == Some(&0) {
                r.byte()?;
                original
            } else {
                nbt::read(r)?.text
            }
        } else {
            let original = r.text(16384)?;
            if r.byte()? != 0 {
                r.text(16384)?
            } else {
                original
            }
            .to_owned()
        };
        total += page.len();
        if total <= 4096 && pages.len() < 8 {
            pages.push(page)
        }
    }
    if written {
        r.byte()?;
    }
    out["pageCount"] = count.into();
    out["pages"] = pages.into();
    Ok(out)
}

fn explosion(r: &mut Input<'_>) -> Result<usize> {
    let shape = r.count(4)?;
    for _ in 0..2 {
        let n = r.count(256)?;
        r.take(n * 4)?;
    }
    r.take(2)?;
    Ok(shape)
}

// Keep the visible name only. Never return texture URLs, signatures or
// arbitrary profile properties, and never resolve them over the network.
fn profile(r: &mut Input<'_>, protocol: i32) -> Result<Value> {
    let complete = protocol >= 773 && r.count(1)? == 1;
    let name = if complete {
        r.take(16)?;
        Some(r.text(64)?)
    } else {
        let name = if r.byte()? != 0 {
            Some(r.text(64)?)
        } else {
            None
        };
        if r.byte()? != 0 {
            r.take(16)?;
        }
        name
    };
    for _ in 0..r.count(64)? {
        r.text(512)?;
        r.text(65536)?;
        if r.byte()? != 0 {
            r.text(65536)?;
        }
    }
    if protocol >= 773 {
        for _ in 0..3 {
            if r.byte()? != 0 {
                r.text(512)?;
            }
        }
        if r.byte()? != 0 {
            r.var()?;
        }
    }
    Ok(json!({"name":name}))
}

fn effect(r: &mut Input<'_>) -> Result<()> {
    r.var()?;
    for _ in 0..=16 {
        r.var()?;
        r.var()?;
        r.take(3)?;
        if r.byte()? == 0 {
            return Ok(());
        }
    }
    Err(invalid("nested effect limit"))
}

fn potion(r: &mut Input<'_>, protocol: i32) -> Result<Value> {
    let mut out = json!({});
    if r.byte()? != 0 {
        out["id"] = r.var()?.into();
    }
    if r.byte()? != 0 {
        out["color"] = r.int()?.into();
    }
    for _ in 0..r.count(128)? {
        effect(r)?;
    }
    if protocol >= 768 && r.byte()? != 0 {
        out["customName"] = r.text(512)?.into();
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested_stacks_are_bounded_and_profiles_drop_payloads() {
        let db = Registry::load("1.21.4").unwrap();
        let id = db.components.iter().position(|k| k == "container").unwrap();
        let mut nested = vec![1, 1, 1, 0];
        crate::wire::var(&mut nested, id as i32);
        nested.push(1);
        let mut bytes = nested.repeat(7);
        bytes.extend([1, 1, 0, 0]);
        assert!(Item::read(&mut Input(&bytes), &db).is_err());
        let mut many = nested[..nested.len() - 1].to_vec();
        crate::wire::var(&mut many, 257);
        assert!(Item::read(&mut Input(&many), &db).is_err());
        let mut data = vec![1];
        crate::wire::text(&mut data, "Player");
        data.extend([0, 1]);
        crate::wire::text(&mut data, "textures");
        crate::wire::text(&mut data, "opaque");
        data.push(0);
        let mut r = Input(&data);
        assert_eq!(profile(&mut r, 769).unwrap(), json!({"name":"Player"}));
        assert!(r.0.is_empty());
        let mut data = vec![1];
        data.extend([0; 16]);
        crate::wire::text(&mut data, "NewName");
        data.extend([0, 0, 0, 0, 0]);
        let mut r = Input(&data);
        assert_eq!(profile(&mut r, 779).unwrap(), json!({"name":"NewName"}));
        assert!(r.0.is_empty());
    }
    #[test]
    fn potion_name_starts_at_1_21_2() {
        let mut r = Input(&[1, 3, 0, 0, 1, 1, b'x']);
        assert_eq!(potion(&mut r, 767).unwrap(), json!({"id":3}));
        assert_eq!(r.0, &[1, 1, b'x']);
        let mut r = Input(&[1, 3, 0, 0, 1, 1, b'x']);
        assert_eq!(
            potion(&mut r, 768).unwrap(),
            json!({"id":3,"customName":"x"})
        );
        assert!(r.0.is_empty());
    }
}

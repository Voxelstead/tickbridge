//! State names stay exact, including the block's defaults for omitted
//! properties. A trailing * is an explicit opt-in to a wider selection.
//! Expansion happens once per brush/remap, never inside the voxel loop.
use super::{Block, Outcome, Registry, State, state};
pub const LIMIT: usize = 4096;

pub fn select(db: &Registry, expr: &str) -> Outcome<Vec<State>> {
    if expr.len() > 256 {
        return Err("INVALID_STATE".into());
    }
    let Some((name, pattern)) = expr.strip_suffix("*]").and_then(|v| v.split_once('[')) else {
        return Ok(vec![state(db, expr).ok_or("INVALID_STATE")?]);
    };
    let b = block(db, name)?;
    let filter = filter(b, pattern)?;
    let count = b
        .properties()
        .iter()
        .map(|(_, values)| values.len() as State)
        .product::<State>();
    let selected = (b.start..b.start + count)
        .filter(|&id| {
            filter
                .iter()
                .all(|&(key, v)| b.property(id, key) == Some(v))
        })
        .collect();
    Ok(selected)
}
fn filter<'a>(b: &Block, pattern: &'a str) -> Outcome<Vec<(&'a str, &'a str)>> {
    Ok(if pattern.is_empty() {
        vec![]
    } else {
        let keys = pattern
            .strip_suffix(',')
            .filter(|v| !v.is_empty())
            .ok_or("INVALID_STATE")?;
        b.resolve(keys).ok_or("INVALID_STATE")?;
        keys.split(',')
            .map(|s| s.split_once('=').unwrap())
            .collect()
    })
}

// In the player API plain names have always meant any state of the
// material. Only a bracketed selector narrows the pre/postcondition.
// Resolve against the observed block directly, without expanding a
// wildcard to thousands of state IDs for each sample of a wait.
pub fn matches(db: &Registry, id: State, expr: &str) -> bool {
    let Some(b) = db.block(id) else { return false };
    let expr = expr.strip_prefix("minecraft:").unwrap_or(expr);
    let Some((name, rest)) = expr.split_once('[') else {
        return b.name == expr;
    };
    if name != b.name {
        return false;
    }
    if let Some(keys) = rest.strip_suffix("*]") {
        return filter(b, keys)
            .is_ok_and(|pairs| pairs.into_iter().all(|(k, v)| b.property(id, k) == Some(v)));
    }
    rest.strip_suffix(']')
        .filter(|s| !s.is_empty())
        .and_then(|s| b.resolve(s))
        == Some(id)
}
fn block<'a>(db: &'a Registry, name: &str) -> Outcome<&'a Block> {
    let key = name.strip_prefix("minecraft:").unwrap_or(name);
    db.blocks
        .iter()
        .find(|b| b.name == key)
        .ok_or_else(|| "INVALID_STATE".into())
}

pub fn replacement(db: &Registry, src: &[State], to: &str) -> Outcome<Vec<State>> {
    let Some(name) = to.strip_suffix("[*]") else {
        return Ok(vec![state(db, to).ok_or("INVALID_STATE")?; src.len()]);
    };
    let dest = block(db, name)?;
    src.iter()
        .map(|&id| {
            let old = db.block(id).ok_or("INVALID_STATE")?;
            // Offsets are interchangeable only when the property names,
            // radices AND value order match for this particular protocol.
            if old.properties() != dest.properties() {
                return Err("INCOMPATIBLE_PROPERTIES".into());
            }
            Ok(dest.start + (id - old.start))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_defaults_and_wildcards_never_drop_properties() {
        for version in ["1.20.5", "26.3", "26.4.1"] {
            let db = Registry::load(version).unwrap();
            let select = |s| super::select(&db, s);
            let default = select("stone_brick_stairs").unwrap();
            assert_eq!(default.len(), 1);
            let all = select("stone_brick_stairs[*]").unwrap();
            assert_eq!(all.len(), 80);
            let north = select("stone_brick_stairs[facing=north,waterlogged=false,*]").unwrap();
            assert_eq!(north.len(), 10);
            let changed = replacement(&db, &north, "spruce_stairs[*]").unwrap();
            for (&from, &to) in north.iter().zip(&changed) {
                let label = db.label(from).unwrap();
                assert!(label.contains("facing=north") && label.contains("waterlogged=false"));
                assert_eq!(
                    db.label(to).unwrap(),
                    label.replace("stone_brick_stairs", "spruce_stairs")
                );
            }
            assert!(replacement(&db, &north, "stone_slab[*]").is_err());
            for bad in [
                "stone[,*]",
                "stone[facing=north,*]",
                "stone_brick_stairs[half=top*]",
                "stone_brick_stairs[half=top,half=bottom,*]",
            ] {
                assert!(select(bad).is_err());
            }
        }
    }
}

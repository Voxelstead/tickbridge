//! Optional detached design data carried in Sponge Metadata. Geometry
//! remains a normal Sponge block volume. The checksum detects stale masks
//! after third-party edits. It conveys no identity or Studio authority.
use crate::{
    model::{Plan, marks},
    registry::Registry,
    server::Outcome,
    wire::invalid,
    world::{Grid, Pos},
};
use sha2::{Digest, Sha256};
use std::io;

pub(super) const KEY: &str = "tickbridge:component_v1";
pub(super) const LIMIT: usize = 32768;

fn digest(grid: &Grid, offset: Pos, version: i32, payload: &[u8]) -> [u8; 32] {
    let mut sha = Sha256::new();
    sha.update(KEY);
    sha.update(version.to_be_bytes());
    for v in grid.size {
        sha.update((v as u16).to_be_bytes());
    }
    for v in offset {
        sha.update(v.to_be_bytes());
    }
    for v in &grid.ids {
        sha.update(v.to_be_bytes());
    }
    sha.update(payload);
    sha.finalize().into()
}

// [SHA-256, one bit per XZY cell (low bit first), local marks as JSON].
// A targeted air cell intentionally clears a space. A gap does nothing.
pub(super) fn pack(grid: &Grid, offset: Pos, db: &Registry, plan: &Plan) -> io::Result<Vec<u8>> {
    if plan.baseline.is_some() || grid.ids.len() > 65536 {
        return Err(invalid("component source"));
    }
    let mut bytes = vec![0; 32 + grid.ids.len().div_ceil(8)];
    for &index in &plan.targets {
        let i = usize::from(index);
        if i >= grid.ids.len() {
            return Err(invalid("component index"));
        }
        bytes[32 + i / 8] |= 1 << (i % 8);
    }
    serde_json::to_writer(&mut bytes, &plan.marks)?;
    if bytes.len() > LIMIT {
        return Err(invalid("component limit"));
    }
    let checksum = digest(grid, offset, db.data_version, &bytes[32..]);
    bytes[..32].copy_from_slice(&checksum);
    Ok(bytes)
}

pub(super) fn unpack(grid: &Grid, db: &Registry, data: Option<Vec<u8>>) -> Outcome<Plan> {
    let bytes = data.ok_or("COMPONENT_MISSING")?;
    let n = grid.ids.len();
    let width = n.div_ceil(8);
    if n > 65536
        || bytes.len() <= 32 + width
        || bytes.len() > LIMIT
        || bytes[..32] != digest(grid, grid.origin, db.data_version, &bytes[32..])
    {
        return Err("INVALID_COMPONENT".into());
    }
    let (mask, raw) = bytes[32..].split_at(width);
    if !n.is_multiple_of(8) && mask[width - 1] >> (n % 8) != 0 {
        return Err("INVALID_COMPONENT".into());
    }
    let marks = serde_json::from_slice(raw).map_err(|_| "INVALID_COMPONENT")?;
    marks::validate(&marks)?;
    let mut targets = Vec::new();
    for (i, &id) in grid.ids.iter().enumerate() {
        if mask[i / 8] & (1 << (i % 8)) != 0 {
            targets.push(i as u16);
        } else if !db.block(id).is_some_and(|b| b.air()) {
            return Err("INVALID_COMPONENT".into());
        }
    }
    Ok(Plan {
        baseline: None,
        marks,
        targets,
    })
}

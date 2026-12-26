//! Plan the actual wire budget, including the complete before palette for
//! revisions. An ordinary placement never encodes an overwrite.
use super::{Cell, Mode, Part};
use crate::{
    registry::Registry,
    server::Outcome,
    world::{Grid, Pos, UNKNOWN},
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

const MAX_TARGETS: usize = 4096;
const MAX_STATES: usize = 96;
const MAX_BYTES: usize = 32766;
const HEADER: usize = 32 + 113 + 15;
pub(super) const PARTS: usize = 32;

#[derive(Default)]
struct Packet {
    rows: Vec<u8>,
    palette: BTreeMap<u16, u8>,
    labels: Vec<u8>,
    cells: Vec<Cell>,
}
impl Packet {
    fn push(&mut self, db: &Registry, origin: Pos, cell: Cell, mode: Mode) -> Outcome<bool> {
        let revise = mode == Mode::Revise;
        let size = if revise { 5 } else { 4 };
        if self.cells.len() == MAX_TARGETS {
            return Ok(false);
        }
        let mut extra = Vec::new();
        let mut codes = [0; 2];
        let ids = [cell.after, cell.before];
        for i in 0..if revise { 2 } else { 1 } {
            codes[i] = if let Some(&v) = self.palette.get(&ids[i]) {
                v
            } else if i > 0 && ids[0] == ids[1] {
                codes[0]
            } else {
                if self.palette.len() + extra.len() >= MAX_STATES {
                    return Ok(false);
                }
                let b = db.block(ids[i]).ok_or("UNLOADED")?;
                // In apply, an air target can only assert pre-existing air.
                // layout() rejects every non-air replacement before encoding.
                if ids[i] != 0 && !b.studio_state(ids[i]) {
                    return Err("UNSUPPORTED_MATERIAL".into());
                }
                let label = b.label(ids[i]);
                if label.len() > 255 {
                    return Err("UNSUPPORTED_MATERIAL".into());
                }
                let code = (self.palette.len() + extra.len()) as u8;
                extra.push((ids[i], label));
                code
            }
        }
        let bytes: usize = extra.iter().map(|(_, v)| v.len() + 1).sum();
        if HEADER + self.rows.len() + size + self.labels.len() + bytes > MAX_BYTES {
            return Ok(false);
        }
        for (id, label) in extra {
            self.palette.insert(id, self.palette.len() as u8);
            self.labels.push(label.len() as u8);
            self.labels.extend(label.as_bytes());
        }
        for (v, o) in cell.at.into_iter().zip(origin) {
            self.rows.push((v - o) as u8);
        }
        if mode == Mode::Apply && cell.before == cell.after {
            codes[0] |= 128;
        }
        self.rows.extend(&codes[..size - 3]);
        self.cells.push(cell);
        Ok(true)
    }

    // Roll back only the uncommitted suffix when a linked group needs
    // a fresh packet. Never clone the palette or previously encoded rows.
    fn cluster(&mut self, db: &Registry, origin: Pos, cells: &[Cell], mode: Mode) -> Outcome<bool> {
        let start = (
            self.cells.len(),
            self.rows.len(),
            self.labels.len(),
            self.palette.len(),
        );
        if start.0 + cells.len() > MAX_TARGETS {
            return Ok(false);
        }
        for &c in cells {
            if !self.push(db, origin, c, mode)? {
                self.cells.truncate(start.0);
                self.rows.truncate(start.1);
                self.labels.truncate(start.2);
                self.palette.retain(|_, code| usize::from(*code) < start.3);
                return Ok(false);
            }
        }
        Ok(true)
    }
    fn finish(self, origin: Pos) -> Part {
        let mut payload = Vec::with_capacity(15 + self.labels.len() + self.rows.len());
        for v in origin {
            payload.extend(v.to_be_bytes());
        }
        payload.extend((self.cells.len() as u16).to_be_bytes());
        payload.push(self.palette.len() as u8);
        payload.extend(self.labels);
        payload.extend(self.rows);
        Part {
            id: String::new(),
            cells: self.cells,
            payload,
        }
    }
}

pub(super) fn split(
    db: &Registry,
    grid: &Grid,
    base: Option<&Grid>,
    targets: &[u16],
    mode: Mode,
) -> Outcome<Vec<Part>> {
    let parts = pack(db, grid, base, targets, mode, &[])?;
    if parts.len() == 1 || mode == Mode::Audit {
        return Ok(parts);
    }
    let base = base.ok_or("SURVEY_REQUIRED")?;
    if let Some(sorted) = order(db, grid, base, parts) {
        return Ok(sorted);
    }
    // Two otherwise independent contacts can straddle the same packet
    // boundary in opposite directions. Repack once, treating each connected
    // set of changing supports as a unit. Retain all size and order checks.
    let mut links = vec![Vec::new(); grid.ids.len()];
    let cells = targets.iter().map(|&i| grid.pos(i as usize));
    crate::support::dependencies(db, base, grid, cells, |a, b| {
        links[a].push(b);
        links[b].push(a);
    })
    .ok_or("SUPPORT_CYCLE")?;
    let parts = pack(db, grid, Some(base), targets, mode, &links).map_err(|_| "SUPPORT_CYCLE")?;
    order(db, grid, base, parts).ok_or("SUPPORT_CYCLE".into())
}

fn pack(
    db: &Registry,
    grid: &Grid,
    base: Option<&Grid>,
    targets: &[u16],
    mode: Mode,
    links: &[Vec<usize>],
) -> Outcome<Vec<Part>> {
    if targets.is_empty() {
        return Err("STUDIO_LIMIT".into());
    }
    // A vertical pair can straddle the 4096th row, and a horizontal
    // pair can straddle a 64-wide tile. Traverse both pre- and post-edit
    // links so a shifted row of pairs stays in the same commit.
    let mut pending = vec![false; grid.ids.len()];
    for &idx in targets {
        if std::mem::replace(&mut pending[usize::from(idx)], true) {
            return Err("DUPLICATE_TARGET".into());
        }
    }
    let mut packets = BTreeMap::<Pos, (Vec<Part>, Packet)>::new();
    let mut extra = 0;
    let mut queue = Vec::new();
    let mut cluster = Vec::new();
    for &idx in targets {
        let index = usize::from(idx);
        if !std::mem::take(&mut pending[index]) {
            continue;
        }
        queue.push(index);
        cluster.clear();
        let mut min = grid.pos(index);
        let mut max = min;
        while let Some(i) = queue.pop() {
            let at = grid.pos(i);
            let after = grid.ids[i];
            let before = if mode == Mode::Audit {
                after
            } else {
                base.ok_or("SURVEY_REQUIRED")?.ids[i]
            };
            if before == UNKNOWN || after == UNKNOWN {
                return Err("UNLOADED".into());
            }
            if mode == Mode::Apply && before != 0 && before != after {
                return Err("STALE_EDIT".into());
            }
            for data in [Some(grid), base].into_iter().flatten() {
                for j in crate::support::partners(db, data, i).into_iter().flatten() {
                    if std::mem::take(&mut pending[j]) {
                        queue.push(j)
                    }
                }
            }
            if let Some(extra) = links.get(i) {
                for &j in extra {
                    if std::mem::take(&mut pending[j]) {
                        queue.push(j)
                    }
                }
            }
            for k in 0..3 {
                min[k] = min[k].min(at[k]);
                max[k] = max[k].max(at[k]);
            }
            cluster.push(Cell { at, before, after });
        }
        if (0..3).any(|k| max[k] - min[k] >= 64) {
            return Err("LINKED_SPAN_LIMIT".into());
        }
        let origin = std::array::from_fn(|k| {
            let tile = grid.origin[k] + ((min[k] - grid.origin[k]) / 64) * 64;
            tile.max(max[k] - 63)
        });
        let (finished, batch) = packets.entry(origin).or_default();
        if !batch.cluster(db, origin, &cluster, mode)? {
            if batch.cells.is_empty() {
                return Err("LINKED_PACKET_LIMIT".into());
            }
            finished.push(std::mem::take(batch).finish(origin));
            extra += 1;
            if !batch.cluster(db, origin, &cluster, mode)? {
                return Err("LINKED_PACKET_LIMIT".into());
            }
        }
        if packets.len() + extra > PARTS {
            return Err("BATCH_LIMIT".into());
        }
    }
    let mut parts = Vec::with_capacity(packets.len() + extra);
    for (origin, (mut ready, batch)) in packets {
        parts.append(&mut ready);
        parts.push(batch.finish(origin));
    }
    Ok(parts)
}

fn order(db: &Registry, grid: &Grid, base: &Grid, parts: Vec<Part>) -> Option<Vec<Part>> {
    let order = parts
        .iter()
        .enumerate()
        .flat_map(|(i, p)| p.cells.iter().map(move |c| (i, c.at)));
    let schedule = crate::support::schedule(db, base, grid, parts.len(), order)?;
    let mut slots: Vec<_> = parts.into_iter().map(Some).collect();
    Some(
        schedule
            .into_iter()
            .map(|i| slots[i].take().unwrap())
            .collect(),
    )
}

pub(crate) fn packets(
    db: &Registry,
    before: &Grid,
    after: &Grid,
    targets: &[u16],
    apply: bool,
) -> Outcome<usize> {
    split(
        db,
        after,
        Some(before),
        targets,
        if apply { Mode::Apply } else { Mode::Revise },
    )
    .map(|parts| parts.len())
}

pub(crate) fn limits(
    db: &Registry,
    grid: &Grid,
    base: Option<&Grid>,
    targets: &[u16],
    revise: bool,
) -> Option<Value> {
    let mut reasons = vec![];
    if targets.is_empty() || targets.len() > MAX_TARGETS {
        reasons.push("targets");
    }
    if grid.size.iter().any(|&v| v > 64) {
        reasons.push("span");
    }
    let mut types = BTreeSet::new();
    for &idx in targets {
        types.insert(grid.ids[usize::from(idx)]);
        if revise && let Some(base) = base {
            types.insert(base.ids[usize::from(idx)]);
        }
    }
    if types.len() > MAX_STATES {
        reasons.push("states");
    }
    let labels: usize = types
        .iter()
        .filter_map(|&id| db.label(id))
        .map(|l| 1 + l.len())
        .sum();
    let bytes = HEADER + labels + targets.len() * if revise { 5 } else { 4 };
    if bytes > MAX_BYTES {
        reasons.push("bytes");
    }
    if reasons.is_empty() {
        return None;
    }
    Some(json!({"over":reasons,"states":types.len(),"bytes":bytes,
        "max":{"span":64,"targets":MAX_TARGETS,"states":MAX_STATES,"bytes":MAX_BYTES}}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn opposite_supports_across_a_full_packet_are_packed_with_their_anchors() {
        let db = Registry::load("26.3").unwrap();
        let state = |key| crate::model::state(&db, key).unwrap();
        let empty = Grid {
            origin: [0; 3],
            size: [64, 2, 64],
            ids: vec![0; 8192],
        };
        let mut built = empty.clone();
        built.ids[..4097].fill(state("stone"));
        built.ids[0] = state("lantern[hanging=true]");
        built.ids[4097] = state("lantern");
        let ids = (0..4098).collect::<Vec<_>>();
        let raw = pack(&db, &built, Some(&empty), &ids, Mode::Apply, &[]).unwrap();
        assert!(order(&db, &built, &empty, raw).is_none());
        for (a, b, op) in [
            (&empty, &built, Mode::Apply),
            (&built, &empty, Mode::Revise),
        ] {
            let result = split(&db, b, Some(a), &ids, op).unwrap();
            assert_eq!(result.len(), 2);
            let mut current = a.clone();
            for part in result {
                assert!(part.cells.len() <= 4096);
                let mut next = current.clone();
                for c in part.cells {
                    let j = next.index(c.at).unwrap();
                    next.ids[j] = c.after
                }
                crate::support::preflight(&db, &current, &next).unwrap();
                current = next;
            }
            assert_eq!(current.ids, b.ids)
        }
    }
    #[test]
    fn paired_targets_never_cross_tile_or_record_seams() {
        let db = Registry::load("26.3").unwrap();
        let tile = |name| crate::model::state(&db, name).unwrap();
        for (size, i, j, one, two) in [
            (
                [128, 1, 1],
                63usize,
                64usize,
                "red_bed[part=foot,facing=east]",
                "red_bed[part=head,facing=east]",
            ),
            (
                [32, 5, 32],
                4095,
                5119,
                "oak_door[half=lower]",
                "oak_door[half=upper]",
            ),
            (
                [1, 66, 1],
                63,
                64,
                "rose_bush[half=lower]",
                "rose_bush[half=upper]",
            ),
        ] {
            let len = size.iter().product();
            let a = Grid {
                origin: [-64, 40, 9],
                size,
                ids: vec![0; len],
            };
            let mut b = Grid {
                origin: a.origin,
                size,
                ids: vec![1; len],
            };
            b.ids[i] = tile(one);
            b.ids[j] = tile(two);
            let all: Vec<u16> = (0..len as u16).collect();
            for (before, after, mode) in [(&a, &b, Mode::Apply), (&b, &a, Mode::Revise)] {
                let parts = split(&db, after, Some(before), &all, mode).unwrap();
                assert!(
                    parts
                        .iter()
                        .any(|p| p.cells.iter().any(|c| c.at == a.pos(i))
                            && p.cells.iter().any(|c| c.at == a.pos(j)))
                );
                assert_eq!(parts.iter().map(|p| p.cells.len()).sum::<usize>(), len);
            }
            b.ids[j] = 0;
            assert_eq!(
                crate::support::preflight(&db, &a, &b).unwrap_err().0["error"],
                "UNSUPPORTED_PLAN"
            );
        }
    }

    #[test]
    fn splits_span_count_and_joint_palette_before_writing() {
        let db = Registry::load("26.3").unwrap();
        let a = Grid {
            origin: [-64, 100, -2],
            size: [128, 1, 65],
            ids: vec![0; 128 * 65],
        };
        let mut b = Grid {
            origin: a.origin,
            size: a.size,
            ids: vec![1; a.ids.len()],
        };
        let all: Vec<u16> = (0..b.ids.len() as u16).collect();
        let info = limits(&db, &b, Some(&a), &all, false).unwrap();
        assert_eq!(info["over"], json!(["targets", "span", "bytes"]));
        let parts = split(&db, &b, Some(&a), &all, Mode::Apply).unwrap();
        assert_eq!(parts.len(), 4);
        assert_eq!(
            parts.iter().map(|p| p.cells.len()).sum::<usize>(),
            all.len()
        );
        b.ids[..98].copy_from_slice(
            &db.blocks
                .iter()
                .filter(|b| b.studio_state(b.default))
                .map(|b| b.default)
                .take(98)
                .collect::<Vec<_>>(),
        );
        assert!(
            limits(&db, &b, Some(&a), &all, true).unwrap()["states"]
                .as_u64()
                .unwrap()
                >= 99
        );
        assert!(
            split(&db, &b, Some(&a), &all, Mode::Revise)
                .unwrap()
                .iter()
                .all(|p| p.payload.len() + 145 <= MAX_BYTES)
        );
    }
}

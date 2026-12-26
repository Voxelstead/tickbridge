//! Per-perspective chunk cache. Absent sections never imply air.
use crate::wire::{Input, invalid};
use std::{cell::Cell, collections::HashMap, io::Result};

pub type Pos = [i32; 3];
pub type State = u16;
pub const UNKNOWN: State = State::MAX;
const VOLUME: usize = 4096;
// A view distance of four plus two columns of padding in each direction.
// Stop retaining new columns outside the view instead of growing indefinitely.
const MAX_COLUMNS: usize = 169;

enum Section {
    Single(State),
    Packed(Box<Palette>),
    Edited(Box<[State]>),
}

struct Palette {
    bits: usize,
    entries: Box<[State]>,
    words: Box<[u64]>,
}
impl Palette {
    fn get(&self, index: usize) -> State {
        let per = 64 / self.bits;
        let raw = (self.words[index / per] >> ((index % per) * self.bits)) & ((1 << self.bits) - 1);
        self.resolve(raw)
    }
    fn resolve(&self, raw: u64) -> State {
        if self.entries.is_empty() {
            raw as State
        } else {
            self.entries.get(raw as usize).copied().unwrap_or(UNKNOWN)
        }
    }
}

impl Section {
    fn decode(r: &mut Input<'_>, max: usize, protocol: i32) -> Result<Self> {
        let bits = r.byte()? as usize;
        if bits == 0 {
            let id = r.count(max)? as State;
            check_length(r, protocol, 0)?;
            return Ok(Self::Single(id));
        }
        if !(4..=16).contains(&bits) {
            return Err(invalid("block bit width"));
        }
        let mut entries = Vec::new();
        if bits <= 8 {
            let n = r.count(1 << bits)?;
            if n == 0 {
                return Err(invalid("empty palette"));
            }
            entries.reserve(n);
            for _ in 0..n {
                entries.push(r.count(max)? as State)
            }
        }
        let count = VOLUME.div_ceil(64 / bits);
        check_length(r, protocol, count)?;
        let mut words = Vec::with_capacity(count);
        for _ in 0..count {
            words.push(u64::from_be_bytes(r.bytes()?))
        }
        Ok(Self::Packed(Box::new(Palette {
            bits,
            entries: entries.into_boxed_slice(),
            words: words.into_boxed_slice(),
        })))
    }

    fn get(&self, i: usize) -> State {
        match self {
            Self::Single(id) => *id,
            Self::Packed(p) => p.get(i),
            Self::Edited(v) => v[i],
        }
    }

    // Walk the padded words once per row. Values never straddle a word.
    fn copy(&self, start: usize, mut dest: &mut [State], max: usize) {
        let p = match self {
            Self::Single(id) => return dest.fill(*id),
            Self::Edited(ids) => return dest.copy_from_slice(&ids[start..start + dest.len()]),
            Self::Packed(p) => p,
        };
        let per = 64 / p.bits;
        let mask = (1u64 << p.bits) - 1;
        let mut skip = start % per;
        for &word in &p.words[start / per..] {
            let count = (per - skip).min(dest.len());
            let mut word = word >> (skip * p.bits);
            for cell in &mut dest[..count] {
                let id = p.resolve(word & mask);
                *cell = if usize::from(id) <= max { id } else { UNKNOWN };
                word >>= p.bits;
            }
            if count == dest.len() {
                break;
            }
            dest = &mut dest[count..];
            skip = 0;
        }
    }

    fn set(&mut self, i: usize, state: State, max: usize) {
        if self.get(i) == state {
            return;
        }
        if !matches!(self, Self::Edited(_)) {
            let mut ids = vec![UNKNOWN; VOLUME];
            self.copy(0, &mut ids, max);
            *self = Self::Edited(ids.into_boxed_slice());
        }
        if let Self::Edited(ids) = self {
            ids[i] = state
        }
    }
}

fn check_length(r: &mut Input<'_>, protocol: i32, expected: usize) -> Result<()> {
    if protocol < 770 && r.count(VOLUME)? != expected {
        return Err(invalid("unexpected long array length"));
    }
    Ok(())
}
fn biome(r: &mut Input<'_>, protocol: i32) -> Result<()> {
    let bits = r.byte()? as usize;
    if bits == 0 {
        r.var()?;
        return check_length(r, protocol, 0);
    }
    if bits > 16 {
        return Err(invalid("biome bit width"));
    }
    // 26.4 sends full-resolution biome cells. The older 4³ noise palette
    // still exists on disk. A single-biome flat world hides this difference.
    let (cells, local) = if protocol >= 778 {
        (VOLUME, 8)
    } else {
        (64, 3)
    };
    if bits <= local {
        for _ in 0..r.count(1 << bits)? {
            r.var()?;
        }
    }
    let count = cells.div_ceil(64 / bits);
    check_length(r, protocol, count)?;
    r.take(8 * count)?;
    Ok(())
}

pub struct World {
    min_y: i32,
    sections: usize,
    max_state: usize,
    columns: HashMap<[i32; 2], Box<[Section]>>,
    version: u64,
}

fn index(x: i32, y: i32, z: i32) -> usize {
    (((y & 15) << 8) | ((z & 15) << 4) | (x & 15)) as usize
}

// Return offsets into a requested axis, split at actual chunk boundaries.
fn spans(origin: i32, len: usize) -> impl Iterator<Item = (i32, std::ops::Range<usize>)> {
    let mut end = 0;
    std::iter::from_fn(move || {
        if end == len {
            return None;
        }
        let start = end;
        let at = origin + start as i32;
        end = (start + 16 - (at & 15) as usize).min(len);
        Some((at >> 4, start..end))
    })
}

impl World {
    pub fn new(max_state: usize) -> Self {
        Self {
            min_y: 0,
            sections: 0,
            max_state,
            columns: HashMap::new(),
            version: 0,
        }
    }

    pub fn reset(&mut self, min_y: i32, height: i32) -> Result<()> {
        if !(16..=1024).contains(&height)
            || !(-2048..=2032).contains(&min_y)
            || height % 16 != 0
            || min_y % 16 != 0
        {
            return Err(invalid("dimension height"));
        }
        self.columns.clear();
        self.version += 1;
        self.min_y = min_y;
        self.sections = (height / 16) as usize;
        Ok(())
    }

    pub fn count(&self) -> usize {
        self.columns.len()
    }

    pub fn covers(&self, [x, y, z]: Pos, [w, h, d]: [usize; 3]) -> bool {
        // A decoded column always contains all its vertical sections.
        y >= self.min_y
            && y + h as i32 <= self.min_y + self.sections as i32 * 16
            && (z >> 4..=(z + d as i32 - 1) >> 4).all(|cz| {
                (x >> 4..=(x + w as i32 - 1) >> 4).all(|cx| self.columns.contains_key(&[cx, cz]))
            })
    }
    pub fn unload(&mut self, x: i32, z: i32) {
        if self.columns.remove(&[x, z]).is_some() {
            self.version += 1;
        }
    }

    pub fn load(&mut self, r: &mut Input<'_>, protocol: i32, center: [i32; 2]) -> Result<()> {
        let x = r.int()?;
        let z = r.int()?;
        if protocol < 770 {
            crate::nbt::read(r)?;
        } else {
            for _ in 0..r.count(32)? {
                r.var()?;
                let n = r.count(1024)?;
                r.take(n * 8)?;
            }
        }
        let len = r.count(1024 * 1024)?;
        self.insert(x, z, Input(r.take(len)?), protocol, center)
    }

    fn insert(
        &mut self,
        x: i32,
        z: i32,
        mut data: Input<'_>,
        protocol: i32,
        center: [i32; 2],
    ) -> Result<()> {
        if self.sections == 0 {
            return Err(invalid("chunk before dimension"));
        }
        let mut sections = Vec::with_capacity(self.sections);
        // Through 1.21.11 Vanilla's recount adds a non-air state and a
        // nonempty fluid independently. Since 26.1 they have separate shorts.
        // Neither counter determines the palette size or the loaded coverage.
        let separate = protocol >= 775;
        let max_count = if separate { VOLUME } else { VOLUME * 2 };
        for _ in 0..self.sections {
            if r_count(&mut data)? > max_count || (separate && r_count(&mut data)? > VOLUME) {
                return Err(invalid("section count"));
            }
            sections.push(Section::decode(&mut data, self.max_state, protocol)?);
            biome(&mut data, protocol)?;
        }
        // Vanilla 1.21.5 dropped the two long-array length prefixes per
        // section but still reserved those bytes in the chunk's byte count.
        // Each non-singleton block array had a two-byte VarInt length.
        let padded = protocol == 770
            && data.0.len()
                == 2 * self.sections
                    + sections
                        .iter()
                        .filter(|s| matches!(s, Section::Packed(_)))
                        .count()
            && data.0.iter().all(|&b| b == 0);
        if !data.0.is_empty() && !padded {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!(
                    "{} extra bytes after {} sections (zero padding: {})",
                    data.0.len(),
                    self.sections,
                    data.0.iter().all(|v| *v == 0)
                ),
            ));
        }
        let key = [x, z];
        if self.columns.len() >= MAX_COLUMNS && !self.columns.contains_key(&key) {
            let distance = |[x, z]: [i32; 2]| x.abs_diff(center[0]).max(z.abs_diff(center[1]));
            if let Some(old) = self.columns.keys().copied().max_by_key(|&k| distance(k)) {
                if distance(key) > distance(old) {
                    return Ok(());
                }
                self.columns.remove(&old);
            }
        }
        self.columns.insert(key, sections.into_boxed_slice());
        self.version += 1;
        Ok(())
    }

    pub fn get(&self, at @ [x, _, z]: Pos) -> Option<State> {
        self.read(at, self.columns.get(&[x >> 4, z >> 4])?)
    }

    fn read(&self, [x, y, z]: Pos, column: &[Section]) -> Option<State> {
        let row = y.checked_sub(self.min_y)?;
        let id = column.get((row >> 4) as usize)?.get(index(x, row, z));
        (usize::from(id) <= self.max_state).then_some(id)
    }

    /// Reuse a column lookup across nearby block reads. The borrow ends
    /// before the next packet can edit, unload or replace any section.
    pub fn nearby(&self) -> impl Blocks + '_ {
        Nearby {
            world: self,
            columns: [const { Cell::new(None) }; 4],
        }
    }

    pub fn update(&mut self, [x, y, z]: Pos, state: State) -> Option<State> {
        let row = y.checked_sub(self.min_y)?;
        let s = self
            .columns
            .get_mut(&[x >> 4, z >> 4])?
            .get_mut((row >> 4) as usize)?;
        let i = index(x, row, z);
        let old = s.get(i);
        if old != state {
            self.version += 1;
        }
        s.set(
            i,
            if usize::from(state) <= self.max_state {
                state
            } else {
                UNKNOWN
            },
            self.max_state,
        );
        (usize::from(old) <= self.max_state).then_some(old)
    }

    pub fn version(&self) -> u64 {
        self.version
    }

    // Each run is a contiguous piece of one chunk row, at most 16 cells.
    // Unknown sections leave holes in a capture and fail an equality check.
    fn rows(
        &self,
        origin: Pos,
        size: [usize; 3],
        complete: bool,
        mut visit: impl FnMut(&Section, usize, std::ops::Range<usize>) -> bool,
    ) -> bool {
        let [w, h, d] = size;
        let [ox, oy, oz] = origin;
        for (cz, zs) in spans(oz, d) {
            for (cx, xs) in spans(ox, w) {
                let Some(col) = self.columns.get(&[cx, cz]) else {
                    if complete {
                        return false;
                    }
                    continue;
                };
                let ax = ox + xs.start as i32;
                for y in 0..h {
                    let row = oy + y as i32 - self.min_y;
                    let Some(section) = col.get((row >> 4) as usize) else {
                        if complete {
                            return false;
                        }
                        continue;
                    };
                    for z in zs.clone() {
                        let start = (y * d + z) * w + xs.start;
                        if !visit(
                            section,
                            index(ax, row, oz + z as i32),
                            start..start + xs.len(),
                        ) {
                            return false;
                        }
                    }
                }
            }
        }
        true
    }

    /// Early out on the first mismatch. No temporary full-size copy on
    /// every wait tick, including comparisons against multi-million-cell scenes.
    pub fn agrees(&self, grid: &Grid) -> bool {
        self.rows(grid.origin, grid.size, true, |section, start, range| {
            let mut cells = [0; 16];
            let line = &mut cells[..range.len()];
            section.copy(start, line, self.max_state);
            line == &grid.ids[range] && !line.contains(&UNKNOWN)
        })
    }

    pub fn capture(&self, origin: Pos, size: [usize; 3]) -> Grid {
        let mut ids = vec![UNKNOWN; size.iter().product()];
        self.rows(origin, size, false, |section, start, range| {
            section.copy(start, &mut ids[range], self.max_state);
            true
        });
        Grid { origin, size, ids }
    }
}

fn r_count(data: &mut Input<'_>) -> Result<usize> {
    Ok(data.short()? as usize)
}

#[derive(Debug, Clone)]
pub struct Grid {
    pub origin: Pos,
    pub size: [usize; 3],
    pub ids: Vec<State>,
}

/// Collision checks use the same lookup on a live world and on a frozen plan.
/// Unknown cells and positions outside a capture never count as air.
pub trait Blocks {
    fn get(&self, at: Pos) -> Option<State>;
}

impl Blocks for World {
    fn get(&self, at: Pos) -> Option<State> {
        World::get(self, at)
    }
}

type Column<'a> = ([i32; 2], &'a [Section]);

struct Nearby<'a> {
    world: &'a World,
    columns: [Cell<Option<Column<'a>>>; 4],
}

impl Blocks for Nearby<'_> {
    fn get(&self, at @ [x, _, z]: Pos) -> Option<State> {
        // Even at a chunk corner a player can straddle four columns.
        // Parity selects a slot, never the identity of its contents.
        let key = [x >> 4, z >> 4];
        let slot = &self.columns[((key[0] & 1) | ((key[1] & 1) << 1)) as usize];
        let column = match slot.get() {
            Some((stored, sections)) if stored == key => sections,
            _ => {
                let sections = self.world.columns.get(&key)?.as_ref();
                slot.set(Some((key, sections)));
                sections
            }
        };
        self.world.read(at, column)
    }
}

impl Blocks for Grid {
    fn get(&self, at: Pos) -> Option<State> {
        self.index(at)
            .map(|i| self.ids[i])
            .filter(|&id| id != UNKNOWN)
    }
}

impl Grid {
    pub fn index(&self, at: Pos) -> Option<usize> {
        let mut xyz = [0; 3];
        for k in 0..3 {
            xyz[k] = at[k].checked_sub(self.origin[k])? as usize;
            if xyz[k] >= self.size[k] {
                return None;
            }
        }
        let [x, y, z] = xyz;
        Some((y * self.size[2] + z) * self.size[0] + x)
    }
    pub fn local(&self, i: usize) -> Pos {
        let [w, _, d] = self.size;
        [(i % w) as i32, (i / (w * d)) as i32, (i / w % d) as i32]
    }
    pub fn pos(&self, i: usize) -> Pos {
        let local = self.local(i);
        std::array::from_fn(|k| self.origin[k] + local[k])
    }
    /// Copy an already bounded cuboid in x-z-y order.
    pub fn crop(&self, origin: Pos, size: [usize; 3]) -> Grid {
        let [w, h, d] = size;
        let [x, y, z] = origin;
        let mut ids = Vec::with_capacity(w * h * d);
        for dy in 0..h {
            for dz in 0..d {
                let i = self.index([x, y + dy as i32, z + dz as i32]).unwrap();
                ids.extend_from_slice(&self.ids[i..i + w]);
            }
        }
        Grid { origin, size, ids }
    }

    pub fn at(&self, x: usize, y: usize, z: usize) -> State {
        self.ids[(y * self.size[2] + z) * self.size[0] + x]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::var;
    fn section(id: i32) -> Vec<u8> {
        let mut v = vec![0; 5];
        var(&mut v, id);
        v.extend([0, 1]);
        v
    }

    #[test]
    fn nearby_reads_check_column_identity_and_expire_with_the_world_borrow() {
        let mut world = World::new(34000);
        world.reset(-64, 32).unwrap();
        for (i, [x, z]) in [[-1, -1], [0, -1], [-1, 0], [0, 0], [2, 0], [2, 2]]
            .into_iter()
            .enumerate()
        {
            let mut data = section(i as i32 + 1);
            data.extend(section(i as i32 + 10));
            world.insert(x, z, Input(&data), 779, [0, 0]).unwrap();
        }
        let check = |world: &World| {
            let area = world.nearby();
            for y in [i32::MIN, -65, -64, -49, -48, -33, -32, i32::MAX] {
                for [x, z] in [
                    [0, 0],
                    [0, -1],
                    [-1, -1],
                    [-1, 0],
                    [32, 32],
                    [64, 64],
                    [32, 0],
                    [0, 0],
                ] {
                    assert_eq!(area.get([x, y, z]), world.get([x, y, z]));
                }
            }
        };
        check(&world);
        world.update([0, -64, 0], 24);
        world.update([0, -48, 0], UNKNOWN);
        world.unload(2, 2);
        check(&world);
        assert_eq!(world.nearby().get([0, -64, 0]), Some(24));
        assert_eq!(world.nearby().get([0, -48, 0]), None);
        assert_eq!(world.nearby().get([32, -64, 32]), None);
        world.reset(-64, 32).unwrap();
        assert_eq!(world.nearby().get([0, -64, 0]), None);
    }

    #[test]
    fn fluid_recounts_have_versioned_bounds() {
        let mut world = World::new(34000);
        world.reset(0, 16).unwrap();
        for protocol in [766, 769, 770, 773, 774, 775, 779] {
            let mut read = |blocks: i16, fluids: i16| {
                let mut bytes = blocks.to_be_bytes().to_vec();
                if protocol >= 775 {
                    bytes.extend(fluids.to_be_bytes());
                }
                for id in [3, 1] {
                    bytes.extend([0, id]);
                    if protocol < 770 {
                        bytes.push(0);
                    }
                }
                world.insert(0, 0, Input(&bytes), protocol, [0, 0])
            };
            let limit = if protocol < 775 { 8192 } else { 4096 };
            read(limit, 4096).unwrap();
            assert!(read(-1, 0).is_err());
            assert!(read(limit + 1, 0).is_err());
            if protocol >= 775 {
                assert!(read(1, 4097).is_err());
                assert!(read(1, -1).is_err());
            }
            assert_eq!(world.get([0, 0, 0]), Some(3));
        }
    }

    #[test]
    fn only_known_1_21_5_padding() {
        let mut world = World::new(34000);
        world.reset(0, 16).unwrap();
        let mut bytes = vec![0, 0, 0, 0, 0, 0, 0, 0];
        world.insert(0, 0, Input(&bytes), 770, [0, 0]).unwrap();
        assert!(world.insert(0, 0, Input(&bytes), 771, [0, 0]).is_err());
        assert!(world.insert(0, 0, Input(&bytes[..7]), 770, [0, 0]).is_err());
        bytes[7] = 3;
        assert!(world.insert(0, 0, Input(&bytes), 770, [0, 0]).is_err());
    }

    #[test]
    fn coverage_edits_and_invalidation() {
        let mut w = World::new(34000);
        w.reset(-64, 16).unwrap();
        w.insert(-1, 0, Input(&section(3)), 779, [0, 0]).unwrap();
        assert_eq!(w.get([-1, -49, 0]), Some(3));
        assert_eq!(w.get([-1, -48, 0]), None);
        assert!(w.covers([-16, -64, 0], [16, 16, 16]));
        assert!(!w.covers([-16, -64, 0], [17, 16, 16]));
        assert!(!w.covers([-16, -64, 0], [16, 17, 16]));
        let full = w.capture([-12, -63, 1], [9, 9, 10]);
        let version = w.version();
        assert!(w.agrees(&full));
        assert_eq!(w.update([-8, -62, 3], 3), Some(3));
        assert_eq!(version, w.version());
        assert_eq!(w.update([-8, -62, 3], 7), Some(3));
        assert_ne!(version, w.version());
        assert!(!w.agrees(&full));
        assert_eq!(w.update([-8, -62, 3], 3), Some(7));
        assert!(w.agrees(&full));
        assert_eq!(w.update([-1, -64, 0], 4), Some(3));
        let g = w.capture([-2, -65, 0], [4, 2, 1]);
        assert_eq!(
            g.ids,
            [UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, 3, 4, UNKNOWN, UNKNOWN]
        );
        assert_eq!(g.pos(5), [-1, -64, 0]);
        assert!(!w.agrees(&g));
        w.unload(-1, 0);
        assert!(!w.agrees(&full));
        assert_eq!(w.update([-1, -64, 0], 5), None);
        assert_eq!(w.get([-1, -64, 0]), None);
        assert_eq!(g.at(1, 1, 0), 4);
        for x in 0..300 {
            w.insert(x, 0, Input(&section(0)), 779, [x, 0]).unwrap()
        }
        assert_eq!(w.count(), MAX_COLUMNS);
        w.reset(0, 256).unwrap();
        assert_eq!(w.count(), 0);
    }
    #[test]
    fn multi_biome_boundaries() {
        for (protocol, n) in [(777, 8), (778, 512)] {
            let mut data = vec![1, 2, 1, 3];
            data.extend(vec![0; n]);
            data.push(88);
            let mut r = Input(&data);
            biome(&mut r, protocol).unwrap();
            assert_eq!(r.0, &[88]);
        }
    }

    #[test]
    fn odd_volume_matches_scalar_reads_across_column_section_and_dimension_edges() {
        let mut world = World::new(34000);
        world.reset(-64, 32).unwrap();
        for x in -1..=1 {
            for z in -1..=1 {
                if x == 0 && z == 0 {
                    continue;
                }
                let base = ((x + 1) * 3 + z + 1) * 3000;
                let cells = (0..VOLUME).map(|i| (base + i as i32) as State).collect();
                world.columns.insert(
                    [x, z],
                    Box::new([Section::Edited(cells), Section::Single(base as State)]),
                );
            }
        }
        let region = world.capture([-15, -65, -9], [42, 34, 41]);
        for (i, &id) in region.ids.iter().enumerate() {
            assert_eq!(id, world.get(region.pos(i)).unwrap_or(UNKNOWN))
        }
    }

    #[test]
    fn spans_preserve_unknown_palette_and_direct_states_on_edit() {
        for bits in 4..=16 {
            let per = 64 / bits;
            let entries = if bits <= 8 { vec![0, 4, 7] } else { vec![] };
            let mut words = vec![0u64; VOLUME.div_ceil(per)];
            for i in 0..VOLUME {
                words[i / per] |= ((i % 11) as u64) << ((i % per) * bits)
            }
            let mut section = Section::Packed(Box::new(Palette {
                bits,
                entries: entries.into(),
                words: words.into(),
            }));
            let reference: Vec<_> = (0..VOLUME)
                .map(|i| match section.get(i) {
                    x if x <= 8 => x,
                    _ => UNKNOWN,
                })
                .collect();
            for start in 0..VOLUME - 15 {
                let mut row = [0; 16];
                section.copy(start, &mut row, 8);
                assert_eq!(row, reference[start..start + 16]);
            }
            section.set(0, 8, 8);
            let mut after = vec![0; VOLUME];
            section.copy(0, &mut after, 8);
            assert_eq!(after[0], 8);
            assert_eq!(after[1..], reference[1..]);
        }
    }

    #[test]
    fn padded_longs_and_truncation() {
        for bits in [4usize, 5, 6, 7, 8, 15, 16] {
            let mut buf = vec![bits as u8];
            if bits <= 8 {
                buf.extend([2, 0, 1])
            }
            let per = 64 / bits;
            let mut words = vec![0u64; VOLUME.div_ceil(per)];
            for i in 0..VOLUME {
                words[i / per] |= ((i % 2) as u64) << ((i % per) * bits)
            }
            for word in words {
                buf.extend(word.to_be_bytes())
            }
            let s = Section::decode(&mut Input(&buf), 40000, 772).unwrap();
            for i in 0..VOLUME {
                assert_eq!(s.get(i), (i % 2) as State)
            }
            assert!(Section::decode(&mut Input(&buf[..buf.len() - 1]), 40000, 772).is_err());
        }
    }
}

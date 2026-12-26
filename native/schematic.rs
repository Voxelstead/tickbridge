//! Sponge v3 blocks and optional detached design metadata. File names and paths are fixed by the operator.
//! Keep binary payloads out of MCP, and never overwrite an existing export.
use crate::{
    config::identifier,
    model, nbt,
    region::Region,
    registry::Registry,
    server::{Outcome, parse},
    state::Player,
    wire::{Input, invalid, var},
    world::{Grid, Pos, UNKNOWN},
};
use flate2::{Compression, bufread::GzDecoder, write::GzEncoder};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    fs::File,
    io::{self, Read, Write},
    path::PathBuf,
};

mod component;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Scene,
    Blocks,
    Component,
}
const MAX_FILE: u64 = 4 << 20;
const MAX_NBT: u64 = 8 << 20;

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Files {
    read: BTreeMap<String, PathBuf>,
    pub write: BTreeMap<String, PathBuf>,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Request {
    Load {
        name: String,
        r#ref: Option<String>,
        #[serde(default)]
        live: bool,
        origin: Option<Pos>,
        #[serde(rename = "waitMs")]
        wait_ms: Option<u64>,
        #[serde(default)]
        summary: bool,
        #[serde(default)]
        keep: bool,
        #[serde(default, rename = "includeAir")]
        include_air: bool,
        #[serde(default)]
        component: bool,
    },
    Save {
        name: String,
        r#ref: String,
        offset: Option<Pos>,
        #[serde(default)]
        component: bool,
    },
}

impl Files {
    pub fn can_load(&self) -> bool {
        !self.read.is_empty()
    }
    pub fn enabled(&self) -> bool {
        self.can_load() || !self.write.is_empty()
    }
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.read.len() + self.write.len() > 32
            || self.read.iter().chain(&self.write).any(|(name, path)| {
                !identifier(name, 40)
                    || !path.is_absolute()
                    || path.extension().is_none_or(|e| e != "schem")
            })
        {
            return Err("configure up to 32 short names with absolute .schem paths");
        }
        Ok(())
    }
    pub fn ops(&self) -> Vec<&'static str> {
        let mut v = vec![];
        if !self.read.is_empty() {
            v.push("load")
        }
        if !self.write.is_empty() {
            v.push("save")
        }
        v
    }
    pub fn names(&self) -> Value {
        json!({"read":self.read.keys().collect::<Vec<_>>(),"write":self.write.keys().collect::<Vec<_>>()})
    }
    pub fn input(&self, key: &str) -> Outcome<PathBuf> {
        self.read
            .get(key)
            .cloned()
            .ok_or_else(|| "NOT_ALLOWED".into())
    }
    pub fn read_scene(path: &std::path::Path, db: &Registry) -> Outcome<Grid> {
        Self::read_file(path, db, Mode::Scene).map(|p| p.0)
    }
    fn read_file(
        path: &std::path::Path,
        db: &Registry,
        mode: Mode,
    ) -> Outcome<(Grid, Option<model::Plan>)> {
        if !path.is_file() {
            return Err("SCHEMATIC_UNAVAILABLE".into());
        }
        let mut data = Vec::new();
        File::open(path)
            .and_then(|f| f.take(MAX_FILE + 1).read_to_end(&mut data))
            .map_err(|_| "SCHEMATIC_UNAVAILABLE")?;
        let (grid, bytes) = decode(&data, db, mode).map_err(|e| {
            if e.kind() == io::ErrorKind::Unsupported {
                "DATA_VERSION_MISMATCH"
            } else {
                "INVALID_SCHEMATIC"
            }
        })?;
        let plan = (mode == Mode::Component)
            .then(|| component::unpack(&grid, db, bytes))
            .transpose()?;
        Ok((grid, plan))
    }
    pub async fn exchange(&self, p: &Player, args: Value) -> Outcome {
        let permit = crate::jobs::media()?;
        let db = p.db.clone();
        let capture = |id| {
            Region {
                r#ref: Some(id),
                ..Region::default()
            }
            .capture(p)
        };
        match parse(args)? {
            Request::Load {
                name,
                r#ref,
                live,
                origin,
                wait_ms,
                summary,
                include_air,
                keep,
                component,
            } => {
                if component && (live || r#ref.is_some() || include_air) {
                    return Err("DETACHED_COMPONENT_REQUIRED".into());
                }
                if keep && (live || r#ref.is_some()) {
                    return Err("DETACHED_TEMPLATE_REQUIRED".into());
                }
                if live && (r#ref.is_some() || origin.is_none())
                    || !live && (origin.is_some() || wait_ms.is_some())
                {
                    return Err("INVALID_ARGUMENTS".into());
                }
                let path = self.input(&name)?;
                let base = r#ref.map(capture).transpose()?;
                if base.as_ref().is_some_and(|c| c.plan.is_some()) {
                    return Err("SURVEY_REQUIRED".into());
                }
                let g = base
                    .as_ref()
                    .map_or_else(|| p.state().generation, |v| v.generation);
                let (mut grid, design) = crate::jobs::compute("SCHEMATIC_FAILED", move || {
                    let _slot = permit;
                    Self::read_file(
                        &path,
                        &db,
                        if component {
                            Mode::Component
                        } else {
                            Mode::Blocks
                        },
                    )
                })
                .await??;
                let offset = grid.origin;
                if let Some(plan) = design {
                    let mut out = model::store(p, g, grid, plan, summary, keep)?;
                    out["offset"] = json!(offset);
                    out["component"] = true.into();
                    return Ok(out);
                }
                let baseline = if live {
                    let mut region = Region {
                        origin,
                        size: Some(grid.size),
                        r#ref: None,
                    };
                    if let Some(ms) = wait_ms {
                        let (_, expired) = region.wait(p, ms).await?;
                        if expired {
                            return Err("UNLOADED".into());
                        }
                    }
                    let s = p.state();
                    s.check(g)?;
                    Some(region.live(&s)?)
                } else {
                    base.map(|c| c.grid)
                };
                if let Some(b) = &baseline {
                    if b.size != grid.size {
                        return Err("SIZE_MISMATCH".into());
                    }
                    grid.origin = b.origin;
                }
                let mut targets = Vec::new();
                for (i, id) in grid.ids.iter_mut().enumerate() {
                    if !include_air && p.db.block(*id).is_some_and(|b| b.air()) {
                        if let Some(b) = &baseline {
                            *id = b.ids[i]
                        }
                    } else {
                        targets.push(i as u16)
                    }
                }
                let mut out = model::store(
                    p,
                    g,
                    grid,
                    model::Plan {
                        baseline,
                        targets,
                        marks: Default::default(),
                    },
                    summary,
                    keep,
                )?;
                out["offset"] = json!(offset);
                Ok(out)
            }
            Request::Save {
                name,
                r#ref,
                offset,
                component,
            } => {
                let path = self.write.get(&name).ok_or("NOT_ALLOWED")?.clone();
                let c = crate::scene::read(
                    Region {
                        r#ref: Some(r#ref),
                        ..Default::default()
                    },
                    p,
                )?;
                if c.scene.as_ref().is_some_and(|s| s.assumed != 0) {
                    return Err("ASSUMED_LAYER".into());
                }
                let source = c.source();
                let cells = c.grid.ids.len();
                let offset = offset.unwrap_or_default();
                if offset.iter().any(|v| v.unsigned_abs() > 2048) {
                    return Err("INVALID_OFFSET".into());
                }
                if c.scene.as_ref().is_some_and(|s| s.unknown != 0) {
                    return Err("INCOMPLETE_SOURCE".into());
                }
                let plan = if component {
                    Some(
                        c.plan
                            .filter(|v| v.baseline.is_none())
                            .ok_or("DETACHED_COMPONENT_REQUIRED")?,
                    )
                } else {
                    None
                };
                let version = db.data_version;
                let (permit, bytes) = crate::jobs::compute("SCHEMATIC_FAILED", move || {
                    encode(&c.grid, offset, &db, plan.as_deref()).map(|bytes| (permit, bytes))
                })
                .await??;
                if p.state().generation != c.generation {
                    return Err("STALE_MARKER".into());
                }
                // Cancellation during compression cannot leave a partial output.
                let n = bytes.len();
                crate::jobs::compute("OUTPUT_INCOMPLETE", move || -> Outcome<()> {
                    let _slot = permit;
                    let mut f = File::create_new(path).map_err(|e| {
                        if e.kind() == io::ErrorKind::AlreadyExists {
                            "OUTPUT_EXISTS"
                        } else {
                            "OUTPUT_UNAVAILABLE"
                        }
                    })?;
                    f.write_all(&bytes)
                        .and_then(|_| f.sync_all())
                        .map_err(|_| "OUTPUT_INCOMPLETE")?;
                    Ok(())
                })
                .await??;
                let mut out = json!({"name":name,"format":"sponge3","bytes":n,"dataVersion":version,"geometryOnly":!component,"source":source,"cells":cells});
                if component {
                    out["component"] = true.into()
                }
                Ok(out)
            }
        }
    }
}

fn encode(
    grid: &Grid,
    offset: Pos,
    db: &Registry,
    component: Option<&model::Plan>,
) -> Outcome<Vec<u8>> {
    fn tag(dest: &mut Vec<u8>, kind: u8, key: &str) {
        dest.push(kind);
        dest.extend((key.len() as u16).to_be_bytes());
        dest.extend(key.as_bytes())
    }
    let mut dst = Vec::new();
    tag(&mut dst, 10, "");
    tag(&mut dst, 10, "Schematic");
    for (name, v) in [("Version", 3), ("DataVersion", db.data_version)] {
        tag(&mut dst, 3, name);
        dst.extend(v.to_be_bytes());
    }
    for (name, n) in ["Width", "Height", "Length"].into_iter().zip(grid.size) {
        tag(&mut dst, 2, name);
        dst.extend((n as u16).to_be_bytes());
    }
    tag(&mut dst, 11, "Offset");
    dst.extend(3i32.to_be_bytes());
    for x in offset {
        dst.extend(x.to_be_bytes())
    }
    if let Some(plan) = component {
        let data = component::pack(grid, offset, db, plan)?;
        tag(&mut dst, 10, "Metadata");
        tag(&mut dst, 7, component::KEY);
        dst.extend((data.len() as i32).to_be_bytes());
        dst.extend(data);
        dst.push(0);
    }
    tag(&mut dst, 10, "Blocks");
    tag(&mut dst, 10, "Palette");
    // The state domain fits in u16. Assign the palette by first XZY
    // occurrence and count encoded bytes, without hashing each grid cell
    // or retaining both a raw NBT volume and its indices.
    let mut keys = vec![UNKNOWN; db.states];
    let mut index = 0u16;
    let mut len = 0usize;
    for &id in &grid.ids {
        let key = keys.get_mut(usize::from(id)).ok_or("INCOMPLETE_SOURCE")?;
        if *key == UNKNOWN {
            let text = db.label(id).ok_or("INCOMPLETE_SOURCE")?;
            let name = format!("minecraft:{text}");
            if name.len() > 256 {
                return Err("SCHEMATIC_LIMIT".into());
            }
            tag(&mut dst, 3, &name);
            dst.extend(i32::from(index).to_be_bytes());
            *key = index;
            index += 1;
        }
        len += 1 + usize::from(*key >= 128) + usize::from(*key >= 16384);
    }
    dst.push(0);
    tag(&mut dst, 7, "Data");
    dst.extend((len as i32).to_be_bytes());
    let large = grid.ids.len() > 65536 || grid.size.iter().any(|&v| v > 128);
    let limit = if large { 2 * MAX_NBT } else { MAX_NBT };
    if (dst.len() + len + 3) as u64 > limit {
        return Err("SCHEMATIC_LIMIT".into());
    }
    let mut gzip = GzEncoder::new(Vec::new(), Compression::fast());
    gzip.write_all(&dst)?;
    dst.clear();
    for row in grid.ids.chunks(16384) {
        for &id in row {
            let key = keys[usize::from(id)];
            if key < 128 {
                dst.push(key as u8);
            } else {
                var(&mut dst, i32::from(key));
            }
        }
        gzip.write_all(&dst)?;
        dst.clear();
    }
    gzip.write_all(&[0; 3])?;
    let bytes = gzip.finish()?;
    if bytes.len() as u64 > MAX_FILE {
        return Err("SCHEMATIC_LIMIT".into());
    }
    Ok(bytes)
}

fn tag<'a>(r: &mut Input<'a>) -> io::Result<(u8, &'a str)> {
    let kind = r.byte()?;
    if kind == 0 {
        return Ok((0, ""));
    }
    let n = usize::from(r.short()?);
    if n == 0 && kind != 10 || n > 256 {
        return Err(invalid("schematic key"));
    }
    Ok((
        kind,
        std::str::from_utf8(r.take(n)?).map_err(|_| invalid("schematic key"))?,
    ))
}

fn empty_list(r: &mut Input<'_>) -> io::Result<()> {
    if !matches!(r.byte()?, 0 | 10) || r.int()? != 0 {
        return Err(invalid("additional entities"));
    }
    Ok(())
}

fn decode(data: &[u8], db: &Registry, mode: Mode) -> io::Result<(Grid, Option<Vec<u8>>)> {
    let mut component = None;
    let (volume, span, nbt_limit) = if mode == Mode::Scene {
        (crate::scene::VOLUME, crate::scene::SPAN, MAX_NBT * 2)
    } else {
        (65536, 128, MAX_NBT)
    };
    if data.len() > MAX_FILE as usize {
        return Err(invalid("compressed size"));
    }
    let mut gzip = GzDecoder::new(data);
    let mut raw = Vec::new();
    gzip.by_ref().take(nbt_limit + 1).read_to_end(&mut raw)?;
    if raw.len() > nbt_limit as usize || !gzip.into_inner().is_empty() {
        return Err(invalid("compressed stream"));
    }
    let mut r = Input(&raw);
    if tag(&mut r)? != (10, "") || tag(&mut r)? != (10, "Schematic") {
        return Err(invalid("schematic root"));
    }
    let mut fields = HashSet::new();
    let mut size = [0; 3];
    let mut origin = [0; 3];
    let mut stream = None;
    // Sponge indices are u16 here. One bounded table avoids a hash
    // lookup for every block. Unassigned slots must stay invalid.
    let mut palette = Vec::new();
    let mut names = HashSet::new();
    loop {
        let t = tag(&mut r)?;
        if t.0 == 0 {
            break;
        }
        if !fields.insert(t.1) {
            return Err(invalid("duplicate tag"));
        }
        match t {
            (3, "Version") if r.int()? == 3 => (),
            (3, "DataVersion") => {
                if r.int()? != db.data_version {
                    return Err(io::Error::from(io::ErrorKind::Unsupported));
                }
            }
            (2, "Width") => size[0] = usize::from(r.short()?),
            (2, "Height") => size[1] = usize::from(r.short()?),
            (2, "Length") => size[2] = usize::from(r.short()?),
            (11, "Offset") if r.int()? == 3 => {
                for x in &mut origin {
                    *x = r.int()?;
                    if x.unsigned_abs() > 2048 {
                        return Err(invalid("offset"));
                    }
                }
            }
            (10, "Metadata") if mode == Mode::Component => {
                component = nbt::byte_field(&mut r, component::KEY, component::LIMIT)?
            }
            (10, "Metadata") => nbt::skip_compound(&mut r)?,
            (9, "Entities") => empty_list(&mut r)?,
            (10, "Blocks") => loop {
                let b = tag(&mut r)?;
                if b.0 == 0 {
                    break;
                }
                if !fields.insert(b.1) {
                    return Err(invalid("duplicate block tag"));
                }
                match b {
                    (7, "Data") => {
                        let n = r.int()? as usize;
                        if n > 3 * volume {
                            return Err(invalid("schematic block array"));
                        }
                        stream = Some(Input(r.take(n)?))
                    }
                    (9, "BlockEntities") => empty_list(&mut r)?,
                    (10, "Palette") => loop {
                        let (kind, key) = tag(&mut r)?;
                        if kind == 0 {
                            break;
                        }
                        if kind != 3 || !names.insert(key) || names.len() > db.states {
                            return Err(invalid("palette entry"));
                        }
                        let index = r.int()? as usize;
                        let id = model::state(db, key).ok_or_else(|| invalid("unknown state"))?;
                        if index >= 65536 {
                            return Err(invalid("palette index"));
                        }
                        if index >= palette.len() {
                            palette.resize(index + 1, UNKNOWN);
                        }
                        if palette[index] != UNKNOWN {
                            return Err(invalid("duplicate palette index"));
                        }
                        palette[index] = id;
                    },
                    _ => return Err(invalid("unsupported block data")),
                }
            },
            _ => return Err(invalid("unsupported schematic tag")),
        }
    }
    if !fields.contains("Version")
        || !fields.contains("DataVersion")
        || r.byte()? != 0
        || !r.0.is_empty()
        || size.iter().any(|v| !(1..=span).contains(v))
        || size.iter().product::<usize>() > volume
    {
        return Err(invalid("schematic header"));
    }
    let data = stream.ok_or_else(|| invalid("no blocks"))?;
    let ids = indices(data.0, size.iter().product(), &palette)?;
    Ok((Grid { size, origin, ids }, component))
}

// Canonical unsigned VarInts up to 65535. Decode directly from a bounded
// block array: most indices take one byte even on a large map.
fn indices(mut data: &[u8], count: usize, palette: &[u16]) -> io::Result<Vec<u16>> {
    if !(count..=3 * count).contains(&data.len()) {
        return Err(invalid("block count"));
    }
    let mut ids = Vec::with_capacity(count);
    for _ in 0..count {
        let Some((&a, tail)) = data.split_first() else {
            return Err(invalid("short palette stream"));
        };
        let index = if a < 128 {
            data = tail;
            usize::from(a)
        } else {
            let mut r = Input(data);
            let id = r.count(65535)?;
            if data.len() - r.0.len() != 1 + usize::from(id >= 128) + usize::from(id >= 16384) {
                return Err(invalid("noncanonical palette index"));
            }
            data = r.0;
            id
        };
        match palette.get(index) {
            None | Some(&UNKNOWN) => return Err(invalid("missing palette entry")),
            Some(id) => ids.push(*id),
        }
    }
    if !data.is_empty() {
        return Err(invalid("trailing blocks"));
    }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_sparse_palette_and_canonical_stream() {
        let mut p = vec![UNKNOWN; 65536];
        p[0] = 0;
        p[128] = 3;
        p[65535] = 42;
        assert_eq!(
            indices(&[0, 128, 1, 255, 255, 3], 3, &p).unwrap(),
            [0, 3, 42]
        );
        for bad in [
            &[0x80_u8, 0][..],
            &[128, 129, 0],
            &[255, 255, 4],
            &[128],
            &[127],
            &[0, 0],
            &[0, 0, 0, 0],
        ] {
            assert!(indices(bad, 1, &p).is_err());
        }
        assert!(indices(&[0], 1, &[]).is_err());
    }

    #[test]
    fn exact_geometry_bounded_and_versioned() {
        let db = Registry::load("1.21.9").unwrap();
        let mut grid = Grid {
            origin: [0; 3],
            size: [16, 4, 8],
            ids: (0..512).collect(),
        };
        let mut data = encode(&grid, [3, -7, 8], &db, None).unwrap();
        let (result, _) = decode(&data, &db, Mode::Blocks).unwrap();
        assert_eq!(result.ids, grid.ids);
        assert_eq!(result.size, grid.size);
        assert_eq!(result.origin, [3, -7, 8]);
        assert!(decode(&data, &Registry::load("1.21.10").unwrap(), Mode::Blocks).is_err());
        assert!(decode(&data[..data.len() - 1], &db, Mode::Blocks).is_err());
        data.push(0);
        assert!(decode(&data, &db, Mode::Blocks).is_err());
        grid.ids[0] = UNKNOWN;
        assert!(encode(&grid, [0; 3], &db, None).is_err());
    }
}

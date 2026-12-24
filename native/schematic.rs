//! Sponge v3 geometry only. File names and paths are fixed by the operator.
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
    collections::{BTreeMap, HashMap, HashSet},
    fs::File,
    io::{self, Read, Write},
    path::PathBuf,
};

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
    },
    Save {
        name: String,
        r#ref: String,
        offset: Option<Pos>,
    },
}

impl Files {
    pub fn enabled(&self) -> bool {
        !self.read.is_empty() || !self.write.is_empty()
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
            Request::Load { name, r#ref } => {
                let path = self.read.get(&name).ok_or("NOT_ALLOWED")?.clone();
                let base = r#ref.map(capture).transpose()?;
                if base.as_ref().is_some_and(|c| c.plan.is_some()) {
                    return Err("SURVEY_REQUIRED".into());
                }
                let g = base
                    .as_ref()
                    .map_or_else(|| p.state().generation, |v| v.generation);
                let mut grid =
                    crate::jobs::compute("SCHEMATIC_FAILED", move || -> Outcome<Grid> {
                        let _slot = permit;
                        if !path.is_file() {
                            return Err("SCHEMATIC_UNAVAILABLE".into());
                        }
                        let mut data = Vec::new();
                        File::open(path)
                            .and_then(|f| f.take(MAX_FILE + 1).read_to_end(&mut data))
                            .map_err(|_| "SCHEMATIC_UNAVAILABLE")?;
                        decode(&data, &db).map_err(|e| {
                            if e.kind() == io::ErrorKind::Unsupported {
                                "DATA_VERSION_MISMATCH".into()
                            } else {
                                "INVALID_SCHEMATIC".into()
                            }
                        })
                    })
                    .await??;
                let offset = grid.origin;
                let baseline = base.map(|c| c.grid);
                if let Some(b) = &baseline {
                    if b.size != grid.size {
                        return Err("SIZE_MISMATCH".into());
                    }
                    grid.origin = b.origin;
                }
                let mut targets = Vec::new();
                for (i, id) in grid.ids.iter_mut().enumerate() {
                    if p.db.block(*id).is_some_and(|b| b.air()) {
                        if let Some(b) = &baseline {
                            *id = b.ids[i]
                        }
                    } else {
                        targets.push(i as u16)
                    }
                }
                let mut out = model::store(p, g, grid, baseline, targets)?;
                out["offset"] = json!(offset);
                Ok(out)
            }
            Request::Save {
                name,
                r#ref,
                offset,
            } => {
                let path = self.write.get(&name).ok_or("NOT_ALLOWED")?.clone();
                let c = capture(r#ref)?;
                let offset = offset.unwrap_or_default();
                if offset.iter().any(|v| v.unsigned_abs() > 2048) {
                    return Err("INVALID_OFFSET".into());
                }
                if c.grid.ids.contains(&UNKNOWN) {
                    return Err("INCOMPLETE_SOURCE".into());
                }
                let version = db.data_version;
                let (permit, bytes) = crate::jobs::compute("SCHEMATIC_FAILED", move || {
                    encode(&c.grid, offset, &db).map(|bytes| (permit, bytes))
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
                Ok(
                    json!({"name":name,"format":"sponge3","bytes":n,"dataVersion":version,"geometryOnly":true}),
                )
            }
        }
    }
}

fn encode(grid: &Grid, offset: Pos, db: &Registry) -> io::Result<Vec<u8>> {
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
    tag(&mut dst, 10, "Blocks");
    tag(&mut dst, 10, "Palette");
    let mut palette = HashMap::new();
    let mut data = Vec::with_capacity(grid.ids.len());
    for &id in &grid.ids {
        let index = palette.len() as i32;
        let key = match palette.entry(id) {
            std::collections::hash_map::Entry::Occupied(e) => *e.get(),
            std::collections::hash_map::Entry::Vacant(e) => {
                let text = db.label(id).ok_or_else(|| invalid("unknown state"))?;
                tag(&mut dst, 3, &format!("minecraft:{text}"));
                dst.extend(index.to_be_bytes());
                *e.insert(index)
            }
        };
        var(&mut data, key);
    }
    dst.push(0);
    tag(&mut dst, 7, "Data");
    dst.extend((data.len() as i32).to_be_bytes());
    dst.extend(data);
    dst.extend([0; 3]);
    let mut gzip = GzEncoder::new(Vec::new(), Compression::fast());
    gzip.write_all(&dst)?;
    gzip.finish()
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

fn decode(data: &[u8], db: &Registry) -> io::Result<Grid> {
    if data.len() > MAX_FILE as usize {
        return Err(invalid("compressed size"));
    }
    let mut gzip = GzDecoder::new(data);
    let mut raw = Vec::new();
    gzip.by_ref().take(MAX_NBT + 1).read_to_end(&mut raw)?;
    if raw.len() > MAX_NBT as usize || !gzip.into_inner().is_empty() {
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
    let mut palette = HashMap::new();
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
                        if n > 3 * 65536 {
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
                        if index >= 65536 || palette.insert(index, id).is_some() {
                            return Err(invalid("palette index"));
                        }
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
        || size.iter().any(|v| !(1..=128).contains(v))
        || size.iter().product::<usize>() > 65536
    {
        return Err(invalid("schematic header"));
    }
    let mut data = stream.ok_or_else(|| invalid("no blocks"))?;
    let ids = (0..size.iter().product::<usize>())
        .map(|_| {
            let start = data.0.len();
            let id = data.count(65535)?;
            let n = 1 + usize::from(id >= 128) + usize::from(id >= 16384);
            if start - data.0.len() != n {
                return Err(invalid("noncanonical palette index"));
            }
            palette
                .get(&id)
                .copied()
                .ok_or_else(|| invalid("missing palette entry"))
        })
        .collect::<io::Result<Vec<_>>>()?;
    if !data.0.is_empty() {
        return Err(invalid("trailing blocks"));
    }
    Ok(Grid { size, origin, ids })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_geometry_bounded_and_versioned() {
        let db = Registry::load("1.21.9").unwrap();
        let mut grid = Grid {
            origin: [0; 3],
            size: [16, 4, 8],
            ids: (0..512).collect(),
        };
        let mut data = encode(&grid, [3, -7, 8], &db).unwrap();
        let result = decode(&data, &db).unwrap();
        assert_eq!(result.ids, grid.ids);
        assert_eq!(result.size, grid.size);
        assert_eq!(result.origin, [3, -7, 8]);
        assert!(decode(&data, &Registry::load("1.21.10").unwrap()).is_err());
        assert!(decode(&data[..data.len() - 1], &db).is_err());
        data.push(0);
        assert!(decode(&data, &db).is_err());
        grid.ids[0] = UNKNOWN;
        assert!(encode(&grid, [0; 3], &db).is_err());
    }
}

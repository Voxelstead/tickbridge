//! Streaming subset of network NBT. Read only dimension limits and visible
//! component strings. Never deserialize arbitrary game data into instructions.
use crate::wire::{Input, invalid};
use std::io::Result;

#[derive(Default)]
pub struct Fields {
    pub text: String,
    pub min_y: Option<i32>,
    pub height: Option<i32>,
}

fn string<'a>(r: &mut Input<'a>) -> Result<&'a [u8]> {
    let len = r.short()? as usize;
    r.take(len)
}

// Network NBT uses Java DataInput's modified UTF-8. Most names and all
// ordinary ASCII fit the fast path. Supplementary characters occupy two
// encoded UTF-16 units. Limit at a character boundary, including in lore.
fn append_text(out: &mut String, mut bytes: &[u8]) -> Result<()> {
    while out.len() < 1024 && !bytes.is_empty() {
        let valid = match std::str::from_utf8(bytes) {
            Ok(s) => s,
            Err(error) => std::str::from_utf8(&bytes[..error.valid_up_to()])
                .map_err(|_| invalid("NBT text"))?,
        };
        if valid.len() + out.len() > 1024 {
            let mut end = 1024 - out.len();
            while !valid.is_char_boundary(end) {
                end -= 1;
            }
            out.push_str(&valid[..end]);
            break;
        }
        out.push_str(valid);
        bytes = &bytes[valid.len()..];
        match bytes {
            [] => break,
            [0xc0, 0x80, tail @ ..] => {
                if out.len() < 1024 {
                    out.push('\0');
                }
                bytes = tail;
            }
            [
                0xed,
                a @ 0xa0..=0xaf,
                b @ 0x80..=0xbf,
                0xed,
                c @ 0xb0..=0xbf,
                d @ 0x80..=0xbf,
                tail @ ..,
            ] => {
                if out.len() + 4 > 1024 {
                    break;
                }
                let unit = |x: &u8, y: &u8| u32::from(x & 15) * 64 + u32::from(y & 63);
                let code = 0x10000 + unit(a, b) * 1024 + unit(c, d);
                out.push(char::from_u32(code).ok_or_else(|| invalid("NBT character"))?);
                bytes = tail;
            }
            _ => return Err(invalid("invalid NBT text")),
        }
    }
    Ok(())
}

fn payload(
    r: &mut Input<'_>,
    kind: u8,
    key: &[u8],
    depth: u8,
    visible: bool,
    nodes: &mut usize,
    out: &mut Fields,
) -> Result<()> {
    if depth > 32 || *nodes == 0 {
        return Err(invalid("NBT limits"));
    }
    *nodes -= 1;
    match kind {
        1 => {
            r.byte()?;
        }
        2 => {
            r.short()?;
        }
        3 => {
            let value = r.int()?;
            if depth == 1 {
                match key {
                    b"min_y" => out.min_y = Some(value),
                    b"height" => out.height = Some(value),
                    _ => (),
                }
            }
        }
        4 | 6 => {
            r.take(8)?;
        }
        5 => {
            r.take(4)?;
        }
        7 | 11 | 12 => {
            let n = r.int()? as usize;
            if n > 1 << 20 {
                return Err(invalid("NBT array limit"));
            }
            r.take(
                n * match kind {
                    7 => 1,
                    11 => 4,
                    _ => 8,
                },
            )?;
        }
        8 => {
            let value = string(r)?;
            if visible
                && out.text.len() < 1024
                && matches!(
                    key,
                    b"" | b"text" | b"translate" | b"extra" | b"with" | b"fallback"
                )
            {
                append_text(&mut out.text, value)?;
            }
        }
        9 => {
            let child = r.byte()?;
            let n = r.int()? as usize;
            if n > *nodes {
                return Err(invalid("NBT list limit"));
            }
            for _ in 0..n {
                payload(r, child, key, depth + 1, visible, nodes, out)?
            }
        }
        10 => loop {
            let child = r.byte()?;
            if child == 0 {
                break;
            }
            let name = string(r)?;
            // Text inside click/hover events, custom metadata or embedded
            // items must never satisfy a visible chat assertion.
            let show = visible
                && matches!(
                    name,
                    b"" | b"text" | b"translate" | b"extra" | b"with" | b"fallback"
                );
            payload(r, child, name, depth + 1, show, nodes, out)?;
        },
        _ => return Err(invalid("unknown NBT type")),
    }
    Ok(())
}

/// Read one optional binary field of a compound. Siblings, including
/// nested metadata, share the same node budget and stay opaque.
pub fn byte_field(r: &mut Input<'_>, label: &str, limit: usize) -> Result<Option<Vec<u8>>> {
    let mut budget = 65536;
    let mut out = None;
    loop {
        let kind = r.byte()?;
        if kind == 0 {
            return Ok(out);
        }
        let name = string(r)?;
        if name == label.as_bytes() {
            if kind != 7 || out.is_some() {
                return Err(invalid("invalid byte array field"));
            }
            let n = r.int()? as usize;
            if n > limit {
                return Err(invalid("byte array field limit"));
            }
            out = Some(r.take(n)?.to_vec());
        } else {
            payload(r, kind, name, 1, false, &mut budget, &mut Fields::default())?;
        }
    }
}

pub fn skip_compound(r: &mut Input<'_>) -> Result<()> {
    payload(r, 10, b"", 0, false, &mut 65536, &mut Fields::default())
}

pub fn read(r: &mut Input<'_>) -> Result<Fields> {
    let mut out = Fields::default();
    let kind = r.byte()?;
    payload(r, kind, b"", 0, true, &mut 65536, &mut out)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn modified_utf8_and_boundaries() {
        let mut text = String::new();
        append_text(&mut text, b"x\xc0\x80\xed\xa0\xbd\xed\xb9\x82!").unwrap();
        assert_eq!(text, "x\0\u{1f642}!");
        assert!(append_text(&mut text, b"\xed\xa0\xbd").is_err());
        let mut full = "x".repeat(1023);
        append_text(&mut full, "é".as_bytes()).unwrap();
        assert_eq!(full.len(), 1023);
    }
    #[test]
    fn bounded_and_selective() {
        let mut r =
            Input(b"\x0a\x03\x00\x05min_y\xff\xff\xff\xc0\x08\x00\x04text\x00\x02hi\x00more");
        let fields = read(&mut r).unwrap();
        assert_eq!(fields.min_y, Some(-64));
        assert_eq!(fields.text, "hi");
        assert_eq!(r.0, b"more");
        let hidden =
            b"\x0a\x0a\x00\x05hover\x08\x00\x04text\x00\x04fake\x00\x08\x00\x04text\x00\x02ok\x00";
        assert_eq!(read(&mut Input(hidden)).unwrap().text, "ok");
        assert!(read(&mut Input(&[9, 0, 127, 255, 255, 255])).is_err());
        assert!(read(&mut Input(&[10, 8, 0, 0, 0, 10])).is_err());
        let mut nested = vec![10];
        for _ in 0..40 {
            nested.extend([10, 0, 0])
        }
        nested.extend([0; 41]);
        assert!(read(&mut Input(&nested)).is_err());
    }
}

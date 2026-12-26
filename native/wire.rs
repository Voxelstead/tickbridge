//! Java Edition VarInt framing, phase-dependent zlib and bounded packet reads.
//! A single read task owns each decoder. Never cancel a partially read frame
//! and then continue on the same connection.
use flate2::{Compression, Decompress, FlushDecompress, Status, write::ZlibEncoder};
use std::io::{self, Write};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

type Result<T> = io::Result<T>;

pub fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        out.push(DIGITS[usize::from(byte >> 4)] as char);
        out.push(DIGITS[usize::from(byte & 15)] as char);
    }
    out
}
pub fn invalid(reason: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, reason)
}

#[derive(Clone, Copy)]
pub struct Input<'a>(pub &'a [u8]);

impl<'a> Input<'a> {
    pub fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let (a, b) = self
            .0
            .split_at_checked(n)
            .ok_or_else(|| invalid("short field"))?;
        self.0 = b;
        Ok(a)
    }

    pub fn bytes<const N: usize>(&mut self) -> Result<[u8; N]> {
        self.take(N)?.try_into().map_err(|_| invalid("field width"))
    }

    pub fn byte(&mut self) -> Result<u8> {
        Ok(self.bytes::<1>()?[0])
    }
    pub fn short(&mut self) -> Result<u16> {
        Ok(u16::from_be_bytes(self.bytes()?))
    }
    pub fn int(&mut self) -> Result<i32> {
        Ok(i32::from_be_bytes(self.bytes()?))
    }
    pub fn long(&mut self) -> Result<i64> {
        Ok(i64::from_be_bytes(self.bytes()?))
    }
    pub fn float(&mut self) -> Result<f32> {
        let v = f32::from_be_bytes(self.bytes()?);
        v.is_finite()
            .then_some(v)
            .ok_or_else(|| invalid("non-finite float"))
    }
    pub fn double(&mut self) -> Result<f64> {
        let v = f64::from_be_bytes(self.bytes()?);
        v.is_finite()
            .then_some(v)
            .ok_or_else(|| invalid("non-finite double"))
    }
    pub fn var(&mut self) -> Result<i32> {
        let mut n = 0u32;
        for shift in (0..35).step_by(7) {
            let b = self.byte()?;
            if shift == 28 && b > 15 {
                return Err(invalid("VarInt overflow"));
            }
            n |= ((b & 127) as u32) << shift;
            if b < 128 {
                return Ok(n as i32);
            }
        }
        Err(invalid("VarInt overflow"))
    }
    pub fn var_long(&mut self) -> Result<u64> {
        let mut n = 0;
        for shift in (0..70).step_by(7) {
            let b = self.byte()?;
            if shift == 63 && b > 1 {
                return Err(invalid("VarLong overflow"));
            }
            n |= ((b & 127) as u64) << shift;
            if b < 128 {
                return Ok(n);
            }
        }
        Err(invalid("VarLong overflow"))
    }
    pub fn count(&mut self, max: usize) -> Result<usize> {
        let n = self.var()? as usize;
        if n > max {
            return Err(invalid("size limit"));
        }
        Ok(n)
    }
    pub fn text(&mut self, max: usize) -> Result<&'a str> {
        let n = self.count(max)?;
        std::str::from_utf8(self.take(n)?).map_err(|_| invalid("bad text"))
    }
    pub fn position(&mut self) -> Result<[i32; 3]> {
        let n = self.long()?;
        Ok([
            (n >> 38) as i32,
            (n << 52 >> 52) as i32,
            (n << 26 >> 38) as i32,
        ])
    }
}

pub fn var(buf: &mut Vec<u8>, n: i32) {
    let mut n = n as u32;
    while n >= 128 {
        buf.push(n as u8 | 128);
        n >>= 7;
    }
    buf.push(n as u8);
}
pub fn text(buf: &mut Vec<u8>, s: &str) {
    var(buf, s.len() as i32);
    buf.extend_from_slice(s.as_bytes());
}
pub fn packet(id: i32) -> Vec<u8> {
    let mut buf = Vec::with_capacity(48);
    var(&mut buf, id);
    buf
}

pub const MAX_FRAME: usize = (1 << 21) - 1;
const MAX_INFLATED: usize = 8 * 1024 * 1024;

#[derive(Default)]
pub struct Decoder {
    frame: Vec<u8>,
    plain: Vec<u8>,
    inflater: Option<Decompress>,
    pub received: u64,
}

impl Decoder {
    pub async fn read<R: AsyncRead + Unpin>(
        &mut self,
        stream: &mut R,
        threshold: Option<usize>,
    ) -> Result<&[u8]> {
        let mut size = 0;
        for shift in [0, 7, 14] {
            let b = stream.read_u8().await?;
            self.received += 1;
            size |= usize::from(b & 127) << shift;
            if b < 128 {
                break;
            }
            if shift == 14 {
                return Err(invalid("frame size overflow"));
            }
        }
        if size == 0 {
            return Err(invalid("empty frame"));
        }
        self.frame.resize(size, 0);
        stream.read_exact(&mut self.frame).await?;
        self.received += size as u64;
        let Some(limit) = threshold else {
            return Ok(&self.frame);
        };
        let mut body = Input(&self.frame);
        let len = body.count(MAX_INFLATED)?;
        if len == 0 {
            if body.0.is_empty() {
                return Err(invalid("empty frame"));
            }
            return Ok(body.0);
        }
        if len < limit {
            return Err(invalid("compressed below threshold"));
        }
        // One spare byte distinguishes an exact decode from truncated output.
        self.plain.resize(len + 1, 0);
        let inflater = self.inflater.get_or_insert_with(|| Decompress::new(true));
        inflater.reset(true);
        let status = inflater.decompress(body.0, &mut self.plain, FlushDecompress::Finish)?;
        if status != Status::StreamEnd
            || inflater.total_out() != len as u64
            || inflater.total_in() != body.0.len() as u64
        {
            return Err(invalid("inconsistent zlib frame"));
        }
        Ok(&self.plain[..len])
    }
}

pub async fn send<W: AsyncWrite + Unpin>(
    stream: &mut W,
    body: &[u8],
    threshold: Option<usize>,
) -> Result<usize> {
    if body.is_empty() || body.len() > MAX_FRAME {
        return Err(invalid("outgoing packet size"));
    }
    let mut buf = Vec::with_capacity(body.len() + 8);
    buf.resize(3, 0);
    match threshold {
        Some(n) if body.len() >= n => {
            var(&mut buf, body.len() as i32);
            let mut writer = ZlibEncoder::new(&mut buf, Compression::fast());
            writer.write_all(body)?;
            writer.finish()?;
        }
        Some(_) => {
            buf.push(0);
            buf.extend_from_slice(body)
        }
        None => buf.extend_from_slice(body),
    }
    let size = buf.len() - 3;
    if size > MAX_FRAME {
        return Err(invalid("compressed packet size"));
    }
    let start = if size < 128 {
        2
    } else if size < 16384 {
        1
    } else {
        0
    };
    for (i, b) in buf[start..3].iter_mut().enumerate() {
        let n = size >> (7 * i);
        *b = if n >= 128 { n as u8 | 128 } else { n as u8 };
    }
    stream.write_all(&buf[start..]).await?;
    Ok(buf.len() - start)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signed_and_bounded() {
        for n in [0, 1, 127, 128, 255, 16384, i32::MAX, -1, i32::MIN] {
            let mut b = vec![];
            var(&mut b, n);
            let mut v = Input(&b);
            assert_eq!(v.var().unwrap(), n);
            assert!(v.0.is_empty());
            assert!(Input(&b[..b.len() - 1]).var().is_err());
        }
        assert!(Input(&[255; 5]).var().is_err());
        assert!(Input(&[255, 255, 255, 255, 15]).count(1024).is_err());
        assert_eq!(
            Input(&(-1i64).to_be_bytes()).position().unwrap(),
            [-1, -1, -1]
        );
    }

    #[tokio::test]
    async fn framing_and_corruption() {
        let mut decoder = Decoder::default();
        for limit in [None, Some(0), Some(256)] {
            for size in [1, 127, 128, 255, 256, 16384, 65536] {
                let body = vec![42; size];
                let mut bytes = vec![];
                let len = send(&mut bytes, &body, limit).await.unwrap();
                assert_eq!(len, bytes.len());
                assert_eq!(decoder.read(&mut &bytes[..], limit).await.unwrap(), body);
                assert!(decoder.read(&mut &bytes[..len - 1], limit).await.is_err());
                if limit == Some(0) {
                    bytes[len - 1] ^= 1;
                    assert!(decoder.read(&mut &bytes[..], limit).await.is_err());
                }
            }
        }
        for bad in [
            &[0][..],
            &[128, 128, 128, 1],
            &[4, 129, 128, 128, 4],
            &[1, 0],
            &[3, 100, 1, 2],
        ] {
            assert!(decoder.read(&mut &bad[..], Some(64)).await.is_err());
        }
    }
}

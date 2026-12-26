//! An operator can calibrate colours at launch, never through an MCP request.
//! Accept numeric data only. Geometry, eligibility and material roles remain
//! tied to the selected wire version. Drop the whole registry on failure.
use super::{Registry, invalid};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{Read, Result},
};

type Rgb = [u8; 3];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    version: String,
    blocks: Vec<Colors>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Colors {
    id: String,
    side: Rgb,
    top: Option<Rgb>,
    bottom: Option<Rgb>,
    noise: Option<f64>,
}

impl Registry {
    pub fn with_swatches(self, version: &str, file: &str) -> Result<Self> {
        const LIMIT: usize = 512 * 1024;
        let mut bytes = Vec::new();
        let input = File::open(file)?;
        if !input.metadata()?.is_file() {
            return Err(invalid("expected a swatch file"));
        }
        input.take(LIMIT as u64 + 1).read_to_end(&mut bytes)?;
        if bytes.len() > LIMIT {
            return Err(invalid("swatches exceed 512 KiB"));
        }
        self.colors(version, &bytes)
    }

    fn colors(mut self, version: &str, bytes: &[u8]) -> Result<Self> {
        let p: Profile =
            serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes))
                .map_err(|_| invalid("invalid numeric swatches"))?;
        if p.version != version {
            return Err(invalid("swatch version mismatch"));
        }
        let count = p.blocks.len();
        if !(1..=self.blocks.len()).contains(&count) {
            return Err(invalid("invalid number of swatches"));
        }
        for row in p.blocks {
            let b = self
                .blocks
                .iter_mut()
                .find(|b| b.name == row.id)
                .ok_or_else(|| invalid("unknown swatch block"))?;
            if b.air()
                || b.swatch.source.as_ref() == "custom"
                || row.noise.is_some_and(|v| !(0.0..=100.0).contains(&v))
            {
                return Err(invalid("air, duplicate swatch or invalid noise"));
            }
            b.color = row.top.unwrap_or(row.side);
            b.swatch.side = row.side;
            b.swatch.bottom = row.bottom.unwrap_or(row.side);
            b.swatch.noise = row.noise;
            b.swatch.source = "custom".into();
        }
        self.profile = Some((count, crate::wire::hex(&Sha256::digest(bytes))));
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_explicit_numeric_face_channels_are_allowed() {
        for row in [
            r#"{"id":"air","side":[0,1,2]}"#,
            r#"{"id":"stone","side":[1,2,256]}"#,
            r#"{"id":"stone","side":"ignored.png"}"#,
            r#"{"id":"stone","side":[1,2,3],"noise":-1}"#,
            r#"{"id":"chest","side":[1,2,3],"studio":true}"#,
            r#"{"id":"stone","side":[1,2,3]},{"id":"stone","side":[3,2,1]}"#,
            r#"{"id":"nonexistent","side":[1,2,3]}"#,
            "",
        ] {
            let bytes = format!(r#"{{"version":"26.3","blocks":[{row}]}}"#);
            assert!(
                Registry::load("26.3")
                    .unwrap()
                    .colors("26.3", bytes.as_bytes())
                    .is_err()
            );
        }
    }
}

//! Compare the actual default shapes under the same projection and lighting.
//! Unshaded colour chips let the caller separate a dark side from a cast shadow.
use super::{
    Camera, EMPTY, Scene,
    camera::{Image, Options, Studio},
    encode,
};
use crate::{
    registry::{Block, Registry},
    server::Outcome,
    world::Grid,
};
use serde_json::{Value, json};

pub fn board(db: &Registry, blocks: &[&Block], gradient: bool, out: &mut Value) -> Outcome<()> {
    const TILE: usize = 80;
    const SIZE: usize = 64;
    const PITCH: usize = 96;
    if !(1..=64).contains(&blocks.len()) {
        return Err("PALETTE_LIMIT".into());
    }
    let columns = blocks.len().min(8);
    let rows = blocks.len().div_ceil(columns);
    let width = columns * TILE;
    let height = rows * PITCH;
    let mut pixels = vec![[235, 239, 243]; width * height];
    let mut grid = Grid {
        origin: [0; 3],
        size: [1; 3],
        ids: vec![0],
    };
    let camera = Camera {
        iso: true,
        rotation: [0.; 2],
        eye: [0.; 3],
        pick: None,
        fov: 60.,
    };
    let options = Options {
        image: Image::Normal,
        studio: Studio::Day,
        ..Default::default()
    };
    for (i, b) in blocks.iter().enumerate() {
        let x = (i % columns) * TILE;
        let y = (i / columns) * PITCH;
        grid.ids[0] = b.default;
        let tile = Scene { grid: &grid, db }.project(&camera, SIZE, &options)?;
        let chips = [(1, true), (0, true), (1, false)]
            .map(|(axis, sign)| b.face_color(b.default, axis, sign));
        let top = (PITCH - 16).saturating_sub(tile.height) / 2;
        for v in 0..PITCH - 2 {
            let at = (y + v) * width + x;
            let row = &mut pixels[at..at + TILE - 2];
            if v >= PITCH - 16 {
                for (u, pixel) in row.iter_mut().enumerate() {
                    *pixel = chips[u * 3 / (TILE - 2)];
                }
            } else {
                row.fill(EMPTY);
                if v >= top && v < top + tile.height {
                    let start = (v - top) * SIZE * 3;
                    let dest = (TILE - 2 - SIZE) / 2;
                    row[dest..dest + SIZE]
                        .as_flattened_mut()
                        .copy_from_slice(&tile.pixels[start..start + SIZE * 3]);
                }
            }
        }
    }
    out["_png"] = encode(width, height, pixels.as_flattened())?.into();
    out["preview"] = json!({"order":if gradient{"gradient"}else{"matches"},"columns":columns,
        "rows":rows,"chips":["top","side","bottom"],"render":"schematicDay","state":"default",
        "sources":blocks.iter().map(|b| &b.swatch.source).collect::<Vec<_>>()});
    Ok(())
}

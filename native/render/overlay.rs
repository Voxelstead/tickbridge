//! Label server slot indices and tracked entities, independently of client
//! textures. Inspection can return a guarded target without resampling a menu.
use super::{Color, encode};
use crate::{
    action::reference,
    inventory::Window,
    navigation::distance,
    registry::Registry,
    server::Outcome,
    state::{Entity, Player, Point, State},
    world::Grid,
};
use serde_json::{Value, json};

const BG: Color = [16, 23, 35];
const INK: Color = [237, 244, 251];
const MUTED: Color = [151, 168, 190];
const COLORS: [Color; 8] = [
    [117, 223, 191],
    [252, 188, 119],
    [133, 191, 255],
    [244, 154, 190],
    [204, 181, 255],
    [204, 225, 129],
    [238, 218, 153],
    [103, 211, 235],
];

// Five rows of three bits per digit or letter. Item labels use registry
// names in the accompanying legend, never untrusted game text in the bitmap.
const FONT: [[u8; 5]; 38] = [
    [7, 5, 5, 5, 7],
    [2, 6, 2, 2, 7],
    [7, 1, 7, 4, 7],
    [7, 1, 7, 1, 7],
    [5, 5, 7, 1, 1],
    [7, 4, 7, 1, 7],
    [7, 4, 7, 5, 7],
    [7, 1, 2, 2, 2],
    [7, 5, 7, 5, 7],
    [7, 5, 7, 1, 7],
    [2, 5, 7, 5, 5],
    [6, 5, 6, 5, 6],
    [7, 4, 4, 4, 7],
    [6, 5, 5, 5, 6],
    [7, 4, 6, 4, 7],
    [7, 4, 6, 4, 4],
    [7, 4, 5, 5, 7],
    [5, 5, 7, 5, 5],
    [7, 2, 2, 2, 7],
    [1, 1, 1, 5, 7],
    [5, 5, 6, 5, 5],
    [4, 4, 4, 4, 7],
    [5, 7, 7, 5, 5],
    [5, 7, 7, 7, 5],
    [2, 5, 5, 5, 2],
    [7, 5, 7, 4, 4],
    [2, 5, 5, 7, 3],
    [6, 5, 6, 5, 5],
    [3, 4, 2, 1, 6],
    [7, 2, 2, 2, 2],
    [5, 5, 5, 5, 7],
    [5, 5, 5, 5, 2],
    [5, 5, 7, 7, 5],
    [5, 5, 2, 5, 5],
    [5, 5, 2, 2, 2],
    [7, 1, 2, 4, 7],
    [0, 2, 7, 2, 0],
    [6, 1, 2, 0, 2],
];

struct Canvas<'a> {
    width: usize,
    pixels: &'a mut [u8],
}
impl Canvas<'_> {
    fn height(&self) -> usize {
        self.pixels.len() / 3 / self.width
    }
    fn rect(&mut self, x: usize, y: usize, w: usize, h: usize, c: Color) {
        for row in y..(y + h).min(self.height()) {
            let at = row * self.width;
            for pixel in self.pixels
                [3 * (at + x.min(self.width))..3 * (at + (x + w).min(self.width))]
                .as_chunks_mut::<3>()
                .0
            {
                pixel.copy_from_slice(&c)
            }
        }
    }
    fn glyph(&mut self, n: usize, x: usize, y: usize, scale: usize, c: Color) {
        for (dy, bits) in FONT[n].iter().enumerate() {
            for dx in 0..3 {
                if bits & (4 >> dx) != 0 {
                    self.rect(x + dx * scale, y + dy * scale, scale, scale, c);
                }
            }
        }
    }
    fn number(&mut self, n: usize, x: usize, y: usize, scale: usize, c: Color) {
        for (i, b) in n.to_string().bytes().enumerate() {
            self.glyph(usize::from(b - b'0'), x + i * 4 * scale, y, scale, c)
        }
    }
    fn pick(&self, uv: Option<[f64; 2]>) -> Option<[usize; 2]> {
        uv.map(|pos| super::pixel(pos, self.width, self.height()))
    }
}

pub(super) async fn slots(p: &Player, width: usize, pick: Option<[f64; 2]>) -> Outcome {
    let permit = crate::jobs::media()?;
    if width < 288 {
        return Err("SLOTS_WIDTH".into());
    }
    let (window, key, held, marker) = {
        let s = p.state();
        if !s.ready() {
            return Err("NOT_CONNECTED".into());
        }
        let w = s.inventory.active();
        if !w.synced || w.slots.is_empty() || s.inventory.pending_click {
            return Err("UNSYNCED_WINDOW".into());
        }
        let held = if w.id == 0 {
            s.inventory.held.map(|n| n + 36)
        } else {
            None
        };
        (w.clone(), reference(&s), held, s.marker())
    };
    let db = p.db.clone();
    let mut result = crate::jobs::compute("RENDER_FAILED", move || {
        let _slot = permit;
        index(&window, &db, width, pick, held)
    })
    .await??;
    let s = p.state();
    if reference(&s) != key || s.inventory.pending_click {
        return Err("STALE_WINDOW".into());
    }
    result["ref"] = key.into();
    result["marker"] = marker;
    Ok(result)
}

fn index(
    w: &Window,
    db: &Registry,
    width: usize,
    pick: Option<[f64; 2]>,
    held: Option<usize>,
) -> Outcome {
    let cell = width / 9;
    let width = 9 * cell;
    let divider = if w.id == 0 {
        9
    } else {
        w.slots.len().saturating_sub(36)
    };
    let pad = if divider > 0 { 8 } else { 0 };
    let split = divider.div_ceil(9) * cell + pad;
    let height = split + w.slots.len().saturating_sub(divider).div_ceil(9) * cell;
    let mut buf = vec![0; width * height * 3];
    let mut canvas = Canvas {
        width,
        pixels: &mut buf,
    };
    canvas.rect(0, 0, width, height, BG);
    let at = canvas.pick(pick);
    let mut probe = Value::Null;
    let mut types = Vec::new();
    let mut legend = json!({});
    for (slot, item) in w.slots.iter().enumerate() {
        let (i, top) = if slot < divider {
            (slot, 0)
        } else {
            (slot - divider, split)
        };
        let (x, y) = (i % 9 * cell, top + i / 9 * cell);
        let target =
            at.is_some_and(|[u, v]| (x..x + cell).contains(&u) && (y..y + cell).contains(&v));
        if target {
            probe = item.as_ref().map_or_else(
                || json!({"slot":slot,"name":"empty","count":0}),
                |v| v.detail(db, slot),
            );
        }
        if target || held == Some(slot) {
            canvas.rect(x, y, cell, cell, if target { INK } else { COLORS[0] });
        }
        let fill = if item.is_some() {
            [42, 55, 76]
        } else {
            [28, 38, 53]
        };
        canvas.rect(x + 2, y + 2, cell - 4, cell - 4, fill);
        let size = if cell >= 46 { 2 } else { 1 };
        canvas.number(slot, x + 5, y + 5, size, MUTED);
        let Some(item) = item else { continue };
        let k = types
            .iter()
            .position(|&id| id == item.id)
            .unwrap_or_else(|| {
                let k = types.len();
                if k < 26 {
                    types.push(item.id);
                    legend[char::from(b'A' + k as u8).to_string()] = json!(db.items[item.id]);
                } else {
                    legend["?"] = "more types, use pick".into();
                }
                k
            });
        let color = COLORS[k % COLORS.len()];
        let scale = (cell / 14).max(1);
        canvas.glyph(
            if k < 26 { 10 + k } else { 37 },
            x + cell / 2 - 3 * scale / 2,
            y + cell / 2 - 5 * scale / 2,
            scale,
            color,
        );
        let n = if item.count >= 100 { 1 } else { size };
        let len = (item.count.max(1).ilog10() as usize + 1) * 4 * n;
        canvas.number(item.count, x + cell - len - 4, y + cell - 5 * n - 5, n, INK);
    }
    let mut out = json!({"source":"client","window":w.kind,"title":w.title,
        "render":{"kind":"slotIndex","clientPixels":false,"width":width,"height":height,
            "columns":9,"slots":w.slots.len(),"breakBefore":divider,"legend":legend,
            "labels":"slot top left, item center, count bottom right"}});
    if pick.is_some() {
        out["render"]["probe"] = probe;
    }
    out["_png"] = encode(width, height, &buf)?.into();
    Ok(out)
}

pub(super) struct Actors {
    pose: Point,
    estimated: bool,
    rows: Vec<(i32, Entity)>,
    clipped: bool,
}
impl Actors {
    pub fn capture(s: &State, grid: &Grid) -> Outcome<Self> {
        let pose = s.position.ok_or("NOT_CONNECTED")?;
        let mut rows: Vec<_> = s
            .entities
            .iter()
            .filter(|(_, e)| inside(grid, e.at))
            .map(|(&id, e)| (id, *e))
            .collect();
        rows.sort_unstable_by(|a, b| {
            distance(a.1.at, pose)
                .total_cmp(&distance(b.1.at, pose))
                .then(a.0.cmp(&b.0))
        });
        let clipped = s.stats.truncated || rows.len() > 16;
        rows.truncate(16);
        Ok(Self {
            pose,
            estimated: s.estimated,
            rows,
            clipped,
        })
    }

    pub fn paint(
        &self,
        db: &Registry,
        grid: &Grid,
        width: usize,
        pixels: &mut [u8],
        pick: Option<[f64; 2]>,
        meta: &mut Value,
    ) -> Outcome<()> {
        let mut canvas = Canvas { width, pixels };
        if width < 32 || canvas.height() < 32 {
            return Err("MAP_TOO_NARROW".into());
        }
        let at = canvas.pick(pick);
        let scale = (width / grid.size[0]) as f64;
        let height = canvas.height();
        let coords = |pos: Point| {
            let axis = |i: usize, extent: usize| {
                (((pos[i] - grid.origin[i] as f64) * scale) as usize).clamp(8, extent - 9)
            };
            (axis(0, width), axis(2, height))
        };
        let mut labels = json!({});
        let mut probe = Value::Null;
        // Draw nearer entities last. On overlap the visible label wins.
        for (index, (id, e)) in self.rows.iter().enumerate().rev() {
            let (x, y) = coords(e.at);
            let name = &db.entities[e.kind];
            labels[char::from(b'A' + index as u8).to_string()] = json!([id, name]);
            canvas.rect(x - 7, y - 8, 15, 17, BG);
            canvas.rect(x - 6, y - 7, 13, 15, COLORS[index % COLORS.len()]);
            canvas.glyph(10 + index, x - 3, y - 5, 2, BG);
            if at.is_some_and(|[u, v]| x.abs_diff(u) <= 7 && y.abs_diff(v) <= 8) {
                probe = json!({"entityId":id,"expected":name,"uuid":e.uuid,"at":e.at});
            }
        }
        if inside(grid, self.pose) {
            let (x, y) = coords(self.pose);
            canvas.rect(x - 6, y - 2, 13, 5, BG);
            canvas.rect(x - 2, y - 6, 5, 13, BG);
            canvas.glyph(36, x - 4, y - 7, 3, INK);
            meta["self"] = json!({"symbol":"+","predicted":self.estimated});
            if at.is_some_and(|[u, v]| {
                let (dx, dy) = (u.abs_diff(x), v.abs_diff(y));
                (dx <= 2 && dy <= 6) || (dy <= 2 && dx <= 6)
            }) {
                probe = json!({"self":true,"at":self.pose,"predicted":self.estimated});
            }
        }
        meta["entities"] = labels;
        meta["truncated"] = self.clipped.into();
        if pick.is_some() {
            meta["probe"] = probe;
        }
        Ok(())
    }
}
fn inside(grid: &Grid, at: Point) -> bool {
    (0..3).all(|i| {
        let p = at[i] - grid.origin[i] as f64;
        p >= 0. && p < grid.size[i] as f64
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{inventory::Item, wire::Input};

    #[test]
    fn slot_picking_respects_dividers_empty_padding_and_edges() {
        let db = Registry::load("1.21.4").unwrap();
        let mut w = Window {
            id: 1,
            slots: vec![None; 39],
            ..Window::default()
        };
        w.slots[2] = Item::read(&mut Input(&[12, 1, 0, 0]), &db).unwrap();
        let pick =
            |x, y| index(&w, &db, 288, Some([x, y]), None).unwrap()["render"]["probe"].clone();
        assert_eq!(pick(2.5 / 9., 0.)["count"], 12);
        assert!(pick(1., 0.).is_null());
        assert!(pick(0., 36. / 168.).is_null());
        assert_eq!(pick(0., 41. / 168.)["slot"], 3);
        assert_eq!(pick(1., 1.), json!({"slot":38,"name":"empty","count":0}));
    }

    #[test]
    fn self_cross_does_not_target_a_hidden_entity() {
        let db = Registry::load("1.21.4").unwrap();
        let grid = Grid {
            origin: [0; 3],
            size: [1; 3],
            ids: vec![0],
        };
        let pose = [0.5; 3];
        let actors = Actors {
            pose,
            estimated: true,
            rows: vec![(
                42,
                Entity {
                    at: pose,
                    ..Entity::default()
                },
            )],
            clipped: false,
        };
        let mut meta = json!({});
        let mut pixels = [0; 32 * 32 * 3];
        actors
            .paint(&db, &grid, 32, &mut pixels, Some([0.5; 2]), &mut meta)
            .unwrap();
        assert_eq!(
            meta["probe"],
            json!({"self":true,"at":pose,"predicted":true})
        );
        actors
            .paint(&db, &grid, 32, &mut pixels, Some([0.625; 2]), &mut meta)
            .unwrap();
        assert_eq!(meta["probe"]["entityId"], 42);
    }
}

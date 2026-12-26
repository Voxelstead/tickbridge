//! Sparse search records in grid order (X, then Z, then Y).
use super::{Grid, Registry, collision, floor, through};
use std::cell::{Cell, OnceCell};

const PAGE: usize = 128;
type Page<T> = OnceCell<Box<[T; PAGE]>>;

#[derive(Clone)]
pub(super) struct Node {
    pub cost: Cell<u32>,
    pub parent: Cell<u32>,
    terrain: OnceCell<Option<Footing>>,
}

#[derive(Clone, Copy)]
pub(super) struct Footing {
    pub height: i8,
    pub stair: bool,
}

pub(super) struct Search<'a> {
    grid: &'a Grid,
    db: &'a Registry,
    area: usize,
    // Each directory covers 16 384 cells. A short query in a large
    // scene initializes neither nodes nor page pointers for distant cells.
    pages: Vec<Page<Page<Node>>>,
}

impl<'a> Search<'a> {
    pub fn new(grid: &'a Grid, db: &'a Registry, levels: usize) -> Self {
        let area = grid.size[0] * grid.size[2];
        Self {
            grid,
            db,
            area,
            pages: vec![OnceCell::new(); (area * levels).div_ceil(PAGE * PAGE)],
        }
    }

    pub fn node(&self, i: usize) -> &Node {
        let directory = self.pages[i / (PAGE * PAGE)]
            .get_or_init(|| Box::new(std::array::from_fn(|_| OnceCell::new())));
        &directory[(i / PAGE) % PAGE].get_or_init(|| {
            Box::new(std::array::from_fn(|_| Node {
                cost: Cell::new(u32::MAX),
                parent: Cell::new(0),
                terrain: OnceCell::new(),
            }))
        })[i % PAGE]
    }

    pub fn overhead(&self, i: usize, n: usize) -> bool {
        self.grid
            .ids
            .get(i + n * self.area)
            .is_some_and(|&id| through(self.db, id))
    }

    pub fn footing(&self, i: usize) -> Option<Footing> {
        // A node belongs to the cell containing the exact standing Y.
        // Cache rejections too. Adjacent diagonal steps test both sides.
        *self.node(i).terrain.get_or_init(|| {
            let ids = &self.grid.ids;
            let height = floor(self.db, ids[i], ids[i + self.area])?;
            if !(0..16).contains(&height)
                || !self.overhead(i, 2)
                || height > 3 && !self.overhead(i, 3)
            {
                return None;
            }
            Some(Footing {
                height,
                stair: collision::stepped(self.db, ids[i]),
            })
        })
    }
}

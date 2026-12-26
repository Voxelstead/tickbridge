use super::*;
use crate::model::state;

#[test]
fn clipping_agrees_with_sorted_endpoints() {
    // All combinations of interior, exterior and boundary coordinates
    // and both signs. Include near-parallel and almost tied crossings.
    let values = [-1., 0., 0.5, 1., 2.];
    let dirs = [-1., -0., 1e-11, 1., 1. + 1e-13];
    for mut n in 0..5usize.pow(6) {
        let mut next = || {
            let i = n % 5;
            n /= 5;
            i
        };
        let eye = std::array::from_fn(|_| values[next()]);
        let dir = std::array::from_fn(|_| dirs[next()]);
        let ray = Ray::new(eye, dir);
        let (mut t, mut far, mut face) = (f64::NEG_INFINITY, f64::INFINITY, 1);
        for i in 0..3 {
            if dir[i] == 0. {
                if !(0.0..1.0).contains(&eye[i]) {
                    far = f64::NEG_INFINITY;
                }
                continue;
            }
            let mut ends = [0., 1.].map(|v| (v - eye[i]) * dir[i].recip());
            ends.sort_by(f64::total_cmp);
            if ends[0] > t + EPS {
                face = i;
            }
            t = t.max(ends[0]);
            far = far.min(ends[1]);
        }
        let begin = t.max(0.);
        let want = (far.is_finite() && begin + EPS < far).then_some((begin, far, face));
        assert_eq!(ray.span([0.; 3], [1.; 3]), want, "{eye:?} {dir:?}");
    }
}

#[test]
fn no_zero_length_contacts_at_corners_and_grid_edges() {
    let db = Registry::load("26.3").unwrap();
    let mut grid = Grid {
        origin: [0; 3],
        size: [2; 3],
        ids: vec![0, 1, 1, 1, 1, 1, 1, UNKNOWN],
    };
    let sample = |g: &Grid, eye, dir| match trace(g, &db, None, &Ray::new(eye, dir)) {
        End::Block(h) => Some((h.cell, h.id)),
        _ => None,
    };
    assert_eq!(sample(&grid, [0.5; 3], [1.; 3]), Some(([1; 3], UNKNOWN)));
    grid.ids[5] = 0;
    for dy in [1., 1. - 1e-13, 1. + 1e-13] {
        assert_eq!(sample(&grid, [0.5; 3], [1., dy, 0.]), None);
    }
    assert_eq!(
        sample(&grid, [0.5; 3], [1., 0.99999, 0.]),
        Some(([1, 0, 0], 1))
    );
    assert_eq!(
        sample(&grid, [0.5; 3], [1., 1.00001, 0.]),
        Some(([0, 1, 0], 1))
    );
    assert_eq!(sample(&grid, [1.5, 1.5, 0.5], [-1., -1., 0.]), None);
    assert_eq!(
        sample(&grid, [-1., 0., 0.5], [1., 1., 0.]),
        Some(([0, 1, 0], 1))
    );
    assert_eq!(
        sample(&grid, [2., 1.5, 1.5], [-1., 0., 0.]),
        Some(([1, 1, 1], UNKNOWN))
    );
}

#[test]
fn thin_layers_match_air_and_section_boundaries_including_tangencies() {
    let db = Registry::load("26.3").unwrap();
    let mut grid = Grid {
        origin: [0; 3],
        size: [8, 5, 8],
        ids: vec![0; 320],
    };
    for id in [0, 1, UNKNOWN] {
        grid.ids[64..128].fill(id);
        let map = Index::new(&grid);
        for eye in [
            [0., 0., 0.],
            [8., 5., 8.],
            [2.5, 4.5, 2.5],
            [0., 1.5, 3.],
            [2., -4., -4.],
            [1., 2., 1.],
        ] {
            for dir in [
                [1., 1., 1.],
                [-1., -1., -1.],
                [0., 1., 0.],
                [1., 0., 0.],
                [0., -1., 1.],
                [1., -1., 0.],
                [0., 1., 1.],
            ] {
                let beam = Ray::new(eye, dir);
                assert_eq!(
                    trace(&grid, &db, Some(&map), &beam),
                    trace(&grid, &db, None, &beam),
                    "{eye:?} {dir:?}"
                );
            }
        }
    }
}

#[test]
fn thin_chains_are_not_full_blocks() {
    let db = Registry::load("26.3").unwrap();
    for (axis, name) in ["x", "y", "z"].iter().enumerate() {
        let id = state(&db, &format!("iron_chain[axis={name}]")).unwrap();
        let grid = Grid {
            origin: [0; 3],
            size: [1; 3],
            ids: vec![id],
        };
        let mut eye = [0.5; 3];
        let mut dir = [0.; 3];
        dir[(axis + 1) % 3] = 1.;
        eye[(axis + 1) % 3] = -1.;
        assert!(matches!(
            trace(&grid, &db, None, &Ray::new(eye, dir)),
            End::Block(_)
        ));
        eye[(axis + 2) % 3] = 0.28;
        assert!(matches!(
            trace(&grid, &db, None, &Ray::new(eye, dir)),
            End::Exit(_)
        ));
    }
}

#[test]
fn empty_space_acceleration_matches_voxel_walk_and_exhaustive_box_intersections() {
    let db = Registry::load("26.3").unwrap();
    let mut grid = Grid {
        origin: [-20, -10, 1],
        size: [49, 25, 55],
        ids: vec![0; 49 * 25 * 55],
    };
    let mut v = 12345678u32;
    let mut draw = || {
        v = v.wrapping_mul(1664525).wrapping_add(1013904223);
        v
    };
    let states = [
        1,
        state(&db, "smooth_sandstone_stairs[facing=west]").unwrap(),
        UNKNOWN,
        state(&db, "oak_slab").unwrap(),
    ];
    for i in 0..80 {
        let at = draw() as usize % grid.ids.len();
        grid.ids[at] = states[i % 4];
    }
    let blocks: Vec<_> = grid
        .ids
        .iter()
        .enumerate()
        .filter(|(_, id)| **id != 0)
        .map(|(i, &id)| {
            let at = grid.pos(i);
            let local: Pos = std::array::from_fn(|k| at[k] - grid.origin[k]);
            (local, id)
        })
        .collect();
    let index = Index::new(&grid);
    for seed in 0..1024 {
        let eye = std::array::from_fn(|k| {
            f64::from(draw() % ((grid.size[k] + 20) * 10) as u32) * 0.1 - 10.
        });
        let target = blocks[seed % blocks.len()].0;
        let dir = std::array::from_fn(|k| f64::from(target[k]) + 0.5 - eye[k]);
        let ray = Ray::new(eye, dir);
        let reference = blocks
            .iter()
            .filter_map(|&(pos, id)| {
                let parts = db
                    .block(id)
                    .and_then(|b| db.geometry(b, id))
                    .unwrap_or(&[[0, 0, 0, 32, 32, 32]]);
                ray.parts(pos, parts).map(|(t, _)| (pos, t))
            })
            .min_by(|a, b| a.1.total_cmp(&b.1));
        let naive = trace(&grid, &db, None, &ray);
        let fast = trace(&grid, &db, Some(&index), &ray);
        match (reference, naive, fast) {
            (Some((cell, t)), End::Block(a), End::Block(b)) => {
                assert_eq!(a.cell, cell);
                assert_eq!(a.cell, b.cell);
                assert_eq!(a.id, b.id);
                assert_eq!(a.axis, b.axis);
                assert!((a.t - b.t).abs() < EPS && (a.t - t).abs() < EPS);
            }
            (None, x, y) => {
                assert_eq!(x, y);
                assert!(!matches!(x, End::Block(_)));
            }
            row => panic!("{seed} {eye:?} {dir:?} {row:?}"),
        }
    }
}

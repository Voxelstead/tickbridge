//! Local survival predicates and linked structures. Missing tags or
//! dynamic geometry leave the check open for the installed server.
use super::{AXES, DOWN, UP, shift};
use crate::{
    registry::{Block, Registry, Support},
    world::{Grid, Pos, State},
};

fn facing(b: &Block, id: State) -> Option<Pos> {
    match b.property(id, "facing")? {
        "up" => Some(UP),
        "down" => Some(DOWN),
        "west" => Some(AXES[2]),
        "east" => Some(AXES[3]),
        "north" => Some(AXES[4]),
        "south" => Some(AXES[5]),
        _ => None,
    }
}

#[derive(Clone, Copy)]
pub(super) enum Need {
    Tag(&'static str),
    Lower,
    Upper,
    Bed,
    Full,
    Center,
    Rigid,
    Plate,
    Solid,
    Snow,
    Any,
    Fall,
    Moss,
    Attach,
    Faceless,
    Growing,
    Spire,
    Dripleaf,
    Stem,
    SmallLeaf,
    Pickle,
    Path,
    Farmland,
    Cactus,
    Flower,
    Side,
    NonLiquid,
    Vine,
    SupportPost,
    Cantilever,
    Cane,
    Water,
    Air,
    Chorus,
    NotChorus,
    Branch,
    Lily,
    Mushroom,
}
#[derive(Clone, Copy)]
pub(super) struct Rule {
    pub(super) delta: Pos,
    pub(super) kind: Need,
}
impl Rule {
    pub fn provider(self, at: Pos) -> Pos {
        shift(at, self.delta)
    }
    pub(super) fn label(self) -> &'static str {
        match self.kind {
            Need::Tag(tag) => tag,
            Need::Lower => "lowerHalf",
            Need::Upper => "upperHalf",
            Need::Bed => "bedPair",
            Need::Full => "fullFace",
            Need::Center => "center",
            Need::Rigid => "rigid",
            Need::Plate => "centerOrRigid",
            Need::Solid => "solid",
            Need::Snow => "snow",
            Need::Attach => "attachedFace",
            Need::Faceless => "missingFace",
            Need::Growing => "growingPlant",
            Need::Spire => "spike",
            Need::Dripleaf => "dripleafBase",
            Need::Stem => "dripleafAbove",
            Need::SmallLeaf => "smallDripleaf",
            Need::Pickle => "seaPickle",
            Need::Path => "pathCover",
            Need::Farmland => "farmlandCover",
            Need::Cactus => "cactusBase",
            Need::Flower => "cactusFlower",
            Need::Side => "cactusSide",
            Need::NonLiquid => "dryAbove",
            Need::Vine => "hangingVine",
            Need::SupportPost => "scaffoldBase",
            Need::Cantilever => "scaffoldSide",
            Need::Cane => "lowerCane",
            Need::Water => "irrigation",
            Need::Air => "air",
            Need::Chorus => "chorusPlant",
            Need::NotChorus => "noChorus",
            Need::Branch => "chorusBase",
            Need::Lily => "lilyPad",
            Need::Mushroom => "mushroomLight",
            Need::Moss => "moss",
            Need::Any => "nonAir",
            Need::Fall => "gravity",
        }
    }
}

pub(super) fn rule(db: &Registry, id: State) -> Option<Rule> {
    use Need::*;
    let b = db.block(id)?;
    let n = b.name.as_str();
    let below = |kind| Some(Rule { delta: DOWN, kind });
    let above = |kind| Some(Rule { delta: UP, kind });
    let wall = |kind| {
        Some(Rule {
            delta: facing(b, id)?.map(|v| -v),
            kind,
        })
    };
    if b.air() {
        return None;
    }
    if b.property(id, "half") == Some("upper") {
        return below(Lower);
    }
    if n.ends_with("_bed") {
        let mut delta = facing(b, id)?;
        if b.property(id, "part") == Some("head") {
            delta = delta.map(|v| -v);
        }
        return Some(Rule { delta, kind: Bed });
    }
    if b.property(id, "half") == Some("lower") && n.ends_with("_door") {
        return below(Full);
    }
    match n {
        "pointed_dripstone" | "sulfur_spike" => {
            return match b.property(id, "vertical_direction") {
                Some("down") => above(Spire),
                Some("up") => below(Spire),
                _ => None,
            };
        }
        "cave_vines" | "cave_vines_plant" | "weeping_vines" | "weeping_vines_plant" => {
            return above(Growing);
        }
        "twisting_vines" | "twisting_vines_plant" => return below(Growing),
        "leaf_litter" => return below(Full),
        "hanging_roots" => return above(Full),
        "spore_blossom" => return above(Center),
        "cactus_flower" => return below(Flower),
        "big_dripleaf" | "big_dripleaf_stem" => return below(Dripleaf),
        "small_dripleaf" => return below(SmallLeaf),
        "sea_pickle" => return below(Pickle),
        "lily_pad" => return below(Lily),
        "brown_mushroom" | "red_mushroom" => return below(Mushroom),
        "dirt_path" => return above(Path),
        "farmland" => return above(Farmland),
        "bell" => {
            return match b.property(id, "attachment") {
                Some("ceiling") => above(Center),
                Some("floor") => below(Full),
                Some("single_wall" | "double_wall") => Some(Rule {
                    delta: facing(b, id)?,
                    kind: Full,
                }),
                _ => None,
            };
        }
        "shelf_mushroom" | "amethyst_cluster" => return wall(Full),
        _ if n.ends_with("_amethyst_bud") || n.ends_with("_coral_wall_fan") => return wall(Full),
        _ if n.ends_with("_coral") || n.ends_with("_coral_fan") => return below(Full),
        _ => {}
    }
    if n == "pale_hanging_moss" {
        return above(Moss);
    }
    if b.property(id, "hanging") == Some("true") {
        if n == "mangrove_propagule" {
            return above(Tag("supports_hanging_mangrove_propagule"));
        }
        if n.ends_with("lantern") {
            return above(Center);
        }
    }
    if n.ends_with("lantern") && b.property(id, "hanging").is_some() {
        return below(Center);
    }
    if n.ends_with("wall_torch") || n == "ladder" || n == "tripwire_hook" {
        return wall(Full);
    }
    if n.ends_with("_wall_banner") || n.ends_with("_wall_sign") {
        return wall(Solid);
    }
    if b.property(id, "face").is_some() {
        return match b.property(id, "face") {
            Some("wall") => wall(Full),
            Some("ceiling") => above(Full),
            Some("floor") => below(Full),
            _ => None,
        };
    }
    if n.ends_with("_hanging_sign") {
        return if n.ends_with("_wall_hanging_sign") {
            None
        } else {
            above(Center)
        };
    }
    if n.ends_with("torch") || n.ends_with("candle") {
        return below(Center);
    }
    if n.ends_with("_pressure_plate") {
        return below(Plate);
    }
    if n.ends_with("_sign") || n.ends_with("_banner") || n == "cake" || n.ends_with("_cake") {
        return below(Solid);
    }
    if n.ends_with("_carpet") {
        return below(Any);
    }
    if n == "snow" {
        return below(Snow);
    }
    if matches!(
        n,
        "sand"
            | "red_sand"
            | "suspicious_sand"
            | "gravel"
            | "suspicious_gravel"
            | "anvil"
            | "chipped_anvil"
            | "damaged_anvil"
            | "dragon_egg"
    ) || n.ends_with("_concrete_powder")
    {
        return below(Fall);
    }
    if db.tagged(b, "rails") {
        return below(Rigid);
    }
    if n == "cocoa" {
        return Some(Rule {
            delta: facing(b, id)?,
            kind: Tag("supports_cocoa"),
        });
    }
    let tag = match n {
        "wither_rose" => "supports_wither_rose",
        "short_dry_grass" | "tall_dry_grass" | "dead_bush" => "supports_dry_vegetation",
        "bamboo" | "bamboo_sapling" => "supports_bamboo",
        "azalea" | "flowering_azalea" => "supports_azalea",
        "mangrove_propagule" => "supports_mangrove_propagule",
        "crimson_roots" => "supports_crimson_roots",
        "warped_roots" => "supports_warped_roots",
        "nether_sprouts" => "supports_nether_sprouts",
        "melon_stem" => "supports_melon_stem",
        "pumpkin_stem" => "supports_pumpkin_stem",
        "nether_wart" => "supports_nether_wart",
        "crimson_fungus" => "supports_crimson_fungus",
        "warped_fungus" => "supports_warped_fungus",
        "wheat" | "carrots" | "potatoes" | "beetroots" | "torchflower_crop" | "pitcher_crop" => {
            "supports_crops"
        }
        "short_grass" | "tall_grass" | "fern" | "large_fern" | "sunflower" | "lilac"
        | "rose_bush" | "peony" | "pink_petals" | "wildflowers" | "red_shrub" | "bush"
        | "firefly_bush" | "pitcher_plant" | "sweet_berry_bush" | "torchflower" => {
            "supports_vegetation"
        }
        _ if db.tagged(b, "small_flowers")
            || n.ends_with("_sapling") && !n.starts_with("potted_") =>
        {
            "supports_vegetation"
        }
        _ => return None,
    };
    below(Tag(tag))
}

fn two_high(b: &Block, id: State) -> bool {
    b.name != "pitcher_crop" || matches!(b.property(id, "age"), Some("3" | "4"))
}

// Most relations are one-way. A complete door, bed or tall plant
// additionally depends on its matching half. The slope of an ascending
// rail also needs a rigid support one cell farther along the run.
fn classify(db: &Registry, id: State) -> [Option<Rule>; 6] {
    use Need::*;
    let mut list = [None; 6];
    let Some(b) = db.block(id) else { return list };
    if matches!(
        b.name.as_str(),
        "glow_lichen" | "sculk_vein" | "resin_clump"
    ) {
        // Every enabled face of a MultifaceBlock must remain attached.
        // This is NOT how a vine survives, which can inherit from above.
        let faces = ["down", "up", "west", "east", "north", "south"];
        for (i, key) in faces.iter().enumerate() {
            if b.property(id, key) == Some("true") {
                list[i] = Some(Rule {
                    delta: AXES[i],
                    kind: Attach,
                });
            }
        }
        if list.iter().all(Option::is_none) {
            list[0] = Some(Rule {
                delta: [0; 3],
                kind: Faceless,
            });
        }
        return list;
    }
    if b.name == "cactus" {
        return AXES.map(|delta| {
            Some(Rule {
                delta,
                kind: match delta {
                    DOWN => Cactus,
                    UP => NonLiquid,
                    _ => Side,
                },
            })
        });
    }
    let primary = rule(db, id);
    let second = if b.name == "big_dripleaf_stem" {
        Some(Rule {
            delta: UP,
            kind: Stem,
        })
    } else if b.property(id, "half") == Some("lower") && two_high(b, id) {
        Some(Rule {
            delta: UP,
            kind: Need::Upper,
        })
    } else if matches!(
        primary,
        Some(Rule {
            kind: Need::Rigid,
            ..
        })
    ) {
        match b.property(id, "shape") {
            Some("ascending_east") => Some(AXES[3]),
            Some("ascending_west") => Some(AXES[2]),
            Some("ascending_south") => Some(AXES[5]),
            Some("ascending_north") => Some(AXES[4]),
            _ => None,
        }
        .map(|delta| Rule {
            delta,
            kind: Need::Rigid,
        })
    } else {
        None
    };
    list[0] = primary;
    list[1] = second;
    list
}

pub(super) fn dependencies(db: &Registry, id: State) -> impl Iterator<Item = Rule> {
    classify(db, id).into_iter().flatten()
}

// Only complete, mutually dependent neighbours constrain packet and
// region cuts. Use both the old and new topology when moving a link.
pub(crate) fn partners(db: &Registry, grid: &Grid, i: usize) -> [Option<usize>; 2] {
    let id = grid.ids[i];
    let Some(b) = db.block(id) else {
        return [None; 2];
    };
    if matches!(b.name.as_str(), "big_dripleaf" | "big_dripleaf_stem") {
        let linked = |d: Pos| {
            let j = grid.index(shift(grid.pos(i), d))?;
            let n = db.block(grid.ids[j])?.name.as_str();
            let valid = if d == DOWN {
                n == "big_dripleaf_stem"
            } else {
                b.name == "big_dripleaf_stem" && matches!(n, "big_dripleaf_stem" | "big_dripleaf")
            };
            valid.then_some(j)
        };
        return [linked(DOWN), linked(UP)];
    }
    let pair = || {
        let link = match b.property(id, "half") {
            Some("lower") if two_high(b, id) => Rule {
                delta: UP,
                kind: Need::Upper,
            },
            Some("upper") => Rule {
                delta: DOWN,
                kind: Need::Lower,
            },
            _ if b.name.ends_with("_bed") => rule(db, id)?,
            _ => return None,
        };
        let other = grid.index(link.provider(grid.pos(i)))?;
        (link.check(db, id, grid.ids[other]) == Some(true)).then_some(other)
    };
    [pair(), None]
}

impl Rule {
    pub fn check(self, db: &Registry, id: State, under: State) -> Option<bool> {
        let b = db.block(under)?;
        if b.air() {
            return Some(matches!(
                self.kind,
                Need::NonLiquid
                    | Need::Side
                    | Need::Path
                    | Need::Farmland
                    | Need::Air
                    | Need::NotChorus
            ));
        }
        let current = db.block(id)?;
        let properties = b.features(under);
        let face_test = |kind| properties.sturdy(self.delta.map(|v| -v), kind);
        Some(match self.kind {
            Need::Tag(tag) => db.supports(b, tag)?,
            Need::Any => true,
            Need::Lower | Need::Upper => {
                let half = if matches!(self.kind, Need::Lower) {
                    "lower"
                } else {
                    "upper"
                };
                current.start == b.start
                    && b.property(under, "half") == Some(half)
                    && ["facing", "hinge", "powered", "open", "age"]
                        .iter()
                        .all(|key| current.property(id, key) == b.property(under, key))
            }
            Need::Bed => {
                current.start == b.start
                    && b.property(under, "part") != current.property(id, "part")
                    && facing(b, under) == facing(current, id)
            }
            Need::Fall => !properties.falling_passes(),
            Need::Solid => properties.solid(),
            Need::Rigid => properties.sturdy(UP, Support::Rigid)?,
            Need::Plate => face_test(Support::Rigid)? || face_test(Support::Center)?,
            Need::Faceless => false,
            Need::Side => {
                !properties.solid()
                    && !matches!(db.medium(under)?.fluid(), Some("lava" | "flowing_lava"))
            }
            Need::NonLiquid => !db.medium(under)?.liquid(),
            Need::Air => false,
            Need::Vine => {
                b.name == "vine"
                    && ["north", "east", "south", "west"].iter().any(|side| {
                        current.property(id, side) == Some("true")
                            && b.property(under, side) == Some("true")
                    })
            }
            Need::SupportPost | Need::Cantilever => {
                let below = matches!(self.kind, Need::SupportPost);
                if b.name == "scaffolding" {
                    b.property(under, "distance")?.parse::<u8>().ok()? < if below { 7 } else { 6 }
                } else {
                    below && face_test(Support::Full)?
                }
            }
            Need::Lily => {
                db.medium(under)?.fluid() == Some("water") || db.supports(b, "supports_lily_pad")?
            }
            Need::Mushroom => {
                let tag = if db.protocol >= 775 {
                    "overrides_mushroom_light_requirement"
                } else {
                    "mushroom_grow_block"
                };
                if db.supports(b, tag)? {
                    true
                } else if !db.medium(under)?.opaque()? {
                    false
                } else {
                    return None;
                } // Ambient light and sky brightness needed.
            }
            Need::Cane => b.name == "sugar_cane",
            Need::Water => {
                matches!(db.medium(under)?.fluid(), Some("water" | "flowing_water"))
                    || db.supports(b, "supports_sugar_cane_adjacently")?
            }
            Need::Branch => b.name == "chorus_plant" || db.supports(b, "supports_chorus_plant")?,
            Need::Chorus => b.name == "chorus_plant",
            Need::NotChorus => b.name != "chorus_plant",
            Need::Path => !properties.solid() || b.name.ends_with("_fence_gate"),
            Need::Farmland if db.protocol < 775 => {
                !properties.solid() || b.name.ends_with("_fence_gate") || b.name == "moving_piston"
            }
            Need::Farmland => !properties.solid() || db.supports(b, "maintains_farmland")?,
            Need::Cactus => b.name == "cactus" || db.supports(b, "supports_cactus")?,
            Need::Flower => {
                face_test(Support::Center)? || db.supports(b, "support_override_cactus_flower")?
            }
            Need::Stem => matches!(b.name.as_str(), "big_dripleaf" | "big_dripleaf_stem"),
            Need::Dripleaf => {
                b.name == "big_dripleaf_stem"
                    || current.name == "big_dripleaf" && b.name == "big_dripleaf"
                    || db.supports(b, "supports_big_dripleaf")?
            }
            Need::SmallLeaf => {
                db.supports(b, "supports_small_dripleaf")?
                    || current.property(id, "waterlogged") == Some("true")
                        && db.supports(b, "supports_vegetation")?
            }
            Need::Pickle => {
                if face_test(Support::Full)? {
                    return Some(true);
                }
                let height = db.collision(under)?.iter().map(|b| b[4]).max().unwrap_or(0);
                if height > 32 {
                    return None;
                }
                height == 32
            }
            Need::Spire => {
                current.start == b.start
                    && current.property(id, "vertical_direction")
                        == b.property(under, "vertical_direction")
                    || face_test(Support::Full)?
            }
            Need::Growing => {
                current.name.trim_end_matches("_plant") == b.name.trim_end_matches("_plant")
                    || face_test(Support::Full)?
            }
            Need::Attach | Need::Moss => {
                matches!(self.kind, Need::Moss) && b.name == "pale_hanging_moss"
                    || face_test(Support::Full)?
                    || crate::registry::sealed(db.collision(under)?, &[], self.delta)
            }
            Need::Snow => {
                !db.tagged(b, "cannot_support_snow_layer")
                    && (db.tagged(b, "support_override_snow_layer")
                        || b.name == "snow" && b.property(under, "layers") == Some("8")
                        || crate::registry::sealed(db.collision(under)?, &[], self.delta))
            }
            Need::Center if self.delta == UP && db.tagged(b, "unstable_bottom_center") => false,
            Need::Full => face_test(Support::Full)?,
            Need::Center => face_test(Support::Center)?,
        })
    }
}

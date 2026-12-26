use super::{Catalog, Focus, area, at, mark, player, point, reference, size, timeout, vector};
use crate::config::Config;
use serde_json::{Value, json};

// Advertise only sources the operator and the selected focus make
// available. Both tools share the layer language. Live extensions and
// simulated fill boxes are explicit survey operations.
pub(super) fn scene_sources(config: &Config, props: &mut Value, survey: bool) {
    let mut sources = Vec::new();
    if survey && config.focus != Focus::Design {
        sources.push(json!({"type": "boolean"}));
    }
    let file = config.schematics.can_load();
    if file {
        sources.push(json!({"type": "string", "description": "Granted schematic name."}));
    }
    if config.focus != Focus::Play {
        let mut layer = json!({
            "ref": {"type": "string", "maxLength": 64},
            "origin": {"$ref": "#/properties/origin"},
            "transparentAir": {"type": "boolean"},
            "overlay": {"type": "boolean", "description": "Replace authored cells. Check known base."}
        });
        if file {
            layer["name"] = json!({"type": "string"});
        }
        sources.push(json!({
            "type": "array",
            "minItems": 1,
            "maxItems": 64,
            "items": {"type": "object", "properties": layer, "additionalProperties": false}
        }));
        if survey {
            sources.push(json!({
                "type": "object",
                "properties": {"fill": {"type": "string"}},
                "required": ["fill"],
                "additionalProperties": false,
                "description": "Uniform box at origin + size."
            }));
        }
    }
    props["scene"] = match sources.len() {
        0 => return,
        1 => sources.remove(0),
        _ => json!({"anyOf": sources}),
    };
}

impl Catalog<'_> {
    pub(super) fn path(&mut self) {
        let c = self.config;
        let player = player(c);
        let timeout = timeout();
        self.add(
            "mc_path",
            if c.focus == Focus::Play {
                "Dry path to feet XYZ. Fractional Y pins surface. goto ≤96 waypoints, ≤600 ticks."
            } else if c.focus == Focus::Design {
                "Dry path on ref. Feet XYZ or cell mark. For 1-16 goals at once, use an array (summary default). bridge minimizes missing floor then steps at one level."
            } else {
                "Dry path to feet XYZ or {ref,mark}. Fractional Y pins surface. With ref+from, analyse frozen geometry instead. Accepts cell marks or up to 16 goals (summary default). bridge minimizes missing floor then steps on one level."
            },
            true,
            json!({
                "player": player,
                "waitMs": timeout,
                "ref": {"type": "string"},
                "from": {
                    "anyOf": [
                        {"type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "number"}},
                        {
                            "type": "object",
                            "properties": {"ref": {"type": "string"}, "mark": {"type": "string"}},
                            "additionalProperties": false,
                            "required": ["ref", "mark"]
                        },
                        {"type": "string"}
                    ]
                },
                "at": {
                    "anyOf": [
                        {"$ref": "#/properties/from"},
                        {"type": "array", "minItems": 1, "maxItems": 16, "items": {"$ref": "#/properties/from"}}
                    ]
                },
                "bridge": {"type": "boolean"},
                "summary": {
                    "enum": [true, false, "route"],
                    "description": "route suggests short goto legs via mc_scenario on a frozen walk."
                },
                "radius": {"type": "integer", "minimum": 0, "maximum": 4}
            }),
            if c.focus == Focus::Design {
                &["player", "ref", "from", "at"]
            } else {
                &["player", "at"]
            },
        );
    }

    pub(super) fn registry(&mut self) {
        let c = self.config;
        let player = player(c);
        let offset = json!({"type": "integer", "minimum": 0});
        let rgb = json!({
            "type": "array",
            "minItems": 3,
            "maxItems": 3,
            "items": {"type": "integer", "minimum": 0, "maximum": 255}
        });
        self.add(
            "mc_registry",
            match c.focus {
                Focus::Play => {
                    "Substring search. Exact block gives states. player for recipes."
                }
                Focus::Design => {
                    "Search. Exact block gives states and buildability. Oklab palette. expanded adds estimates. toColor gradient, familyCost penalizes switches ×100. preview for swatches."
                }
                Focus::All => {
                    "Search. Exact block gives states and buildability. player for unlocked recipes. Oklab palette. expanded adds estimates. toColor gradient, familyCost penalizes switches ×100. preview for swatches."
                }
            },
            true,
            json!({
                "kind": {
                    "type": "string",
                    "enum": ["block", "item", "entity", "menu", "sound", "particle", "recipe", "palette"]
                },
                "player": player,
                "query": {"type": "string", "maxLength": 128},
                "offset": offset,
                "face": {"enum": ["top", "side", "bottom"], "type": "string"},
                "expanded": {"type": "boolean"},
                "details": {"type": "boolean"},
                "preview": {"type": "boolean"},
                "form": {"type": "string"},
                "distinct": {"enum":["color","family"],"type":"string","description":"Nearest match per group. Single color only."},
                "families": {"type": "array", "maxItems": 16, "items": {"type": "string"}},
                "noise": {"type": "array", "minItems": 2, "maxItems": 2, "items": {"type": "number"}},
                "familyCost": {"type": "number", "minimum": 0, "maximum": 100},
                "color": rgb,
                "toColor": {"$ref": "#/properties/color"},
                "steps": {"type": "integer", "minimum": 2, "maximum": 32},
                "limit": {"type": "integer", "minimum": 1, "maximum": 64}
            }),
            &[],
        );
    }

    pub(super) fn world(&mut self) {
        let c = self.config;
        let player = player(c);
        let at = at();
        let timeout = timeout();
        let reference = reference();
        let point = point();
        let offset = json!({"type": "integer", "minimum": 0});
        let limit = json!({"type": "integer", "minimum": 1, "maximum": 128});
        let mut scene_size = size();
        scene_size["items"]["maximum"] = crate::scene::SPAN.into();
        self.add(
            "mc_survey",
            if c.focus == Focus::Design {
                "Read ref or compose scene up to 4M cells. Gaps unknown unless assumeAir. Page by ref and next. Runs XZY. light predicts at points."
            } else if c.focus == Focus::Play {
                "Points or box (min XYZ, 65536). scene true for live 4M (ref extends). Page via ref + next. Runs XZY. light predicts at points."
            } else {
                "Points or box (min XYZ, 65536 cells). scene (4M) true for live (ref extends) or use layers. Gaps unknown unless detached assumeAir. Page by ref and next. Runs XZY. light predicts at points."
            },
            true,
            json!({
                "player": player,
                "origin": at,
                "size": scene_size,
                "ref": reference,
                "assumeAir": {"type": "boolean"},
                "waitMs": timeout,
                "points": {"type": "array", "items": point, "maxItems": 128},
                "format": {
                    "type": "string",
                    "enum": [
                        "palette",
                        "materials",
                        "orientation",
                        "runs",
                        "heights",
                        "support",
                        "components",
                        "marks",
                        "light",
                        "brief"
                    ]
                },
                "find": {"type": "string"},
                "pattern": {
                    "type": "object",
                    "description": "Instead of format, locate a detached part in four turns. at maps local zero. errors allows differences.",
                    "properties": {
                        "ref": reference,
                        "errors": {"type": "integer", "minimum": 0, "maximum": 1024},
                        "mirror": {"type": "boolean"}
                    },
                    "required": ["ref"],
                    "additionalProperties": false
                },
                "offset": offset,
                "limit": limit
            }),
            &["player"],
        );
        self.add(
            "mc_compare",
            if c.focus == Focus::Design {
                "Compare ref to against. targetsOnly checks authored cells. Unknown prevents equality."
            } else if c.focus == Focus::Play {
                "Compare ref to reader (default self). waitMs awaits live equality. Unknown blocks proof. Page via against + same reader."
            } else {
                "Compare ref to reader (default self). waitMs for live equality, targetsOnly for model footprint. Unknown prevents equality. Page with returned against and same reader."
            },
            true,
            json!({
                "player": player,
                "ref": reference,
                "against": reference,
                "reader": {"$ref": "#/properties/player"},
                "waitMs": timeout,
                "targetsOnly": {"type": "boolean"},
                "progress": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": c.players.len(),
                    "items": {"$ref": "#/properties/player"},
                    "uniqueItems": true,
                    "description": "Check changed cells between two refs on these connected readers."
                },
                "partition": {
                    "enum": [true, false, "batch"],
                    "description": "Plan mc_model patches. true for single packets or batch for grouped commits."
                },
                "visits": {
                    "description": "Group regions by Studio reach. true for common floors or supply candidate feet.",
                    "anyOf": [{"type": "boolean"}, {"type": "array", "items": at, "minItems": 1, "maxItems": 64}]
                },
                "offset": offset,
                "limit": limit
            }),
            if c.focus == Focus::Design {
                &["player", "ref", "against"]
            } else {
                &["player", "ref"]
            },
        );
    }

    pub(super) fn view(&mut self) {
        let c = self.config;
        let player = player(c);
        let at = at();
        let size = size();
        let reference = reference();
        let mark = mark();
        let area = area();
        let vector = vector();
        let coverage_area = json!({"anyOf": [mark, area]});
        self.add(
            "mc_view",
            if c.focus == Focus::Design {
                "Schematic slices x/y/z, iso [yaw,pitch] or auto, camera eye+focus or shots. Inclusive coverage boxes and picks [u,v] from top left default to data only."
            } else if c.focus == Focus::Play {
                "Schematic. Slice x/y/z. Camera pose or eye+focus. Picks [u,v] from top left imply data. Entities/slots live."
            } else {
                "Schematic slices x/y/z, iso [yaw,pitch] or auto, camera player/eye+focus/shots. Inclusive coverage boxes and picks [u,v] from top left default to data only. Entities/slots require live."
            },
            true,
            json!({
                "player": player,
                "ref": reference,
                "origin": at,
                "size": size,
                "mode": {"type": "string", "enum": ["map", "height", "slice", "iso", "camera", "entities", "slots"]},
                "marksFrom": {"type": "string", "description": "Resolve marks in this ref."},
                "walk": {
                    "type": "object",
                    "properties": {
                        "from": {"anyOf": [mark, {"$ref": "#/properties/eye"}]},
                        "to": {"$ref": "#/properties/walk/properties/from"},
                        "lookAt": {"$ref": "#/properties/walk/properties/from"}
                    },
                    "required": ["from", "to"],
                    "additionalProperties": false,
                    "description": "Camera on a frozen footpath. One target. Follow heading or lookAt. Width 96..512."
                },
                "materials": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 16,
                    "description": "Top first-hit materials and swatch sources. Defaults to data."
                },
                "extract": {
                    "type": "object",
                    "properties": {
                        "rect": {"type": "array", "minItems": 2, "maxItems": 2, "items": {"$ref": "#/properties/pick"}},
                        "polygon": {"type": "array", "minItems": 3, "maxItems": 64, "items": {"$ref": "#/properties/pick"}},
                        "minFill": {"type": "integer", "minimum": 1, "maximum": 100},
                        "minShots": {"type": "integer", "minimum": 1, "maximum": 8},
                        "protectFrom": {"type": "array", "minItems": 2, "maxItems": 2, "items": {"$ref": "#/properties/eye"}},
                        "protectLast": {"type": "integer", "minimum": 0, "maximum": 7},
                        "minPixels": {"type": "integer", "minimum": 1, "maximum": 1048576}
                    },
                    "additionalProperties": false,
                    "description": "Detach opaque coverage[0] hits per tile. Clip by rect [lo,hi), even-odd polygon, minFill % of visible cell. Veto other areas, final protectLast views and protectFrom eye box."
                },
                "uncover": {
                    "type": "object",
                    "properties": {
                        "max": {"type": "integer", "minimum": 1, "maximum": 8},
                        "within": {"$ref": "#/properties/coverage/items"},
                        "variants": {
                            "type": "array",
                            "maxItems": 4,
                            "uniqueItems": true,
                            "items": {"type": "string", "maxLength": 256}
                        }
                    },
                    "required": ["max"],
                    "additionalProperties": false,
                    "description": "Expose coverage[0] across shots or walk. Compare ≤max cuts and optional smaller replacement states. Protect other targets."
                },
                "before": {"type": "string", "description": "Same bounds ref for per-pixel first-hit changes."},
                "coverage": {
                    "type": "array",
                    "maxItems": 12,
                    "items": {
                        "anyOf": [
                            coverage_area,
                            {
                                "type": "object",
                                "required": ["only"],
                                "additionalProperties": false,
                                "properties": {
                                    "area": {"$ref": "#/properties/coverage/items/anyOf/0"},
                                    "only": {
                                        "type": "array",
                                        "minItems": 1,
                                        "maxItems": 32,
                                        "items": {"type": "string"},
                                        "description": "Exact surface states or name[prop=value,*]."
                                    }
                                }
                            }
                        ]
                    }
                },
                "picks": {"type": "array", "maxItems": 32, "items": {"$ref": "#/properties/pick"}},
                "fit": {"type": "boolean", "description": "Frame iso on contents including unknown and before."},
                "angle": {
                    "anyOf": [
                        {"type": "string", "enum": ["auto"]},
                        {"type": "array", "minItems": 2, "maxItems": 2, "items": {"type": "number"}}
                    ]
                },
                "image": {
                    "enum": [false, true, "visibility", "changes"],
                    "description": "Visibility for one target. Changes with before and at most one target."
                },
                "studioLight": {"enum": [false, true, "night"]},
                "glass": {"type": "boolean", "description": "Show through glass. First hits stay physical."},
                "cutouts": {"type": "boolean", "description": "Illustrative leaves and grates. Adds opticalPixels."},
                "samples": {"enum": [1, 4], "description": "Antialias PNG only."},
                "contrast": {
                    "type": "boolean",
                    "description": "Coverage components and outline color difference on known surfaces."
                },
                "occlusion": {"type": "boolean", "description": "Isolate each coverage box to count obscured pixels."},
                "blockers": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 16,
                    "description": "First blockers [pos,state,pixels,gainIfRemoved,uncertain]. Implies occlusion."
                },
                "shots": {
                    "type": "array",
                    "maxItems": 8,
                    "items": {
                        "anyOf": [
                            mark,
                            {
                                "type": "object",
                                "required": ["eye", "focus"],
                                "additionalProperties": false,
                                "properties": {
                                    "eye": {"$ref": "#/properties/eye"},
                                    "focus": {"$ref": "#/properties/eye"},
                                    "fov": {"$ref": "#/properties/fov"}
                                }
                            }
                        ]
                    }
                },
                "x": {"type": "integer"},
                "y": {"type": "integer"},
                "z": {"type": "integer"},
                "width": {
                    "type": "integer",
                    "minimum": 96,
                    "maximum": 1024,
                    "description": "Above 512 only for camera or iso."
                },
                "eye": vector,
                "focus": {"$ref": "#/properties/eye"},
                "fov": {"type": "number", "minimum": 20, "maximum": 115},
                "pick": {
                    "type": "array",
                    "minItems": 2,
                    "maxItems": 2,
                    "items": {"type": "number", "minimum": 0, "maximum": 1}
                }
            }),
            &["player"],
        );
    }
}

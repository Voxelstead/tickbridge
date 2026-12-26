use super::{Catalog, Focus, area, at, id, mark, player, point, reference, size, timeout, vector};
use serde_json::json;

impl Catalog<'_> {
    pub(super) fn design(&mut self) {
        let c = self.config;
        let player = player(c);
        let id = id();
        let at = at();
        let timeout = timeout();
        let size = size();
        let reference = reference();
        let point = point();
        let mark = mark();
        let area = area();
        let vector = vector();
        let shot = json!({
            "type": "object",
            "required": ["eye", "focus"],
            "additionalProperties": false,
            "properties": {"eye": vector, "focus": vector, "fov": {"type": "number", "minimum": 20, "maximum": 115}}
        });
        let pieces = json!({
            "type": "array",
            "minItems": 1,
            "maxItems": 128,
            "items": {
                "type": "object",
                "required": ["block"],
                "anyOf": [{"required": ["from"]}, {"required": ["net"]}, {"required": ["rings"]}],
                "additionalProperties": false,
                "properties": {
                    "block": {
                        "anyOf": [
                            {"type": "string", "maxLength": 256},
                            {"type": "array", "minItems": 2, "maxItems": 32, "items": {"type": "string", "maxLength": 256}}
                        ]
                    },
                    "axis": {"type": "string", "enum": ["x", "y", "z"]},
                    "from": point,
                    "to": point,
                    "only": {
                        "type": "array",
                        "maxItems": 32,
                        "items": {"type": "string"},
                        "description": "State or name[prop=value,*]. block name[*] keeps properties. block omit unselects."
                    },
                    "exposed": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 6,
                        "items": {"type": "string", "enum": ["up", "down", "north", "east", "south", "west"]},
                        "description": "Non-air beside known air on any selected side."
                    },
                    "patch": {
                        "type": "object",
                        "required": ["seed", "size"],
                        "additionalProperties": false,
                        "properties": {
                            "weights": {
                                "type": "array",
                                "minItems": 2,
                                "maxItems": 32,
                                "items": {"type": "integer", "minimum": 1, "maximum": 65535}
                            },
                            "erode": {
                                "type": "number",
                                "minimum": 0,
                                "maximum": 16,
                                "description": "Loft rim erosion in blocks."
                            },
                            "spread": {"type": "number", "minimum": 0, "maximum": 32},
                            "seed": {"type": "integer", "minimum": 0},
                            "size": {"type": "integer", "minimum": 1, "maximum": 64}
                        },
                        "description": "Noise via palette weights or gradient spread in steps."
                    },
                    "shape": {
                        "type": "string",
                        "enum": ["box", "shell", "line", "ellipsoid", "cylinder", "sweep", "sheet", "loft"]
                    },
                    "up": {
                        "type": "array",
                        "minItems": 3,
                        "maxItems": 3,
                        "items": {"type": "number"},
                        "description": "Free loft. Initial radius 2 direction. Omit axis."
                    },
                    "rings": {
                        "type": "array",
                        "minItems": 2,
                        "maxItems": 16,
                        "items": {"type": "array", "minItems": 5, "maxItems": 5, "items": {"type": "number"}},
                        "description": "Loft [x,y,z,r1,r2] in ascending axis planes (radii in XYZ order) or free path with up."
                    },
                    "net": {
                        "type": "array",
                        "minItems": 2,
                        "maxItems": 4,
                        "items": {"type": "array", "minItems": 2, "maxItems": 4, "items": point},
                        "description": "Sheet rectangular Bézier net replaces from/to."
                    },
                    "connected": {
                        "type": "boolean",
                        "description": "Face-connected line or sweep spine (default on for sweep)."
                    },
                    "via": {"type": "array", "maxItems": 2, "items": point, "description": "Sweep Bézier controls."},
                    "radii": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 16,
                        "items": {"type": "number", "minimum": 0, "maximum": 32}
                    },
                    "scale": {
                        "type": "array",
                        "minItems": 3,
                        "maxItems": 3,
                        "items": {"type": "number", "minimum": 0.125, "maximum": 8}
                    },
                    "clip": {"type": "boolean"}
                }
            }
        });
        self.add(
            "mc_model",
            if c.focus == Focus::Design {
                "Detached box, template or scene ref (read-only draft). Replace, stamp, paint, mirror X, rotate clockwise. Pivot lands at at. Inclusive local pieces use name[prop=value] or gradient along axis. keep for 1h. library=list or ref releases."
            } else {
                "Survey ref, box, template or scene ref (read-only draft). live for diff and Studio. Replace, stamp, paint, mirror X, rotate clockwise. Pivot lands at at (local for stamps). Inclusive local pieces use name[prop=value] or gradient along axis (y). keep detached 1h. library=list or ref releases."
            },
            true,
            json!({
                "player": player,
                "origin": at,
                "size": size,
                "ref": reference,
                "live": {"type": "boolean"},
                "waitMs": timeout,
                "summary": {"type": "boolean", "description": "Omit palette, include known delta digest."},
                "library": reference,
                "keep": {"type": "boolean"},
                "marks": {
                    "type": "object",
                    "description": "Local named cells, inclusive boxes or shots. Stamp as prefixes names.",
                    "maxProperties": 64,
                    "additionalProperties": {"anyOf": [point, area, shot]}
                },
                "patch": {
                    "type": "object",
                    "description": "With live, stage reviewed differences inside box. Requires current=from or to.",
                    "properties": {"from": reference, "to": reference, "remove": {"type": "boolean"}},
                    "required": ["from", "to"],
                    "additionalProperties": false
                },
                "refit": {
                    "type": "object",
                    "description": "Preview two detached parts at matching poses on ref. Keep local variants. Returns scene.",
                    "properties": {
                        "from": reference,
                        "to": reference,
                        "errors": {"type": "integer", "minimum": 0, "maximum": 1024},
                        "poses": {
                            "type": "array",
                            "minItems": 1,
                            "maxItems": 64,
                            "items": {
                                "type": "object",
                                "properties": {
                                    "at": point,
                                    "rotate": {"enum": [0, 90, 180, 270]},
                                    "mirror": {"type": "boolean"}
                                },
                                "required": ["at"],
                                "additionalProperties": false
                            }
                        }
                    },
                    "required": ["from", "to", "poses"],
                    "additionalProperties": false
                },
                "extract": {
                    "type": "object",
                    "description": "Detach geometry from known ref or crop.",
                    "properties": {"ref": reference, "includeAir": {"type": "boolean"}},
                    "required": ["ref"],
                    "additionalProperties": false
                },
                "template": {
                    "type": "object",
                    "required": ["ref", "at"],
                    "additionalProperties": false,
                    "properties": {
                        "ref": reference,
                        "at": point,
                        "pivot": {"anyOf": [point, mark]},
                        "as": mark,
                        "rotate": {"type": "integer", "enum": [0, 90, 180, 270]},
                        "mirror": {"type": "boolean"},
                        "replace": {
                            "type": "array",
                            "maxItems": 32,
                            "items": {
                                "type": "array",
                                "minItems": 2,
                                "maxItems": 2,
                                "items": {"type": "string", "maxLength": 256}
                            }
                        }
                    }
                },
                "stamps": {"type": "array", "maxItems": 32, "items": {"$ref": "#/properties/template"}},
                "pieces": pieces
            }),
            &["player"],
        );
        if c.schematics.enabled() {
            let save = !c.schematics.write.is_empty();
            let load = c.schematics.can_load();
            let mut keys = json!({
                "player": player,
                "requestId": id,
                "op": {"type": "string", "enum": c.schematics.ops()},
                "name": {"type": "string"},
                "ref": reference,
                "component": {"type": "boolean"}
            });
            if save {
                keys["offset"] = at.clone();
            }
            if load {
                keys["origin"] = at.clone();
                keys["live"] = json!({"type": "boolean"});
                keys["waitMs"] = timeout.clone();
                keys["summary"] = json!({"type": "boolean"});
                keys["keep"] = json!({"type": "boolean"});
                keys["includeAir"] = json!({"type": "boolean"});
            }
            self.add(
                "mc_schematic",
                if !load {
                    "Save ref as Sponge v3. Names in mc_status. component preserves detached marks and footprint. No overwrite."
                } else if c.focus == Focus::Design {
                    "Detached Sponge v3. Names in mc_status. includeAir to target air. component preserves marks and footprint."
                } else {
                    "Sponge v3 names in mc_status. Load detached, onto survey ref or live+origin. includeAir to target air. component preserves detached marks and footprint."
                },
                !save,
                keys,
                if load {
                    &["player", "requestId", "op", "name"]
                } else {
                    &["player", "requestId", "op", "name", "ref"]
                },
            );
        }
        if c.studio() {
            let mut keys = json!({
                "player": player,
                "ref": reference,
                "op": {"type": "string", "enum": ["apply", "undo"]},
                "requestId": id,
                "marker": {"type": "object"}
            });
            let mut desc = "Apply a reviewed survey model into air or undo the last placement. Requires loaded cells. Reconcile on timeout.";
            if c.players.len() > 1 || c.revisions() {
                keys["waitMs"] = timeout.clone();
            }
            if c.players.len() > 1 {
                keys["reader"] = json!({
                    "$ref": "#/properties/player",
                    "description": "Second client verifies the full model after apply or revise."
                });
            }
            if c.revisions() {
                keys["op"]["enum"] = json!(["apply", "undo", "revise", "audit"]);
                keys["checkOnly"] = json!({"type": "boolean"});
                keys["strict"] = json!({"type": "boolean"});
                keys["batch"] = json!({"type": "boolean"});
                keys["patch"] = json!({
                    "type": "object",
                    "properties": {"to": reference, "origin": at, "size": size, "remove": {"type": "boolean"}},
                    "required": ["to", "origin", "size"],
                    "additionalProperties": false,
                    "description": "Direct from mc_compare. ref is old, to is new. Requires deltaSha256 and exact live preimage. Strict on write. Undo by returned ref."
                });
                keys["deltaSha256"] = json!({"type": "string", "pattern": "^[a-f0-9]{64}$"});
                desc = "Apply into air or revise own cells from a reviewed live model. checkOnly preflights. strict checks installed supports. batch allows multiple separately committed parts. audit verifies state and support. Undo by undoRef or ref (edits field, fresh marker after reconnect). Reconcile on timeout.";
            }
            self.add(
                "mc_construct",
                desc,
                false,
                keys,
                &["player", "ref", "op", "requestId"],
            );
        }
    }
}

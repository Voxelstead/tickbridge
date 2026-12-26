use super::{Catalog, Focus, at, id, player, timeout};
use serde_json::json;

impl Catalog<'_> {
    pub(super) fn game(&mut self) {
        let c = self.config;
        let player = player(c);
        let roster = if c.players.len() > 1 {
            json!({
                "anyOf": [
                    player,
                    {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": c.players.len(),
                        "uniqueItems": true,
                        "items": {"$ref": "#/properties/player/anyOf/0"}
                    }
                ]
            })
        } else {
            player.clone()
        };
        let motion_samples = json!({"type":"integer","minimum":2,"maximum":crate::motion::trace::LIMIT,"description":"With motion, bound sent steps and any Paper positions per path. 160 for raw."});
        let items = json!({"type": "array", "minItems": 1, "maxItems": 8, "uniqueItems": true, "items": {"type": "string"}});
        let id = id();
        let at = at();
        let timeout = timeout();
        let mut predicates = String::from(
            "op + keys. inventory item,count,atLeast?,closed? (storage) \
             | block at,expected (name or lever[powered=true,*]) \
             | loaded at \
             | position at,radius? \
             | menu item,slot?,count?,title?,display?,model?,lore? (unique, exact) \
             | slot slot,item,count? \
             | cursor item,count? \
             | offer index,base,result \
             | closed \
             | health min,max? \
             | dimension name \
             | next_world name? \
             | entity name,radius? \
             | message contains,session,after \
             | event kind,session,after \
             | response contains \
             | ticks count (client).",
        );
        if c.observer {
            predicates.push_str(
                " Server ticks via source=paper. paper_position at (XYZ),radius? \
                 | paper_block at,expected,sync? \
                 | paper_inventory item,count,atLeast?,closed?,sync? (sync also checks client) \
                 | paper_slot slot(5-45 or cursor),item,count?,enchantments? (exact namespaced map, both) \
                 | paper_held item,slot? \
                 | paper_plugin plugin,enabled? \
                 | paper_event action,target?,cancelled?,followUp? (attack/damage next tick),since? (paperMarker or pre-action/first read) \
                 | paper_all checks (2-8, same snapshot)."
            );
        }
        let expect = json!({"type": "object", "required": ["op"], "description": predicates});
        let ops = [
            (
                c.granted("move"),
                if c.focus == Focus::Play {
                    "walk direction(forward/back/left/right),ms(50-3000) | goto at,radius? | jump | look at,face? | respawn"
                } else {
                    "walk direction(forward/back/left/right),ms(50-3000) | goto at(XYZ or {ref,mark}),radius? | jump | look at,face? | respawn"
                },
            ),
            (c.granted("chat"), "chat text"),
            (!c.commands.is_empty(), "command text"),
            (
                c.granted("inventory"),
                "hotbar slot(0-8) or unique item | click ref,slot,expected,button?(left/right/shift_left) | close ref | trade ref,index",
            ),
            (
                c.granted("interact"),
                "use expected | activate at,expected | interact expected,entityId?,uuid?",
            ),
            (
                c.granted("build"),
                "dig at,expected (ms in survival) | place at,item,against?",
            ),
            (c.granted("combat"), "attack expected,entityId?,uuid?"),
            (
                c.granted("craft"),
                "recipe ref plus id or unique item (prefill)",
            ),
        ]
        .into_iter()
        .filter_map(|(enabled, s)| enabled.then_some(s))
        .collect::<Vec<_>>();
        let aim = if c.granted("build") || c.granted("interact") {
            if c.granted("move") {
                " aim visible face, current crosshair, auto turn or edge (side placement). Default accepts visible anchor."
            } else {
                " aim visible face or current crosshair. Default accepts visible anchor."
            }
        } else {
            ""
        };
        let action = json!({
            "type": "object",
            "required": ["op"],
            "description": format!("op + keys: {}. at=[x,y,z].{aim}", ops.join(" | "))
        });
        if c.lab.is_some() {
            let mut control = json!({"op": {"type": "string", "enum": ["start", "stop", "restart"]}, "requestId": id});
            if c.revisions() {
                control["keepEdits"] = json!({
                    "type": "boolean",
                    "description": "Planned restart only. Transfer unexpired Studio history in this run. Recheck after joining."
                });
            }
            self.add(
                "mc_lab",
                "Prepared Paper. Restart keeps worlds, drops players.",
                false,
                control,
                &["op", "requestId"],
            );
            self.add(
                "mc_logs",
                "Untrusted logs. Wait after cursor. warn includes errors. diagnose groups causes, frames and jar hashes.",
                true,
                json!({
                    "after": {"type": "integer", "minimum": 0},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 64},
                    "waitMs": {"type": "integer", "minimum": 0, "maximum": 30000},
                    "level": {"type": "string", "enum": ["all", "warn", "error"]},
                    "contains": {"type": "string", "maxLength": 128},
                    "diagnose": {"type": "boolean"}
                }),
                &[],
            );
        }
        self.add(
            "mc_session",
            "Player connection. Fresh requestId per change.",
            false,
            json!({"player": player, "requestId": id, "op": {"type": "string", "enum": ["join", "leave"]}}),
            &["player", "op", "requestId"],
        );
        let mut fields = vec![
            "position",
            "inventory",
            "menu",
            "health",
            "entities",
            "metrics",
            "sync",
            "world",
            "hud",
            "motion",
            "aim",
        ];
        if c.revisions() {
            fields.push("edits");
        }
        self.add(
            "mc_observe",
            if c.revisions(){
                "Client. sync checks inventory/corrections. items counts storage. aimAt proposes hits, aimFace restricts. Page entities or edits separately."
            }else{
                "Client. sync checks inventory/corrections. items counts storage. aimAt proposes hits, aimFace restricts. Page entities via next."
            },
            true,
            json!({
                "player": roster,
                "items": items,
                "motionSamples": motion_samples,
                "fields": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 8,
                    "uniqueItems": true,
                    "items": {"type": "string", "enum": fields}
                },
                "aimAt": at,
                "aimFace": {"type": "string", "enum": ["up", "down", "north", "south", "west", "east"]},
                "entity": {"type": "string"},
                "radius": {"type": "number", "minimum": 0.1, "maximum": 128},
                "offset": {"type": "integer", "minimum": 0, "maximum": 2048},
                "limit": {"type": "integer", "minimum": 1, "maximum": 64},
                "slots": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 8,
                    "uniqueItems": true,
                    "items": {"type": "integer", "minimum": 0, "maximum": 255}
                }
            }),
            &["player"],
        );
        self.add(
            "mc_events",
            "After cursor. Filter chat, sound, motion etc. Resync on gap.",
            true,
            json!({
                "player": player,
                "after": {"type": "integer", "minimum": 0},
                "session": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 64},
                "kinds": {"type": "array", "minItems": 1, "maxItems": 16, "items": {"type": "string"}}
            }),
            &["player"],
        );
        self.add(
            "mc_wait",
            "Await condition without acting.",
            true,
            json!({"player": player, "expect": expect, "timeoutMs": timeout}),
            &["player", "expect"],
        );
        if !ops.is_empty() {
            self.add(
                "mc_act",
                "One action. Session marker guard. Paced chat/commands.",
                false,
                json!({
                    "player": player,
                    "requestId": id,
                    "action": action,
                    "expect": {"type": "object", "required": ["op"], "description": "Same as mc_wait.expect"},
                    "timeoutMs": timeout,
                    "marker": {"type": "object"}
                }),
                &["player", "requestId", "action"],
            );
        }
        let mut step = json!({
            "player": player,
            "expect": {"type": "object"},
            "timeoutMs": timeout,
            "marker": {"type": "object"},
            "together": {"type": "string"}
        });
        if c.players.len() > 1 {
            step["player"] = json!({
                "anyOf": [
                    player,
                    {
                        "type": "array",
                        "minItems": 2,
                        "maxItems": c.players.len(),
                        "uniqueItems": true,
                        "items": {"$ref": "#/properties/steps/items/properties/player/anyOf/0"}
                    }
                ],
                "description": "List runs in parallel. Markers require individual steps."
            });
        }
        step["capture"] = json!({
            "type": "object",
            "properties": {
                "origin": at,
                "size": {
                    "type": "array",
                    "minItems": 3,
                    "maxItems": 3,
                    "items": {"type": "integer", "minimum": 1, "maximum": crate::scene::SPAN}
                }
            },
            "required": ["origin", "size"],
            "additionalProperties": false,
            "description": "Loaded tile. Merge into scenes[name] (4M total). Conflicts stop."
        });
        if c.observer {
            step["sample"] = json!({
                "anyOf": [
                    {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 5,
                        "uniqueItems": true,
                        "items": {"enum": ["pose", "vitals", "inventory", "menu", "performance"]}
                    },
                    {"type": "object", "description": "mc_snapshot selectors include, blocks, slots or items."}
                ],
                "description": "Paper read alone without timeout. Max 8."
            });
        }
        if !ops.is_empty() {
            step["action"] = json!({"type": "object"});
        }
        if c.granted("build") || c.granted("move") {
            let mut keys = json!({
                "from": at,
                "moves": {"type": "string", "pattern": "^[nsewudNSEWUD]{1,64}$"},
                "source": {"enum": if c.observer {vec!["client", "paper"]}else{vec!["client"]}}
            });
            if c.granted("build") {
                keys["aim"] = json!({
                    "enum": if c.granted("move"){vec!["visible", "auto", "current", "edge"]}else{vec!["visible", "current"]}
                });
                keys["place"] = json!({"type": "string"});
                keys["against"] = json!({"type": "string"});
                keys["dig"] = json!({"type": "string"});
                keys["ms"] = json!({"type": "integer"});
                if c.granted("move") {
                    keys["follow"] = json!({"type": "integer", "minimum": 1, "maximum": 4});
                }
            }
            step["route"] = json!({
                "type": "object",
                "required": ["from", "moves", "source"],
                "additionalProperties": false,
                "properties": keys,
                "description": "Checked NSEWUD walk, dig (ms) or place against previous (follow every N, edge each). Replaces action+expect. together zips. 96 expanded or 24 detailed."
            });
            if c.granted("move") {
                let grid = step["route"].take();
                step["route"] = json!({
                    "anyOf": [
                        grid,
                        {
                            "type": "object",
                            "required": ["via", "source"],
                            "additionalProperties": false,
                            "properties": {
                                "source": keys["source"],
                                "via": {
                                    "type": "array",
                                    "minItems": 1,
                                    "maxItems": 24,
                                    "items": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3},
                                    "description": "Feet XYZ. Replan and confirm each goto."
                                }
                            }
                        }
                    ]
                });
            }
        }
        self.add(
            "mc_scenario",
            if ops.is_empty() {
                "Run mc_wait conditions in order. Optional join. Group distinct players with together."
            } else {
                "Ordered mc_act/mc_wait. Adjacent together labels group distinct players. $menu uses last window match per player here. Menu match infers click.slot. No rollback."
            },
            false,
            json!({
                "requestId": id,
                "join": {"type": "boolean"},
                "markersFrom": {"$ref":"#/properties/requestId","description":"Guard participants via prior full scenario requestId. Reuse unchanged markers. No join."},
                "summary": {"type": "boolean", "description": "Evidence counts, uncertain indices. No details."},
                "details": {"type": "boolean"},
                "steps": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 24,
                    "items": {"type": "object", "required": ["player"], "additionalProperties": false, "properties": step}
                }
            }),
            &["requestId", "steps"],
        );
        if c.order_item().is_some() {
            self.add(
                "mc_purchase",
                "LabShop only. Buy four planks for 20 coins. Keep order constant per player across restarts. To reconcile, use a fresh requestId with the same order.",
                false,
                json!({"player": player, "requestId": id, "order": {"type": "string", "pattern": "^[a-zA-Z0-9_-]{1,72}$"}}),
                &["player", "requestId", "order"],
            );
        }
        if c.observer {
            self.add(
                "mc_snapshot",
                "Client vs Paper, separate ticks. items filters storage, slots include enchants. Blocks within 8m. states adds properties, light excludes sky. Null unknown.",
                true,
                json!({
                    "player": roster,
                    "motionSamples": motion_samples,
                    "items": items,
                    "slots": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 8,
                        "uniqueItems": true,
                        "items": {"anyOf": [{"type": "integer", "minimum": 5, "maximum": 45}, {"const": "cursor"}]}
                    },
                    "include": {
                        "type": "array",
                        "maxItems": 11,
                        "uniqueItems": true,
                        "items": {
                            "type": "string",
                            "enum": [
                                "pose",
                                "vitals",
                                "inventory",
                                "menu",
                                "plugins",
                                "performance",
                                "events",
                                "blocks",
                                "states",
                                "motion",
                                "light"
                            ]
                        }
                    },
                    "blocks": {"type": "array", "maxItems": 32, "items": at}
                }),
                &["player"],
            );
        }
        self.add(
            "mc_cancel",
            "Cancel target requestId. Sent actions can take effect.",
            false,
            json!({"player": player, "target": id, "requestId": id}),
            &["player", "target", "requestId"],
        );
    }
}

//! A connection is one perspective. Short critical sections only: network I/O,
//! timers, path search and image encoding happen outside the state lock.
use crate::{
    inventory::Inventory,
    registry::Registry,
    world::{Grid, Pos, World},
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_util::sync::CancellationToken;

pub const MAX_EVENTS: usize = 256;
// Chat and commands share a per-player budget. Four immediate messages,
// then recover one per 24 client ticks. Only the socket writer charges it.
const MESSAGE_TICKS: u64 = 24;
const MESSAGE_BURST: u64 = 4;
pub type Point = [f64; 3];

#[derive(Clone, Copy, Default)]
pub struct Entity {
    pub kind: usize,
    pub at: Point,
    pub uuid: uuid::Uuid,
}

pub struct Event {
    pub id: u64,
    pub time: Instant,
    pub kind: &'static str,
    pub data: Value,
}

pub struct Snapshot {
    pub id: String,
    pub grid: Arc<Grid>,
    pub time: Instant,
    pub plan: Option<Arc<crate::model::Plan>>,
    // The first committed edit may use this ref for undo. Never recycle
    // that capability after undo or eviction of the receipt.
    pub edited: bool,
}

#[derive(Default)]
pub struct Metrics {
    pub rx: u64,
    pub tx: u64,
    pub packets: u64,
    pub awards: u64,
    pub spawn: Option<(&'static str, u64)>,
    pub chunks: u64,
    pub chunk_us: u64,
    pub block_updates: u64,
    pub inventory_errors: u64,
    pub corrections: u64,
    pub truncated: bool,
    pub server_tick: Option<i64>,
}

pub struct State {
    pub session: String,
    pub generation: u64,
    /// Last world with an authoritative pose on this connection.
    pub previous_world: Option<u64>,
    pub started: Instant,
    pub last_rx: Instant,
    pub advertised: i32,
    pub uuid: String,
    pub connected: bool,
    pub respawned: bool,
    pub error: Option<String>,
    pub dimensions: Vec<Option<(i32, i32)>>,
    pub enchantments: Vec<String>,
    pub dimension: String,
    pub world: World,
    pub center: [i32; 2],
    pub position: Option<Point>,
    pub estimated: bool,
    pub rotation: [f32; 2],
    pub mode: u8,
    pub health: Option<(f32, i32)>,
    pub inventory: Inventory,
    pub hud: crate::signals::Hud,
    pub book: crate::recipes::Book,
    pub entities: HashMap<i32, Entity>,
    pub seq: u64,
    pub events: VecDeque<Event>,
    pub snapshots: VecDeque<Snapshot>,
    pub templates: Vec<Snapshot>,
    pub scenes: Vec<crate::region::Capture>,
    pub stats: Metrics,
    pub observer: Option<(String, Option<Value>)>,
    pub studio: Option<(String, Option<Value>)>,
    pub backend: Option<(String, String)>,
    pub selective: bool,
    pub slot_proof: bool,
    pub cursor_proof: bool,
    pub extended: bool,
    pub sequence: i32,
    pub tick: u64,
    message_debt_until: u64,
    pub last_motion: Option<u64>,
    pub ordered_motion: Option<u64>,
    pub flight: Option<crate::navigation::Flight>,
    pub entity_id: Option<i32>,
    pub motion: crate::motion::Motion,
    pub last_write: Option<u64>,
    pub teleport: u64,
    pub last_ack: Option<i32>,
}

impl State {
    pub fn new(db: &Registry, seq: u64, generation: u64) -> Self {
        Self {
            session: uuid::Uuid::new_v4().to_string(),
            generation,
            previous_world: None,
            started: Instant::now(),
            last_rx: Instant::now(),
            advertised: 0,
            uuid: String::new(),
            connected: false,
            respawned: false,
            error: None,
            dimensions: vec![],
            enchantments: db.enchantments.clone(),
            dimension: String::new(),
            world: World::new(db.states - 1),
            center: [0; 2],
            position: None,
            estimated: false,
            rotation: [0.; 2],
            mode: 0,
            health: None,
            inventory: Inventory::default(),
            hud: Default::default(),
            book: Default::default(),
            entities: HashMap::new(),
            seq,
            events: VecDeque::new(),
            snapshots: VecDeque::new(),
            templates: Vec::new(),
            scenes: Vec::new(),
            stats: Metrics::default(),
            observer: None,
            studio: None,
            backend: None,
            selective: false,
            slot_proof: false,
            cursor_proof: false,
            extended: false,
            sequence: 0,
            tick: 0,
            message_debt_until: 0,
            last_motion: None,
            ordered_motion: None,
            flight: None,
            entity_id: None,
            motion: Default::default(),
            last_write: None,
            teleport: 0,
            last_ack: None,
        }
    }

    pub fn reset(&mut self, db: &Registry) {
        self.entity_id = None;
        self.hud = Default::default();
        self.book = Default::default();
        self.reset_world(db);
    }

    // A respawn replaces the world and player window. Vanilla keeps the
    // scoreboard and unlocked recipes on the connection across this boundary.
    // Login, reconfiguration and disconnect call reset() instead.
    pub fn reset_world(&mut self, db: &Registry) {
        if self.ready() {
            self.previous_world = Some(self.generation);
        }
        self.generation += 1;
        self.session = uuid::Uuid::new_v4().to_string();
        self.connected = false;
        self.respawned = false;
        self.position = None;
        self.world = World::new(db.states - 1);
        self.entities.clear();
        self.health = None;
        self.inventory = Inventory::default();
        self.snapshots.clear();
        self.scenes.clear();
        self.events.clear();
        self.observer = None;
        self.studio = None;
        self.selective = false;
        self.slot_proof = false;
        self.cursor_proof = false;
        self.extended = false;
        self.backend = None;
        self.last_ack = None;
        self.last_motion = None;
        self.ordered_motion = None;
        self.flight = None;
        self.motion = Default::default();
        self.last_write = None;
        self.stats.server_tick = None;
        self.stats.truncated = false;
    }

    pub fn event(&mut self, kind: &'static str, data: Value) {
        self.seq += 1;
        if self.events.len() == MAX_EVENTS {
            self.events.pop_front();
        }
        self.events.push_back(Event {
            id: self.seq,
            time: Instant::now(),
            kind,
            data,
        });
    }

    pub fn marker(&self) -> Value {
        json!({"session":self.session,"generation":self.generation})
    }
    pub fn metrics(&self) -> Value {
        let m = &self.stats;
        let mut v = json!({"elapsedMs":self.started.elapsed().as_millis(),"lastPacketMs":self.last_rx.elapsed().as_millis(),
            "network":{"rxBytes":m.rx,"txBytes":m.tx,"packets":m.packets},
            "spawn":m.spawn.map(|(trigger,ms)|json!({"ack":trigger,"waitMs":ms})),
            "chunks":{"loaded":self.world.count(),"received":m.chunks,"decodeUs":m.chunk_us},
            "blocksUpdated":m.block_updates,"inventoryErrors":m.inventory_errors,
            "teleports":self.teleport,"corrections":m.corrections,
            "entities":self.entities.len(),"entitiesTruncated":m.truncated,
            "clientTick":self.tick,"serverTick":m.server_tick,"lastBlockAck":self.last_ack,
            "messageWaitTicks":self.message_wait_ticks()});
        if self.motion.physics != Default::default() {
            v["physics"] = json!(self.motion.physics);
        }
        v
    }
    pub fn feet(&self) -> Option<Pos> {
        self.position.map(|p| p.map(|v| v.floor() as i32))
    }
    pub fn ready(&self) -> bool {
        self.connected && self.position.is_some()
    }
    fn message_ready(&self) -> bool {
        self.message_wait_ticks() == 0
    }
    fn message_wait_ticks(&self) -> u64 {
        self.message_debt_until
            .saturating_sub(self.tick)
            .saturating_sub((MESSAGE_BURST - 1) * MESSAGE_TICKS)
    }
    pub fn check(&self, generation: u64) -> Result<(), &'static str> {
        if self.generation != generation {
            return Err("STALE_MARKER");
        }
        if !self.ready() {
            return Err("NOT_CONNECTED");
        }
        Ok(())
    }
}

pub enum Guard {
    None,
    Message,
    Motion {
        teleport: u64,
        from: Point,
        to: Point,
        rotation: [f32; 2],
        anchor: Option<Pos>,
    },
    Inventory(u64),
    Recipe(u64, u64, i32),
    Select(u64, usize),
    Close(u64),
    Click(u64, crate::inventory::Click),
    Block(Pos, u16, u64, crate::aim::Contact),
    Place {
        at: Pos,
        id: u16,
        support: Pos,
        under: u16,
        contact: crate::aim::Contact,
        inventory: u64,
        teleport: u64,
    },
    Entity(i32, uuid::Uuid, u64, bool),
}

impl Guard {
    pub fn valid(&self, s: &State, db: &Registry) -> bool {
        match self {
            Self::None => true,
            Self::Message => s.message_ready(),
            Self::Motion {
                teleport,
                from,
                to,
                anchor,
                ..
            } => {
                s.teleport == *teleport
                    && s.position == Some(*from)
                    && s.last_motion != Some(s.tick)
                    && s.flight.is_none()
                    && !s.motion.active()
                    && ((from == to && anchor.is_none())
                        || (s.motion.physics.permits_stride(*from, *to)
                            && crate::collision::stride(
                                &s.world.nearby(),
                                db,
                                *from,
                                *to,
                                *anchor,
                            )))
            }
            Self::Recipe(n, rev, id) => {
                s.inventory.changes == *n && s.book.revision == *rev && s.book.has(*id)
            }
            Self::Inventory(n) | Self::Select(n, _) | Self::Close(n) | Self::Click(n, _) => {
                s.inventory.changes == *n
            }
            Self::Block(at, id, t, hit) => {
                s.teleport == *t && s.world.get(*at) == Some(*id) && hit.valid(s, db, *at)
            }
            Self::Place {
                at,
                id,
                support,
                under,
                contact,
                inventory,
                teleport,
            } => {
                s.teleport == *teleport
                    && s.inventory.changes == *inventory
                    && s.world.get(*at) == Some(*id)
                    && s.world.get(*support) == Some(*under)
                    && contact.valid(s, db, *support)
            }
            Self::Entity(id, uuid, t, sight) => {
                s.teleport == *t
                    && s.entities.get(id).is_some_and(|e| {
                        e.uuid == *uuid
                            && (!*sight || crate::aim::visible_actor(s, db, e.at))
                            && s.position.is_some_and(|pos| {
                                crate::navigation::distance(pos, e.at)
                                    <= s.motion.physics.entity_reach
                            })
                    })
            }
        }
    }
    pub fn sent(self, s: &mut State) {
        s.last_write = Some(s.tick);
        match self {
            Self::Message => {
                s.message_debt_until = s.message_debt_until.max(s.tick) + MESSAGE_TICKS
            }
            Self::Select(_, slot) => {
                s.inventory.held = Some(slot);
                s.inventory.predicted_held = true;
                s.inventory.changes += 1;
            }
            Self::Close(_) => {
                s.inventory.closing = s.inventory.menu.take();
                s.inventory.offers = None;
                s.inventory.pending_click = None;
                s.inventory.changes += 1;
            }
            Self::Click(_, pending) => {
                s.inventory.pending_click = Some(pending);
                s.inventory.changes += 1;
            }
            _ => (),
        }
        if let Self::Motion {
            to, from, rotation, ..
        } = self
        {
            s.position = Some(to);
            s.estimated |= from != to;
            s.rotation = rotation;
            s.last_motion = Some(s.tick);
        }
    }
}

pub struct Outbound {
    pub generation: u64,
    pub packet: Vec<u8>,
    pub guard: Guard,
    pub sent: oneshot::Sender<bool>,
}

pub struct Connection {
    pub tx: mpsc::Sender<Outbound>,
    pub stop: CancellationToken,
    pub done: CancellationToken,
}

pub struct Player {
    pub name: String,
    pub db: Arc<Registry>,
    pub revisions: bool,
    pub history: Mutex<crate::studio::History>,
    pub observer: Option<(String, Option<i64>)>,
    state: Mutex<State>,
    pub signal: watch::Sender<()>,
    pub link: Mutex<Option<Connection>>,
    pub active: Mutex<Option<(String, CancellationToken)>>,
    pub inspect: tokio::sync::Mutex<()>,
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Player {
    pub fn new(name: &str, db: Arc<Registry>, cfg: &crate::config::Config) -> Self {
        let observer = cfg.observer.then(|| {
            (
                cfg.backend.as_ref().unwrap_or(&cfg.version).clone(),
                cfg.observer_build,
            )
        });
        Self {
            name: name.to_owned(),
            revisions: cfg.revisions(),
            history: Mutex::default(),
            state: Mutex::new(State::new(&db, 0, 0)),
            db,
            observer,
            signal: watch::Sender::new(()),
            link: Mutex::default(),
            active: Mutex::default(),
            inspect: tokio::sync::Mutex::new(()),
        }
    }
    pub fn state(&self) -> MutexGuard<'_, State> {
        lock(&self.state)
    }
    pub fn notify(&self) {
        self.signal.send_replace(());
    }
    // Take the event cursor only after waiting. Older replies received
    // while pacing cannot satisfy a new command's response condition.
    pub async fn message_slot(&self, generation: u64) -> Result<u64, &'static str> {
        self.until(Duration::from_secs(3), |s| {
            s.check(generation)?;
            Ok(s.message_ready().then_some(s.seq))
        })
        .await
    }
    pub async fn until<T>(
        &self,
        timeout: Duration,
        mut test: impl FnMut(&State) -> Result<Option<T>, &'static str>,
    ) -> Result<T, &'static str> {
        let mut rx = self.signal.subscribe();
        tokio::time::timeout(timeout, async {
            loop {
                if let Some(value) = test(&self.state())? {
                    return Ok(value);
                }
                rx.changed().await.map_err(|_| "DISCONNECTED")?;
            }
        })
        .await
        .map_err(|_| "TIMEOUT")?
    }
    pub async fn send(&self, generation: u64, packet: Vec<u8>) -> Result<(), &'static str> {
        self.guarded(generation, packet, Guard::None).await
    }
    pub async fn guarded(
        &self,
        generation: u64,
        packet: Vec<u8>,
        guard: Guard,
    ) -> Result<(), &'static str> {
        let (sent, rx) = oneshot::channel();
        lock(&self.link)
            .as_ref()
            .filter(|link| !link.stop.is_cancelled())
            .ok_or("NOT_CONNECTED")?
            .tx
            .try_send(Outbound {
                generation,
                packet,
                guard,
                sent,
            })
            .map_err(|_| "BACKPRESSURE")?;
        match tokio::time::timeout(Duration::from_secs(3), rx).await {
            Ok(Ok(true)) => Ok(()),
            Ok(Ok(false)) => Err("STALE_MARKER"),
            _ => Err("DELIVERY_UNCERTAIN"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chat_and_commands_charge_only_sent_packets_and_recover_with_time() {
        let db = Registry::load("26.4").unwrap();
        let mut s = State::new(&db, 0, 0);
        for _ in 0..MESSAGE_BURST {
            assert!(Guard::Message.valid(&s, &db));
            Guard::Message.sent(&mut s);
        }
        assert!(!Guard::Message.valid(&s, &db));
        s.reset_world(&db);
        s.tick += MESSAGE_TICKS - 1;
        assert!(!Guard::Message.valid(&s, &db));
        s.tick += 1;
        assert!(Guard::Message.valid(&s, &db));
        Guard::Message.sent(&mut s);
        assert!(!s.message_ready());
        s.tick += 10 * MESSAGE_TICKS;
        for _ in 0..MESSAGE_BURST {
            assert!(s.message_ready());
            Guard::Message.sent(&mut s);
        }
        assert!(!s.message_ready());
    }
    #[test]
    fn only_a_world_change_keeps_connection_scoped_data() {
        let db = Registry::load("26.4.1").unwrap();
        let mut s = State::new(&db, 0, 0);
        s.book.revision = 7;
        s.hud
            .packet(
                &db,
                "set_score",
                &mut crate::wire::Input(b"\x03Bob\x04task\x09\0\0"),
            )
            .unwrap();
        s.inventory.player.synced = true;
        s.reset_world(&db);
        assert_eq!(s.book.revision, 7);
        assert_eq!(s.hud.summary()["scores"], json!([["task", "Bob", 9]]));
        assert!(!s.inventory.player.synced);
        s.reset(&db);
        assert_eq!(s.book.revision, 0);
        assert_eq!(s.hud.summary()["scores"], json!([]));
    }
}

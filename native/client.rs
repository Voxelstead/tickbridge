//! Offline loopback connection. Each socket has a single ordered writer.
//! Pin reads across outgoing activity, including idle ticks. A timeout ends
//! the connection, so a partially consumed frame can never be reused.
use crate::{
    config::Config,
    navigation::Flight,
    play,
    registry::protocol,
    state::{Connection, Outbound, Player, State, lock},
    wire::{self, Decoder, Input, invalid, packet, text, var},
};
use serde_json::Value;
use std::{io::Result, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncWrite, BufReader},
    net::TcpStream,
    sync::mpsc,
    time::{Instant, MissedTickBehavior, interval, timeout, timeout_at},
};
use tokio_util::sync::CancellationToken;

async fn write<W: AsyncWrite + Unpin>(
    p: &Player,
    w: &mut W,
    b: &[u8],
    limit: Option<usize>,
) -> Result<()> {
    let n = timeout(Duration::from_secs(3), wire::send(w, b, limit))
        .await
        .map_err(|_| invalid("write timeout"))??;
    p.state().stats.tx += n as u64;
    Ok(())
}

async fn connect(cfg: &Config, p: &Player, intention: u8) -> Result<BufReader<TcpStream>> {
    let addr = cfg.addr();
    let mut io = TcpStream::connect(addr).await?;
    io.set_nodelay(true)?;
    let mut b = packet(0);
    var(&mut b, p.db.protocol);
    text(&mut b, &addr.ip().to_string());
    b.extend(addr.port().to_be_bytes());
    b.push(intention);
    write(p, &mut io, &b, None).await?;
    Ok(BufReader::with_capacity(32768, io))
}

fn advertised_marker(description: &Value, marker: &str) -> bool {
    match description {
        Value::String(s) => s.contains(marker),
        Value::Array(values) => values.iter().any(|v| advertised_marker(v, marker)),
        Value::Object(object) => {
            object
                .get("text")
                .and_then(Value::as_str)
                .is_some_and(|s| s.contains(marker))
                || object
                    .get("extra")
                    .is_some_and(|v| advertised_marker(v, marker))
        }
        _ => false,
    }
}

async fn status(cfg: &Config, p: &Player, decoder: &mut Decoder) -> Result<()> {
    let mut io = connect(cfg, p, 1).await?;
    write(p, &mut io, &[0], None).await?;
    let mut data = Input(decoder.read(&mut io, None).await?);
    if data.var()? != 0 {
        return Err(invalid("status packet"));
    }
    let status: Value =
        serde_json::from_str(data.text(262144)?).map_err(|_| invalid("status JSON"))?;
    if let Some(marker) = &cfg.marker
        && !advertised_marker(&status["description"], marker)
    {
        return Err(invalid("WRONG_TEST_SERVER"));
    }
    let peer = status["version"]["protocol"]
        .as_i64()
        .ok_or_else(|| invalid("missing protocol"))?;
    let backend = cfg
        .backend
        .as_deref()
        .and_then(protocol)
        .unwrap_or(p.db.protocol);
    if peer != i64::from(p.db.protocol) && peer != i64::from(backend) {
        return Err(invalid("PROTOCOL_MISMATCH"));
    }
    p.state().advertised = peer as i32;
    Ok(())
}

async fn login(
    io: &mut BufReader<TcpStream>,
    p: &Player,
    decoder: &mut Decoder,
) -> Result<Option<usize>> {
    let mut b = packet(0);
    text(&mut b, &p.name);
    b.extend(uuid::Uuid::new_v4().as_bytes());
    write(p, io, &b, None).await?;
    let mut negotiated = None;
    let mut limit = None;
    for _ in 0..64 {
        let mut r = Input(decoder.read(io, limit).await?);
        match r.var()? {
            0 => return Err(invalid("LOGIN_REJECTED")),
            1 | 6 => return Err(invalid("ONLINE_OR_ENCRYPTED_LOGIN")),
            2 => {
                let uuid = uuid::Uuid::from_bytes(r.bytes()?).to_string();
                if r.text(64)? != p.name {
                    return Err(invalid("PROFILE_MISMATCH"));
                }
                for _ in 0..r.count(128)? {
                    r.text(32768)?;
                    r.text(65536)?;
                    if r.byte()? != 0 {
                        r.text(65536)?;
                    }
                }
                if p.db.protocol < 768 {
                    r.byte()?; // strict error handling
                } else if p.db.protocol >= 776 {
                    r.take(16)?;
                }
                let options = if p.db.protocol >= 778 { r.byte()? } else { 0 };
                if !r.0.is_empty() || options & !2 != 0 {
                    return Err(invalid("login options"));
                }
                write(p, io, &[3], limit).await?;
                if options & 2 != 0 {
                    limit = Some(negotiated.ok_or_else(|| invalid("compression options"))?)
                }
                p.state().uuid = uuid;
                let mut info = p.db.packet(false, "client_information")?;
                text(&mut info, "en_us");
                info.extend([4, 0, 1, 127, 1, 0, 0]);
                if p.db.protocol >= 768 {
                    info.push(2); // minimal particles
                }
                write(p, io, &info, limit).await?;
                return Ok(limit);
            }
            3 => {
                let n = r.var()?;
                if n < 0 || negotiated.is_some() {
                    return Err(invalid("compression negotiation"));
                }
                negotiated = Some(n as usize);
                if p.db.protocol < 778 {
                    limit = negotiated
                }
            }
            4 => {
                let mut b = packet(2);
                var(&mut b, r.var()?);
                b.push(0);
                write(p, io, &b, limit).await?;
            }
            5 => {
                let mut b = packet(4);
                text(&mut b, r.text(1024)?);
                b.push(0);
                write(p, io, &b, limit).await?;
            }
            _ => return Err(invalid("unexpected login packet")),
        }
    }
    Err(invalid("login limit"))
}

// On 26.3+ the first acknowledgement is itself validated as a move.
// Under load, even a long wall-clock pause may still be in the login tick.
// Keep draining play traffic until the spawn column or first complete
// batch arrives. Proxies that withhold chunks until acceptance get a
// bounded fallback, without blocking the socket reader.
#[derive(Default)]
struct Spawn {
    waiting: bool,
    first: Option<Instant>,
    pending: Vec<Vec<u8>>,
}

impl Spawn {
    fn receive(&mut self, key: &str, state: &mut State, replies: &mut Vec<Vec<u8>>) {
        if !self.waiting && key != "login" {
            return;
        }
        match key {
            "login" => {
                *self = Self {
                    waiting: true,
                    ..Self::default()
                }
            }
            "start_configuration" | "respawn" => *self = Self::default(),
            "player_position" => {
                self.first.get_or_insert_with(Instant::now);
                // Only the latest teleport id is current. The decoded pose
                // remains the reference for any subsequent relative update.
                self.pending.clear();
                std::mem::swap(replies, &mut self.pending);
                state.connected = false;
                self.waiting = !state.feet().is_some_and(|p| state.world.get(p).is_some());
            }
            // Paper may stream columns without the vanilla batch packets.
            "level_chunk_with_light"
                if self.first.is_some()
                    && state.feet().is_some_and(|p| state.world.get(p).is_some()) =>
            {
                self.waiting = false
            }
            "chunk_batch_finished" => self.waiting = false,
            _ => {}
        }
    }

    fn overdue(&self) -> bool {
        self.first
            .is_some_and(|t| t.elapsed() >= Duration::from_millis(750))
    }

    async fn release<W: AsyncWrite + Unpin>(
        &mut self,
        p: &Player,
        writer: &mut W,
        limit: Option<usize>,
        trigger: &'static str,
    ) -> Result<()> {
        for b in self.pending.drain(..) {
            write(p, writer, &b, limit).await?;
        }
        let mut state = p.state();
        state.stats.spawn = self
            .first
            .take()
            .map(|t| (trigger, t.elapsed().as_millis() as u64));
        state.connected = true;
        self.waiting = false;
        drop(state);
        p.notify();
        Ok(())
    }
}

async fn run(p: &Player, cfg: &Config, mut outbound: mpsc::Receiver<Outbound>) -> Result<()> {
    let mut decoder = Decoder::default();
    // On cold startup Java can log Done before its status listener is ready.
    // Retry transport errors only during the read-only status check.
    let mut retries = 0;
    loop {
        use std::io::ErrorKind::*;
        match status(cfg, p, &mut decoder).await {
            Ok(()) => break,
            Err(e)
                if retries < 4
                    && matches!(
                        e.kind(),
                        UnexpectedEof | ConnectionReset | ConnectionRefused | ConnectionAborted
                    ) =>
            {
                tokio::time::sleep(Duration::from_millis(75 << retries)).await;
                retries += 1;
            }
            Err(e) => return Err(std::io::Error::new(e.kind(), format!("status: {e}"))),
        }
    }
    let mut io = connect(cfg, p, 2).await?;
    let limit = login(&mut io, p, &mut decoder)
        .await
        .map_err(|e| std::io::Error::new(e.kind(), format!("login: {e}")))?;
    // BufReader may already contain the first configuration packet.
    let (mut reader, mut writer) = tokio::io::split(io);
    let mut playing = false;
    let mut timer = interval(Duration::from_millis(50));
    // Keep the 50 ms grid even when the OS wakes us a few ms late. Delay
    // compounds that jitter into slower movement and message-credit refill.
    // Skip missed slots so a stalled connection cannot burst through them.
    timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let end = (p.db.protocol >= 768)
        .then(|| p.db.play("client_tick_end"))
        .transpose()?;
    let mut replies = Vec::with_capacity(4);
    let mut spawn = Spawn::default();
    loop {
        let body = {
            let frame = timeout(Duration::from_secs(35), decoder.read(&mut reader, limit));
            tokio::pin!(frame);
            loop {
                tokio::select! {
                    result=&mut frame=>break result.map_err(|_|invalid("read timeout"))??,
                    _=timer.tick(),if playing=>{
                        if spawn.overdue() {
                            spawn.release(p,&mut writer,limit,"timeout").await?;
                        } else if p.state().ready(){
                            let impulse=crate::motion::Frame::prepare(&mut p.state(),&p.db,cfg.granted("move"))?;
                            if let Some(frame)=impulse{
                                write(p,&mut writer,&frame.bytes,limit).await?;
                                frame.sent(&mut p.state());
                            }else if let Some(b)={let mut s=p.state(); Flight::packet(&mut s,&p.db)?}{
                                write(p,&mut writer,&b,limit).await?;
                                Flight::sent(&mut p.state());
                            }
                            if let Some(packet)=&end {
                                write(p,&mut writer,packet,limit).await?;
                            }
                            p.state().tick+=1;
                            p.notify();
                        }
                    }
                    msg=outbound.recv()=>{
                        let Some(msg)=msg else{return Ok(())};
                        if msg.sent.is_closed(){continue}
                        let valid=playing&&{
                            let s=p.state();
                            s.check(msg.generation).is_ok()&&msg.guard.valid(&s,&p.db)
                        };
                        if valid{
                            write(p,&mut writer,&msg.packet,limit).await?;
                            msg.guard.sent(&mut p.state());
                        }
                        let _=msg.sent.send(valid);
                    }
                }
            }
        };
        let mut r = Input(body);
        let keys = if playing {
            &p.db.inbound
        } else {
            &p.db.config_in
        };
        let key = &keys[r.count(keys.len() - 1)?];
        let changed = {
            let mut s = p.state();
            s.stats.packets += 1;
            s.last_rx = std::time::Instant::now();
            let changed = play::handle(&p.db, &mut s, &mut playing, key, &mut r, &mut replies, cfg)
                .map_err(|e| std::io::Error::new(e.kind(), format!("{key}: {e}")))?;
            if p.db.protocol >= 777 {
                spawn.receive(key, &mut s, &mut replies);
            }
            s.stats.rx = decoder.received;
            changed
        };
        for b in replies.drain(..) {
            write(p, &mut writer, &b, limit).await?;
        }
        if !spawn.waiting && spawn.first.is_some() {
            spawn.release(p, &mut writer, limit, "chunks").await?;
        } else if changed {
            p.notify()
        }
    }
}

impl Player {
    // A close can discard movement queued for the game thread. The play
    // ping may be answered directly by the network thread. REQUEST_STATS
    // goes through the game thread on vanilla. Ignore the payload. This
    // is a bounded drain hint, not confirmation of the resulting pose.
    async fn drain(&self) -> Option<&'static str> {
        let moving = |s: &State| s.flight.is_some() || s.motion.active();
        let busy = moving(&self.state());
        if busy
            && self
                .until(Duration::from_secs(1), |s| {
                    Ok((!s.ready() || !moving(s)).then_some(()))
                })
                .await
                .is_err()
        {
            return Some("motionPending");
        }
        let (g, frame, stats, ordered) = {
            let s = self.state();
            if !s.ready() {
                return None;
            }
            (
                s.generation,
                if s.estimated { s.last_motion } else { None },
                s.stats.awards,
                s.ordered_motion,
            )
        };
        // A correction clears the prediction even if it leaves the last
        // motion tick intact. An impulse can also start during either wait.
        let hint = |s: &State, source| {
            if s.check(g).is_ok() && s.estimated && s.last_motion == frame && !moving(s) {
                source
            } else {
                "motionChanged"
            }
        };
        if frame.is_some() && ordered != frame {
            let Ok(mut packet) = self.db.play("client_command") else {
                return Some("noReply");
            };
            packet.push(1); // REQUEST_STATS, never PERFORM_RESPAWN.
            let delay = Duration::from_millis(750);
            let fence = async {
                self.send(g, packet).await?;
                self.until(delay, |s| {
                    s.check(g)?;
                    Ok((s.stats.awards != stats).then_some(hint(s, "stats")))
                })
                .await
            };
            return Some(match timeout(delay, fence).await {
                Ok(Ok(reply)) => reply,
                _ => "noReply",
            });
        }
        // Keep the existing short grace period for other recent writes.
        let _ = self
            .until(Duration::from_millis(150), |s| {
                Ok((!s.ready() || s.last_write.is_none_or(|t| s.tick >= t + 2)).then_some(()))
            })
            .await;
        frame.map(|_| hint(&self.state(), "observer"))
    }
    pub async fn leave(&self) -> Option<&'static str> {
        let drain = self.drain().await;
        // Keep the fence in the slot until the socket actor has cleared
        // its state. Cancelling leave must not let a subsequent join race it.
        let pending = lock(&self.link).as_ref().map(|link| {
            link.stop.cancel();
            link.done.clone()
        });
        if let Some(done) = pending {
            done.cancelled().await;
            lock(&self.link).take();
        }
        drain
    }
    pub async fn join(self: &Arc<Self>, cfg: Arc<Config>) -> Result<()> {
        let live = lock(&self.link)
            .as_ref()
            .is_some_and(|link| !link.stop.is_cancelled());
        if live && self.state().ready() {
            return Ok(());
        }
        let _ = self.leave().await;
        {
            let mut s = self.state();
            // Explicitly retained design assets are independent of any world.
            let templates = std::mem::take(&mut s.templates);
            *s = State::new(&self.db, s.seq, s.generation + 1);
            s.templates = templates;
        }
        let (tx, rx) = mpsc::channel(16);
        let done = CancellationToken::new();
        let finish = done.clone().drop_guard();
        let stop = CancellationToken::new();
        let cleanup = stop.clone().drop_guard();
        *lock(&self.link) = Some(Connection {
            tx,
            stop: stop.clone(),
            done,
        });
        let p = self.clone();
        tokio::spawn(async move {
            let error = tokio::select! {
                _=stop.cancelled()=>None,
                result=run(&p,&cfg,rx)=>result.err().map(|e|e.to_string()),
            };
            {
                let mut s = p.state();
                s.reset(&p.db);
                s.previous_world = None;
                s.error = error;
                s.event("disconnect", Value::Null);
            }
            p.notify();
            drop(finish);
        });
        let now = Instant::now();
        self.wait_spawn(now + Duration::from_secs(20), now + Duration::from_secs(35))
            .await?;
        cleanup.disarm();
        Ok(())
    }

    async fn wait_spawn(&self, login_by: Instant, spawn_by: Instant) -> Result<()> {
        let mut signal = self.signal.subscribe();
        let ready = async {
            loop {
                {
                    let s = self.state();
                    if s.ready() {
                        return Ok(());
                    }
                    if let Some(e) = &s.error {
                        return Err(std::io::Error::other(e.clone()));
                    }
                }
                signal
                    .changed()
                    .await
                    .map_err(|_| invalid("disconnected"))?;
            }
        };
        tokio::pin!(ready);
        // A server can generate the spawn area after accepting the profile.
        // Only a validated login may use the remaining budget. Packets never
        // refresh either deadline and there is no second login attempt.
        match timeout_at(login_by, &mut ready).await {
            Err(_) if !self.state().uuid.is_empty() => timeout_at(spawn_by, ready).await,
            result => result,
        }
        .map_err(|_| invalid("JOIN_TIMEOUT"))?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn incompatible_targets_never_become_playable() {
        use serde_json::json;
        use tokio::net::TcpListener;
        let db = Arc::new(crate::registry::Registry::load("26.4.1").unwrap());
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let cfg: Arc<Config> = Arc::new(
            serde_json::from_value(json!({
                "host":"127.0.0.1","auth":"offline","players":["Alice"],"version":"26.4.1",
                "port":server.local_addr().unwrap().port(),"marker":"LabKey"
            }))
            .unwrap(),
        );
        let player = Arc::new(Player::new("Alice", db, &cfg));
        let good = json!({"text":"","extra":[{"text":"private LabKey"}]});
        for (motd, protocol, reply, error) in [
            (
                json!({"text":"test","hoverEvent":{"text":"LabKey"}}),
                779,
                None,
                "WRONG_TEST_SERVER",
            ),
            (good.clone(), 778, None, "PROTOCOL_MISMATCH"),
            (good.clone(), 779, Some(vec![0]), "LOGIN_REJECTED"),
            (
                good.clone(),
                779,
                Some(vec![1]),
                "ONLINE_OR_ENCRYPTED_LOGIN",
            ),
            (
                good.clone(),
                779,
                Some(vec![3, 255, 255, 255, 255, 15]),
                "compression negotiation",
            ),
            (good, 779, Some(vec![2]), "short field"),
        ] {
            let fixture = async {
                let mut decoder = Decoder::default();
                let (mut socket, _) = server.accept().await.unwrap();
                assert_eq!(
                    decoder.read(&mut socket, None).await.unwrap().last(),
                    Some(&1)
                );
                assert_eq!(decoder.read(&mut socket, None).await.unwrap(), [0]);
                let mut body = packet(0);
                text(
                    &mut body,
                    &json!({"description":motd,"version":{"protocol":protocol}}).to_string(),
                );
                wire::send(&mut socket, &body, None).await.unwrap();
                if let Some(reply) = reply {
                    let (mut socket, _) = server.accept().await.unwrap();
                    assert_eq!(
                        decoder.read(&mut socket, None).await.unwrap().last(),
                        Some(&2)
                    );
                    decoder.read(&mut socket, None).await.unwrap();
                    wire::send(&mut socket, &reply, None).await.unwrap();
                }
            };
            let ((), result) = timeout(Duration::from_secs(3), async {
                tokio::join!(fixture, player.join(cfg.clone()))
            })
            .await
            .unwrap();
            assert!(result.unwrap_err().to_string().ends_with(error));
            let _ = player.leave().await;
            assert!(!player.state().ready());
        }
    }
    #[tokio::test]
    async fn spawn_waits_for_chunks_without_losing_the_latest_teleport_or_blocking_forever() {
        let db = Arc::new(crate::registry::Registry::load("26.4").unwrap());
        let cfg=serde_json::from_value(serde_json::json!({"host":"127.0.0.1","auth":"offline","players":["Alice"],"version":"26.4"})).unwrap();
        let p = Player::new("Alice", db, &cfg);
        let mut spawn = Spawn::default();
        let mut tx = Vec::new();
        let receive = |spawn: &mut Spawn, key, packets: Vec<Vec<u8>>| {
            let mut s = p.state();
            if key == "player_position" {
                s.position = Some([0., 64., 0.]);
                s.connected = true;
            }
            let mut replies = packets;
            spawn.receive(key, &mut s, &mut replies);
            replies
        };
        receive(&mut spawn, "login", vec![]);
        assert!(receive(&mut spawn, "player_position", vec![vec![1]]).is_empty());
        assert!(!p.state().ready());
        let first = spawn.first.unwrap();
        assert_eq!(receive(&mut spawn, "keep_alive", vec![vec![4]]), [vec![4]]);
        assert!(receive(&mut spawn, "player_position", vec![vec![2], vec![3]]).is_empty());
        assert_eq!(spawn.first, Some(first));
        receive(&mut spawn, "level_chunk_with_light", vec![]);
        assert!(spawn.waiting);
        receive(&mut spawn, "chunk_batch_finished", vec![]);
        assert!(!spawn.waiting && !p.state().ready());
        spawn.release(&p, &mut tx, None, "chunks").await.unwrap();
        assert_eq!(tx, [1, 2, 1, 3]);
        assert!(p.state().ready());
        assert_eq!(p.state().metrics()["spawn"]["ack"], "chunks");
        assert_eq!(
            receive(&mut spawn, "player_position", vec![vec![5]]),
            [vec![5]]
        );

        receive(&mut spawn, "login", vec![]);
        receive(&mut spawn, "player_position", vec![vec![6]]);
        receive(&mut spawn, "start_configuration", vec![]);
        assert!(spawn.pending.is_empty() && spawn.first.is_none());
        receive(&mut spawn, "login", vec![]);
        receive(&mut spawn, "player_position", vec![vec![7]]);
        spawn.first = Some(Instant::now() - Duration::from_secs(1));
        assert!(spawn.overdue());
        spawn.release(&p, &mut tx, None, "timeout").await.unwrap();
        assert_eq!(tx, [1, 2, 1, 3, 1, 7]);
        assert!(p.state().ready() && !spawn.overdue());
        assert_eq!(p.state().metrics()["spawn"]["ack"], "timeout");
    }

    #[tokio::test]
    async fn only_an_accepted_profile_gets_a_bounded_spawn_grace_period() {
        let db = Arc::new(crate::registry::Registry::load("26.4").unwrap());
        let cfg=serde_json::from_value(serde_json::json!({"host":"127.0.0.1","auth":"offline","players":["Alice"],"version":"26.4"})).unwrap();
        let player = Player::new("Alice", db, &cfg);
        let now = Instant::now();
        let later = now + Duration::from_secs(5);
        player.state().advertised = 778;
        let err = timeout(Duration::from_secs(2), player.wait_spawn(now, later))
            .await
            .unwrap()
            .unwrap_err();
        assert_eq!(err.to_string(), "JOIN_TIMEOUT");

        player.state().uuid = uuid::Uuid::new_v4().to_string();
        let err = player.wait_spawn(now, now).await.unwrap_err();
        assert_eq!(err.to_string(), "JOIN_TIMEOUT");
        let delayed = async {
            tokio::time::sleep(Duration::from_millis(15)).await;
            let mut s = player.state();
            s.connected = true;
            s.position = Some([0., 64., 0.]);
            drop(s);
            player.notify();
        };
        let (ready, ()) = tokio::join!(player.wait_spawn(now, later), delayed);
        ready.unwrap();
    }

    #[tokio::test]
    async fn local_ticks_are_not_a_drain_and_observed_moves_need_no_new_request() {
        let db = Arc::new(crate::registry::Registry::load("1.21.9").unwrap());
        let cfg=serde_json::from_value(serde_json::json!({"host":"127.0.0.1","auth":"offline","players":["Alice"],"version":"1.21.9"})).unwrap();
        let player = Player::new("Alice", db, &cfg);
        let (tx, mut rx) = mpsc::channel(1);
        *lock(&player.link) = Some(Connection {
            tx,
            stop: CancellationToken::new(),
            done: CancellationToken::new(),
        });
        {
            let mut s = player.state();
            s.connected = true;
            s.position = Some([0., 64., 0.]);
            s.tick = 100;
        }
        assert_eq!(player.drain().await, None);
        {
            let mut s = player.state();
            s.estimated = true;
            s.last_motion = Some(5);
            s.ordered_motion = Some(4);
            s.stats.awards = 1;
        }
        let reply = async {
            let msg = rx.recv().await.unwrap();
            let mut expected = player.db.play("client_command").unwrap();
            expected.push(1);
            assert_eq!(msg.packet, expected);
            msg.sent.send(true).unwrap();
            player.state().stats.awards += 1;
            player.notify();
        };
        let (receipt, ()) = timeout(Duration::from_secs(2), async {
            tokio::join!(player.drain(), reply)
        })
        .await
        .unwrap();
        assert_eq!(receipt, Some("stats"));
        player.state().ordered_motion = Some(5);
        assert_eq!(player.drain().await, Some("observer"));
        assert!(rx.try_recv().is_err());
        // A new step during the grace period invalidates the Observer hint.
        player.state().last_write = Some(100);
        let change = async {
            tokio::task::yield_now().await;
            {
                let mut s = player.state();
                s.tick = 102;
                s.last_motion = Some(101);
            }
            player.notify();
        };
        let (hint, ()) = tokio::join!(biased; player.drain(), change);
        assert_eq!(hint, Some("motionChanged"));
        assert!(rx.try_recv().is_err());

        // A correction clears the prediction without changing last_motion.
        let correction = async {
            let msg = rx.recv().await.unwrap();
            msg.sent.send(true).unwrap();
            {
                let mut s = player.state();
                s.estimated = false;
                s.teleport += 1;
                s.stats.awards += 1;
            }
            player.notify();
        };
        let (hint, ()) = timeout(Duration::from_secs(2), async {
            tokio::join!(player.drain(), correction)
        })
        .await
        .unwrap();
        assert_eq!(hint, Some("motionChanged"));
        player.state().estimated = true;
        drop(rx);
        assert_eq!(player.drain().await, Some("noReply"));
    }

    #[tokio::test]
    async fn cancelling_leave_retains_the_fence_until_cleanup() {
        let db = Arc::new(crate::registry::Registry::load("26.4").unwrap());
        let cfg=serde_json::from_value(serde_json::json!({"host":"127.0.0.1","auth":"offline","players":["Alice"],"version":"26.4"})).unwrap();
        let player = Player::new("Alice", db, &cfg);
        let (tx, _) = mpsc::channel(1);
        let stop = CancellationToken::new();
        let done = CancellationToken::new();
        *lock(&player.link) = Some(Connection {
            tx,
            stop: stop.clone(),
            done: done.clone(),
        });
        tokio::select! {
            biased;
            _=player.leave()=>panic!("returned before the actor stopped"),
            _=stop.cancelled()=>()
        }
        assert!(lock(&player.link).is_some());
        done.cancel();
        let _ = player.leave().await;
        assert!(lock(&player.link).is_none());
    }
}

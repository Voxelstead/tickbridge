//! Manage exactly one prepared run. Paper and the JS launcher share an
//! exclusive owner file. Never let a tool call choose a path, JVM arg or jar.
use crate::{
    server::{Fault, Outcome, parse},
    state::{Player, lock},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, VecDeque},
    fs::{self, File},
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader},
    process::Command,
    sync::{RwLock, RwLockReadGuard, oneshot, watch},
    time::timeout,
};

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spec {
    profile: String,
    java: PathBuf,
    plugins: BTreeMap<String, String>,
    properties: String,
    whitelist: String,
    observer: String,
    pub studio: Option<String>,
    #[serde(default)]
    pub revisions: bool,
    #[serde(rename = "orderItem")]
    pub order_item: Option<String>,
    #[serde(skip)]
    run: PathBuf,
}

#[derive(Deserialize)]
struct Profile {
    server: String,
    build: i64,
    port: u16,
    item: String,
    sha256: String,
    #[serde(rename = "vanillaSha256")]
    vanilla: String,
}

impl Spec {
    fn pin(&self) -> Option<Profile> {
        serde_json::from_str::<BTreeMap<String, Profile>>(include_str!("../profiles.json"))
            .ok()?
            .remove(&self.profile)
    }
    pub fn resolve(
        &mut self,
        path: &str,
        version: &str,
        port: u16,
        build: Option<i64>,
        host: IpAddr,
    ) -> Result<(), &'static str> {
        let pin = self.pin().ok_or("unknown lab profile")?;
        let file = fs::canonicalize(path).map_err(|_| "invalid lab manifest")?;
        let run = file.parent().ok_or("missing run directory")?;
        if file.file_name() != Some("native.json".as_ref())
            || run
                .file_name()
                .and_then(|n| n.to_str())
                .and_then(|id| uuid::Uuid::parse_str(id).ok())
                .is_none()
            || run.parent().and_then(Path::file_name) != Some("runs".as_ref())
            || run.ancestors().nth(2).and_then(Path::file_name)
                != Some(format!("paper{}", self.profile).as_ref())
            || version != pin.server
            || port != pin.port
            || build != Some(pin.build)
            || host != Ipv4Addr::LOCALHOST
            || !self.java.is_absolute()
            || self.java.file_name()
                != Some(if cfg!(windows) { "java.exe" } else { "java" }.as_ref())
            || !self.plugins.contains_key("Observer")
            || self.plugins.len() > 27
            || self.plugins.contains_key("Studio") != self.studio.is_some()
            || self.revisions && self.studio.is_none()
            || self
                .order_item
                .as_ref()
                .is_some_and(|item| !self.plugins.contains_key("LabShop") || *item != pin.item)
            || self.plugins.keys().any(|name| {
                !matches!(name.as_str(), "Observer" | "LabShop" | "Studio")
                    && !name
                        .strip_prefix("project-")
                        .is_some_and(|s| s.parse::<u8>().is_ok_and(|v| v < 24))
            })
        {
            return Err("invalid prepared run");
        }
        self.run = run.to_owned();
        Ok(())
    }
    fn home(&self) -> &Path {
        self.run
            .ancestors()
            .nth(2)
            .expect("validated lab directory")
    }
    fn verify(&self, retained: Option<Arc<Owner>>) -> Outcome<Arc<Owner>> {
        let home = self.home();
        let file = home.join("owner.lock");
        let owner = if let Some(lock) = retained {
            if lock.0 != file || !file.is_file() || file.is_symlink() {
                return Err("PROFILE_BUSY".into());
            }
            lock
        } else {
            let mut f = File::create_new(&file).map_err(|_| "PROFILE_BUSY")?;
            let owner = Arc::new(Owner(file));
            write!(f, "{}", std::process::id()).map_err(|_| "PROFILE_BUSY")?;
            owner
        };
        let pin = self.pin().ok_or("INVALID_PROFILE")?;
        if fs::read_to_string(home.join("eula.txt"))
            .map_err(|_| "EULA_REQUIRED")?
            .trim()
            != "eula=true"
        {
            return Err("EULA_REQUIRED".into());
        }
        check(&home.join("paper.jar"), &pin.sha256)?;
        check(
            &home.join(format!("cache/mojang_{}.jar", pin.server)),
            &pin.vanilla,
        )?;
        let plugins = self.run.join("plugins");
        for entry in fs::read_dir(&plugins).map_err(|_| "PLUGIN_DIRECTORY")? {
            let path = entry.map_err(|_| "PLUGIN_DIRECTORY")?.path();
            if path.is_symlink()
                || path
                    .file_name()
                    .is_some_and(|s| s.eq_ignore_ascii_case("update"))
                || (path
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("jar"))
                    && !path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .is_some_and(|n| self.plugins.contains_key(n)))
            {
                return Err("UNEXPECTED_PLUGIN".into());
            }
        }
        for (name, hash) in &self.plugins {
            check(&plugins.join(format!("{name}.jar")), hash)?;
        }
        check(&plugins.join("AgentObserver/config.yml"), &self.observer)?;
        if let Some(hash) = &self.studio {
            check(&plugins.join("TickbridgeStudio/config.yml"), hash)?;
        }
        for (name, hash) in [
            ("server.properties", &self.properties),
            ("whitelist.json", &self.whitelist),
        ] {
            let from = self.run.join(name);
            let dest = home.join(name);
            check(&from, hash)?;
            if dest.is_symlink() {
                return Err("UNSAFE_PATH".into());
            }
            fs::copy(from, &dest).map_err(|_| "STAGE_FAILED")?;
            check(&dest, hash)?;
        }
        Ok(owner)
    }
}

fn check(path: &Path, expected: &str) -> Outcome<()> {
    if path.is_symlink() {
        return Err("UNSAFE_PATH".into());
    }
    let mut f = File::open(path).map_err(|_| "FILE_MISSING")?;
    let mut digest = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let n = f.read(&mut buf).map_err(|_| "READ_FAILED")?;
        if n == 0 {
            break;
        }
        digest.update(&buf[..n]);
    }
    if expected.len() != 64
        || !expected.is_ascii()
        || digest.finalize().iter().enumerate().any(|(i, &byte)| {
            u8::from_str_radix(&expected[2 * i..2 * i + 2], 16).ok() != Some(byte)
        })
    {
        return Err("HASH_MISMATCH".into());
    }
    Ok(())
}

struct Owner(PathBuf);
impl Drop for Owner {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[derive(Default)]
struct Journal {
    phase: &'static str,
    boot: u64,
    ready_ms: Option<u128>,
    seq: u64,
    rows: VecDeque<(u64, u64, &'static str, String)>,
    pending: Vec<String>,
}

impl Journal {
    // Work on borrowed log lines. Collapse repeated failures from this boot,
    // keeping the deepest cause and preferring frames outside the JVM/server.
    fn diagnosis(&self, after: u64, limit: usize, filter: &str) -> Value {
        #[derive(Default)]
        struct Incident<'a> {
            count: usize,
            last: u64,
            error: Option<&'a str>,
            cause: Option<&'a str>,
            frame: Option<&'a str>,
            application: Option<&'a str>,
            found: bool,
        }
        let mut incidents = BTreeMap::<&str, Incident>::new();
        let mut group: Option<&mut Incident> = None;
        let mut warnings = 0;
        for (id, boot, kind, line) in &self.rows {
            if *id <= after || *boot != self.boot {
                continue;
            }
            if *kind != "error" {
                warnings += usize::from(*kind == "warn");
                group = None;
                continue;
            }
            let text = line.trim();
            if group.is_none() || text.starts_with('[') {
                let message = text
                    .strip_prefix('[')
                    .and_then(|s| s.split_once(']'))
                    .filter(|(prefix, _)| prefix.contains(':'))
                    .map_or(text, |(_, tail)| tail.trim_start_matches([':', ' ']));
                let item = incidents.entry(message).or_default();
                item.count += 1;
                item.last = *id;
                item.found |= contains(text, filter);
                group = Some(item);
                continue;
            }
            let Some(item) = &mut group else { continue };
            item.found |= contains(text, filter);
            if let Some(frame) = text.strip_prefix("at ") {
                item.frame.get_or_insert(frame);
                if ![
                    "java.",
                    "java/",
                    "jdk.",
                    "jdk/",
                    "sun.",
                    "io.papermc.",
                    "org.bukkit.",
                    "net.minecraft.",
                    "com.mojang.",
                ]
                .iter()
                .any(|prefix| frame.starts_with(prefix))
                {
                    item.application.get_or_insert(frame);
                }
            } else if let Some(cause) = text.strip_prefix("Caused by: ") {
                item.cause = Some(cause);
            } else if !text.starts_with("... ") {
                item.error.get_or_insert(text);
            }
        }
        let mut hits: Vec<_> = incidents.into_iter().filter(|(_, row)| row.found).collect();
        hits.sort_unstable_by_key(|(_, row)| std::cmp::Reverse(row.last));
        let total = hits.len();
        let rows: Vec<_> = hits
            .into_iter()
            .take(limit)
            .map(|(message, row)| {
                let mut out = json!({"message":message,"count":row.count,"last":row.last});
                for (name, value) in [
                    ("exception", row.error),
                    ("cause", row.cause),
                    ("frame", row.application.or(row.frame)),
                ] {
                    if let Some(text) = value {
                        out[name] = text.into();
                    }
                }
                out
            })
            .collect();
        json!({"boot":self.boot,"phase":self.phase,"readyMs":self.ready_ms,"warnings":warnings,
            "incidents":rows,"omitted":total.saturating_sub(limit),"cursor":self.seq,
            "gap":after>self.seq || after<self.seq-self.rows.len() as u64})
    }

    fn matches(kind: &str, level: &str) -> bool {
        level == "all" || kind == "error" || (level == "warn" && kind == "warn")
    }

    fn append(&mut self, text: String) {
        let stack_frame = self
            .rows
            .back()
            .is_some_and(|(_, boot, kind, _)| *boot == self.boot && *kind == "error")
            && (text.trim_start().starts_with("at ")
                || text.contains("... ") && text.ends_with(" more"));
        let kind = if stack_frame
            || ["ERROR", "SEVERE", "Exception", "Caused by:"]
                .iter()
                .any(|s| text.contains(s))
        {
            "error"
        } else if text.contains("WARN") {
            "warn"
        } else {
            "info"
        };
        self.seq += 1;
        if self.rows.len() >= 600 {
            self.rows.pop_front();
        }
        let lower = text.to_ascii_lowercase();
        let text = if [
            "authorization:",
            "bearer ",
            "access_token",
            "refresh_token",
            "access-token",
            "client_secret",
            "apikey=",
            "api_key=",
            "apikey:",
            "api-key:",
            "token=",
            "token:",
            "secret=",
            "password=",
            "password:",
            "xbl3.0",
            "key: \"",
        ]
        .iter()
        .any(|key| lower.contains(key))
        {
            "[sensitive log line withheld]".to_owned()
        } else {
            text
        };
        self.rows.push_back((self.seq, self.boot, kind, text));
    }
}

fn startup_error(text: &str) -> bool {
    // Paper reports enable failures, then continues with the plugin disabled.
    // Generic warnings, plugin chatter and ready strings alone prove nothing.
    text.split_once(" ERROR]: ")
        .is_some_and(|(header, message)| {
            header.starts_with('[')
                && !header.contains(']')
                && [
                    "Error occurred while enabling ",
                    "[AgentObserver] Inactive plugins ",
                    "Error occurred while loading ",
                    "Failed to start the minecraft server",
                    "Encountered an unexpected exception",
                ]
                .iter()
                .any(|prefix| message.starts_with(prefix))
        })
}

fn contains(text: &str, filter: &str) -> bool {
    filter.is_empty() || text.to_lowercase().contains(filter)
}

// Hold the very same profile lease through a planned restart. No request
// file is created for a cold boot, a normal stop or an unexpected exit.
struct Handoff {
    owner: Arc<Owner>,
    session: uuid::Uuid,
    request: PathBuf,
    data: PathBuf,
}

impl Handoff {
    fn request(spec: &Spec, process: &Process) -> Outcome<Self> {
        let owner = process.lease.upgrade().ok_or("LAB_NOT_READY")?;
        let session = process.session;
        let plugins = spec.run.join("plugins");
        let folder = plugins.join("TickbridgeStudio");
        if plugins.is_symlink() || folder.is_symlink() {
            return Err("UNSAFE_PATH".into());
        }
        let request = folder.join(format!("transfer-{session}.request"));
        let data = request.with_extension("bin");
        if data.exists() || data.is_symlink() {
            return Err("HANDOFF_UNAVAILABLE".into());
        }
        File::create_new(&request).map_err(|_| "HANDOFF_UNAVAILABLE")?;
        Ok(Self {
            owner,
            session,
            request,
            data,
        })
    }
}
impl Drop for Handoff {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.request);
        let _ = fs::remove_file(&self.data);
    }
}

pub struct Process {
    lease: std::sync::Weak<Owner>,
    session: uuid::Uuid,
    stop: oneshot::Sender<()>,
    exited: oneshot::Receiver<bool>,
}
pub struct Lab {
    pub studio: Option<crate::studio::Studio>,
    spec: Spec,
    process: Arc<RwLock<Option<Process>>>,
    log: Mutex<Journal>,
    phase: watch::Sender<&'static str>,
    appended: watch::Sender<u64>,
}

impl Lab {
    pub fn new(spec: Spec) -> std::io::Result<Arc<Self>> {
        let studio = spec
            .studio
            .as_ref()
            .map(|_| {
                crate::studio::Studio::load(
                    &spec.run.join("plugins/TickbridgeStudio/config.yml"),
                    spec.revisions,
                )
            })
            .transpose()?;
        Ok(Arc::new(Self {
            studio,
            spec,
            process: Arc::default(),
            log: Mutex::new(Journal {
                phase: "stopped",
                ..Default::default()
            }),
            phase: watch::channel("stopped").0,
            appended: watch::channel(0).0,
        }))
    }
    pub fn status(&self) -> Value {
        let log = lock(&self.log);
        json!({"profile":self.spec.profile,"runId":self.spec.run.file_name().and_then(|f|f.to_str()),"phase":log.phase,
            "boot":log.boot,"readyMs":log.ready_ms,"log":log.seq,"plugins":self.spec.plugins.keys().collect::<Vec<_>>()})
    }
    pub async fn logs(&self, args: Value) -> Outcome {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Query {
            after: Option<u64>,
            #[serde(rename = "waitMs")]
            wait_ms: Option<u64>,
            limit: Option<usize>,
            level: Option<String>,
            contains: Option<String>,
            #[serde(default)]
            diagnose: bool,
        }
        let q: Query = parse(args)?;
        let limit = q.limit.unwrap_or(16);
        let level = q.level.as_deref().unwrap_or("all");
        let filter = q.contains.as_deref().unwrap_or("").to_lowercase();
        if !(1..=64).contains(&limit)
            || !matches!(level, "all" | "warn" | "error")
            || filter.len() > 128
            || (q.diagnose && q.level.is_some())
            || q.wait_ms
                .is_some_and(|ms| ms > 30000 || q.after.is_none() || q.diagnose)
        {
            return Err("INVALID_ARGUMENTS".into());
        }
        let mut timed_out = false;
        if let (Some(after), Some(ms @ 1..)) = (q.after, q.wait_ms) {
            // Subscribe before checking the ring, without holding the
            // journal mutex across a socket/process wait.
            let mut updates = self.appended.subscribe();
            let wait = async {
                let mut scanned = after;
                loop {
                    {
                        let j = lock(&self.log);
                        if after > j.seq
                            || after < j.seq - j.rows.len() as u64
                            || j.phase == "stopped"
                            || j.rows.iter().rev().take_while(|r| r.0 > scanned).any(
                                |(_, _, kind, text)| {
                                    Journal::matches(kind, level) && contains(text, &filter)
                                },
                            )
                        {
                            return;
                        }
                        scanned = j.seq;
                    }
                    if updates.changed().await.is_err() {
                        return;
                    }
                }
            };
            timed_out = timeout(Duration::from_millis(ms), wait).await.is_err();
        }
        let log = lock(&self.log);
        if q.diagnose {
            let mut out = log.diagnosis(q.after.unwrap_or(0), limit, &filter);
            out["pinnedJars"] = json!(self.spec.plugins);
            return Ok(out);
        }
        let matches =
            |kind: &str, text: &str| Journal::matches(kind, level) && contains(text, &filter);
        let after = q.after.unwrap_or_else(|| {
            log.rows
                .iter()
                .rev()
                .filter(|(_, _, kind, text)| matches(kind, text))
                .nth(limit)
                .map_or(log.seq - log.rows.len() as u64, |(id, ..)| *id)
        });
        let mut cursor = after.min(log.seq);
        let mut rows = Vec::new();
        for (id, boot, kind, text) in &log.rows {
            if *id <= after {
                continue;
            }
            cursor = *id;
            if matches(kind, text) {
                rows.push(json!({"id":id,"boot":boot,"kind":kind,"text":text}));
                if rows.len() == limit {
                    break;
                }
            }
        }
        let more = log
            .rows
            .iter()
            .any(|(id, _, kind, text)| *id > cursor && matches(kind, text));
        let mut out = json!({"cursor":if more{cursor}else{log.seq},"more":more,"gap":after>log.seq||after<log.seq-log.rows.len() as u64,"lines":rows});
        if q.wait_ms.is_some() {
            out["timedOut"] = (timed_out && rows.is_empty()).into();
            out["phase"] = log.phase.into();
        }
        Ok(out)
    }
    pub fn ready(&self) -> Outcome<RwLockReadGuard<'_, Option<Process>>> {
        let gate = self.process.try_read().map_err(|_| "LAB_BUSY")?;
        if gate.is_none() || *self.phase.borrow() != "ready" {
            return Err("LAB_NOT_READY".into());
        }
        Ok(gate)
    }
    pub async fn control(self: &Arc<Self>, args: Value, players: &[Arc<Player>]) -> Outcome {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields, rename_all = "camelCase")]
        struct Request {
            op: String,
            request_id: String,
            #[serde(default)]
            keep_edits: bool,
        }
        let Request {
            op,
            request_id,
            keep_edits,
        } = parse(args)?;
        if keep_edits
            && (op != "restart" || !self.spec.revisions || !players.iter().all(|p| p.revisions))
        {
            return Err("HANDOFF_DISABLED".into());
        }
        if request_id.is_empty() || !matches!(op.as_str(), "start" | "stop" | "restart") {
            return Err("INVALID_ARGUMENTS".into());
        }
        let mut guard = self
            .process
            .clone()
            .try_write_owned()
            .map_err(|_| "LAB_BUSY")?;
        let lab = self.clone();
        let players = players.to_vec();
        // Keep ownership through cleanup if the calling client disconnects.
        tokio::spawn(async move {
            let transfer = if keep_edits {
                if *lab.phase.borrow() != "ready" {
                    return Err(Fault::from("LAB_NOT_READY"));
                }
                Some(Handoff::request(
                    &lab.spec,
                    guard.as_ref().ok_or("LAB_NOT_READY")?,
                )?)
            } else {
                None
            };
            if op != "start" || *lab.phase.borrow() == "stopped" {
                for player in &players {
                    let _ = player.leave().await;
                    if !keep_edits {
                        *lock(&player.history) = Default::default();
                    }
                }
                lab.stop(guard.take()).await?;
                if let Some(t) = &transfer
                    && (!t.data.is_file() || t.data.is_symlink())
                {
                    return Err(Fault::from("HANDOFF_MISSING"));
                }
            }
            if op != "stop" && guard.is_none() {
                *guard = Some(lab.start(transfer.as_ref()).await?);
            }
            let mut out = json!({"lab":lab.status()});
            if keep_edits {
                out["editsTransferred"] = true.into();
            }
            Ok(out)
        })
        .await
        .map_err(|_| "LAB_TASK_FAILED")?
    }
    pub async fn shutdown(&self) {
        let mut guard = self.process.write().await;
        let _ = self.stop(guard.take()).await;
    }
    async fn stop(&self, running: Option<Process>) -> Outcome<()> {
        if let Some(proc) = running {
            let _ = proc.stop.send(());
            if !proc.exited.await.unwrap_or(false) {
                return Err("UNCLEAN_SHUTDOWN".into());
            }
        }
        Ok(())
    }
    async fn start(self: &Arc<Self>, transfer: Option<&Handoff>) -> Outcome<Process> {
        let started = Instant::now();
        let spec = self.spec.clone();
        let retained = transfer.map(|t| t.owner.clone());
        let owner = tokio::task::spawn_blocking(move || spec.verify(retained))
            .await
            .map_err(|_| "STAGE_FAILED")??;
        let spec = &self.spec;
        let pin = spec.pin().ok_or("INVALID_PROFILE")?;
        let mut command = Command::new(&spec.java);
        // Do not forward API keys or Java option injection from the MCP
        // client's environment. A pinned plugin still runs as the local user.
        command.env_clear();
        let session = uuid::Uuid::new_v4();
        if spec.revisions {
            command.env("TICKBRIDGE_STUDIO_SESSION", session.to_string());
            if let Some(t) = transfer {
                command.env("TICKBRIDGE_STUDIO_PREVIOUS", t.session.to_string());
            }
        }
        for key in [
            "PATH",
            "SystemRoot",
            "SystemDrive",
            "WINDIR",
            "COMSPEC",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "TEMP",
            "TMP",
            "TMPDIR",
            "HOME",
            "LANG",
            "LC_ALL",
            "TZ",
        ] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        if let Some(home) = spec.java.parent().and_then(Path::parent) {
            command.env("JAVA_HOME", home);
        }
        #[cfg(windows)]
        command.creation_flags(0x0800_0000);
        let relative = spec
            .run
            .strip_prefix(spec.home())
            .map_err(|_| "INVALID_PROFILE")?;
        let mut child = command
            .current_dir(spec.home())
            .kill_on_drop(true)
            .args([
                "-XX:ActiveProcessorCount=4",
                "-Xms384m",
                "-Xmx1400m",
                "-Dterminal.jline=false",
                "-Dterminal.ansi=false",
                "-Dfile.encoding=UTF-8",
                "-jar",
                "paper.jar",
                "--nogui",
                "--plugins",
            ])
            .arg(relative.join("plugins"))
            .arg("--universe")
            .arg(relative.join("worlds"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "JAVA_START_FAILED")?;
        {
            let mut l = lock(&self.log);
            l.phase = "starting";
            l.ready_ms = None;
            l.boot += 1;
            l.pending = vec![
                format!("Loading Paper {}-{}-", pin.server, pin.build),
                format!("Starting Minecraft server on 127.0.0.1:{}", pin.port),
                format!("OBSERVER_READY {}", pin.server),
                "[AgentObserver] PROJECT_READY".into(),
                "For help, type ".into(),
            ];
            if transfer.is_some() {
                l.pending
                    .push("[TickbridgeStudio] STUDIO_TRANSFER_READY".into());
            }
            if spec.plugins.contains_key("LabShop") {
                l.pending.push(format!(
                    "LAB_READY {} {}",
                    pin.server,
                    pin.item.to_uppercase()
                ));
            }
        }
        self.phase.send_replace("starting");
        let mut phase = self.phase.subscribe();
        let out = tokio::spawn(self.clone().drain(child.stdout.take().unwrap(), started));
        let err = tokio::spawn(self.clone().drain(child.stderr.take().unwrap(), started));
        let mut stdin = child.stdin.take().unwrap();
        let lease = Arc::downgrade(&owner);
        let (stop, request) = oneshot::channel();
        let (done, exited) = oneshot::channel();
        let lab = self.clone();
        tokio::spawn(async move {
            let status = tokio::select! {
                result=child.wait()=>result,
                _=request=>{
                    lock(&lab.log).phase="stopping";
                    lab.phase.send_replace("stopping");
                    let _=stdin.write_all(b"stop\n").await;
                    drop(stdin);
                    match timeout(Duration::from_secs(30),child.wait()).await{
                        Ok(v)=>v,
                        Err(_)=>{let _=child.start_kill(); child.wait().await}
                    }
                }
            };
            let _ = tokio::join!(out, err);
            let clean = status.is_ok_and(|s| s.success());
            let mut log = lock(&lab.log);
            log.phase = "stopped";
            log.append(if clean {
                "Paper stopped".into()
            } else {
                "ERROR Paper exited abnormally".into()
            });
            drop(owner);
            lab.appended.send_replace(log.seq);
            lab.phase.send_replace("stopped");
            let _ = done.send(clean);
        });
        let result = timeout(Duration::from_secs(120), async {
            loop {
                match *phase.borrow_and_update() {
                    "ready" => return Ok(()),
                    "failed" | "stopped" => return Err("START_FAILED"),
                    _ => (),
                }
                phase.changed().await.map_err(|_| "START_FAILED")?;
            }
        })
        .await
        .unwrap_or(Err("START_TIMEOUT"));
        let running = Process {
            stop,
            exited,
            lease,
            session,
        };
        if let Err(code) = result {
            let _ = self.stop(Some(running)).await;
            let j = lock(&self.log);
            return Err(Fault(json!({"ok":false,"error":code,
                "pending":j.pending,"diagnosis":j.diagnosis(0,3,""),"detail":"Inspect mc_logs"})));
        }
        Ok(running)
    }

    async fn drain(self: Arc<Self>, pipe: impl AsyncRead + Unpin, started: Instant) {
        let mut lines = BufReader::new(pipe);
        let mut row = Vec::with_capacity(256);
        let home = self.spec.home().to_string_lossy();
        let home = home.strip_prefix(r"\\?\").unwrap_or(&home);
        // stdout can include arbitrary plugin text, including unterminated lines.
        while let Ok(buf) = lines.fill_buf().await {
            if buf.is_empty() {
                break;
            }
            let n = buf.iter().position(|b| *b == b'\n').unwrap_or(buf.len());
            row.extend_from_slice(&buf[..n.min(4096 - row.len())]);
            let newline = n < buf.len();
            lines.consume(n + usize::from(newline));
            if newline {
                let text = String::from_utf8_lossy(&row).replace(home, "<lab>");
                let text: String = text.chars().filter(|c| !c.is_control()).take(600).collect();
                let mut log = lock(&self.log);
                if log.phase == "starting" {
                    log.pending.retain(|needle| !text.contains(needle));
                    if startup_error(&text) {
                        log.phase = "failed";
                        self.phase.send_replace("failed");
                    } else if log.pending.is_empty() {
                        log.phase = "ready";
                        log.ready_ms = Some(started.elapsed().as_millis());
                        self.phase.send_replace("ready");
                    }
                }
                log.append(text);
                self.appended.send_replace(log.seq);
                row.clear();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boot_failure_must_be_a_paper_error() {
        assert!(startup_error(
            "[10:15:12 ERROR]: Error occurred while enabling Demo v2"
        ));
        assert!(!startup_error(
            "[10:15:12 INFO]: Error occurred while enabling Demo v2"
        ));
        assert!(!startup_error(
            "[10:15:12 INFO]: [10:15:12 ERROR]: Error occurred while enabling Demo v2"
        ));
        assert!(!startup_error("[10:15:12 ERROR]: unrelated"));
    }
    #[test]
    fn group_failures_by_message_and_active_boot() {
        let mut j = Journal::default();
        j.append("ERROR old".into());
        j.boot = 1;
        for time in ["12:00:00", "12:01:00"] {
            j.append(format!("[{time} ERROR]: Failed to load widget"));
            j.append("java.lang.IllegalStateException: bad".into());
            j.append("  at java.base/framework.call(Test.java:16)".into());
            j.append("  at toy.Widget.run(Widget.java:7)".into());
            j.append("Caused by: bad config".into());
            j.append("Caused by: missing default".into());
        }
        j.append("WARN degraded".into());
        let out = j.diagnosis(0, 8, "widget.java");
        assert_eq!(out["warnings"], 1);
        assert_eq!(
            out["incidents"],
            json!([{"message":"Failed to load widget","count":2,"last":8,
            "exception":"java.lang.IllegalStateException: bad","cause":"missing default",
            "frame":"toy.Widget.run(Widget.java:7)"}])
        );
        assert_eq!(j.diagnosis(j.seq, 2, "")["incidents"], json!([]));
        assert_eq!(j.diagnosis(0, 2, "old")["incidents"], json!([]));
    }
    #[test]
    fn stack_frames_and_sensitive_logs() {
        let mut j = Journal::default();
        j.append("ERROR example".into());
        j.append("at example.Plugin.run(Plugin.java:18)".into());
        j.append("Authorization: Bearer synthetic".into());
        assert_eq!(j.rows[1].2, "error");
        assert!(!j.rows[2].3.contains("synthetic"));
        assert!(Journal::matches("error", "warn"));
        assert!(!Journal::matches("info", "error"));
    }
}

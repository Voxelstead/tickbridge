use serde::Deserialize;
use std::{
    fs::File,
    io::Read,
    net::{IpAddr, SocketAddr},
};

/// Fixed for this stdio process. A focus can only narrow the operator's grants.
#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum Focus {
    #[default]
    All,
    Design,
    Play,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(skip)]
    pub focus: Focus,
    #[serde(skip)]
    pub structured_only: bool,
    pub lab: Option<crate::lab::Spec>,
    pub version: String,
    host: IpAddr,
    #[serde(default = "port")]
    port: u16,
    auth: String,
    pub players: Vec<String>,
    #[serde(default)]
    pub marker: Option<String>,
    #[serde(default)]
    pub allow: Vec<String>,
    #[serde(default)]
    pub commands: Vec<String>,
    #[serde(default)]
    pub observer: bool,
    #[serde(default, rename = "observerBuild")]
    pub observer_build: Option<i64>,
    #[serde(default)]
    pub schematics: crate::schematic::Files,
    #[serde(default)]
    pub route: Option<String>,
    #[serde(default)]
    pub backend: Option<String>,
}

fn port() -> u16 {
    25565
}

pub fn identifier(name: &str, max: usize) -> bool {
    !name.is_empty()
        && name.len() <= max
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

impl Config {
    pub fn set_focus(&mut self, focus: Focus) {
        self.focus = focus;
        match focus {
            Focus::All => (),
            Focus::Design => {
                self.allow.clear();
                self.commands.clear();
            }
            Focus::Play => self.schematics.write.clear(),
        }
    }

    pub fn read(mode: &str, path: &str) -> Result<Self, Box<dyn std::error::Error>> {
        let mut data = String::new();
        File::open(path)?.take(65537).read_to_string(&mut data)?;
        if data.len() > 65536 {
            return Err("settings exceed 64 KiB".into());
        }
        let mut config: Self = serde_json::from_str(data.trim_start_matches('\u{feff}'))
            .map_err(|e| format!("invalid settings at {}:{}", e.line(), e.column()))?;
        config.validate(mode)?;
        if let Some(spec) = config.lab.as_mut() {
            spec.resolve(
                path,
                &config.version,
                config.port,
                config.observer_build,
                config.host,
            )?;
        }
        Ok(config)
    }
    fn validate(&self, mode: &str) -> Result<(), &'static str> {
        self.schematics.validate()?;
        if self.auth != "offline" || !self.host.is_loopback() || self.port == 0 {
            return Err("use a literal loopback address, offline auth and a nonzero port");
        }
        if !matches!(mode, "--attach" | "--target" | "--check" | "--lab")
            || (mode != "--check" && (mode == "--lab") != self.lab.is_some())
            || (self.lab.is_some()
                && (!self.observer || self.route.is_some() || self.marker.is_none()))
            || (mode == "--attach" && self.observer)
            || (mode == "--target" && !self.observer)
        {
            return Err("select --target only for explicit observer access");
        }
        if self
            .observer_build
            .is_some_and(|n| !self.observer || n <= 0)
        {
            return Err("observerBuild requires an Observer and a positive build number");
        }
        if !(1..=8).contains(&self.players.len())
            || self.players.iter().enumerate().any(|(i, p)| {
                p.len() < 3
                    || !identifier(p, 16)
                    || p.contains('-')
                    || self.players[..i]
                        .iter()
                        .any(|other| p.eq_ignore_ascii_case(other))
            })
        {
            return Err("configure 1 to 8 distinct Java player names");
        }
        if self.marker.as_ref().is_some_and(|s| !identifier(s, 64)) {
            return Err("invalid marker");
        }
        if self.allow.iter().any(|s| {
            !matches!(
                s.as_str(),
                "move" | "inventory" | "interact" | "build" | "chat" | "combat" | "craft"
            )
        }) {
            return Err("unsupported grant");
        }
        if self.commands.len() > 64
            || self.commands.iter().any(|s| {
                s.len() > 128
                    || !s.starts_with('/')
                    || s[1..].split(' ').any(|part| {
                        part.is_empty()
                            || !part
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
                    })
            })
        {
            return Err("commands must be exact and contain only simple words");
        }
        match (self.route.as_deref(), self.backend.as_deref()) {
            (None | Some("direct"), None) => (),
            (Some("via"), Some(v))
                if v != self.version && crate::registry::protocol(v).is_some() => {}
            _ => return Err("invalid route or backend"),
        }
        Ok(())
    }
    pub fn addr(&self) -> SocketAddr {
        SocketAddr::new(self.host, self.port)
    }
    pub fn granted(&self, name: &str) -> bool {
        self.allow.iter().any(|s| s == name)
    }
    pub fn revisions(&self) -> bool {
        self.studio() && self.lab.as_ref().is_some_and(|s| s.revisions)
    }

    pub fn studio(&self) -> bool {
        self.focus == Focus::All
            && self.lab.as_ref().is_some_and(|spec| spec.studio.is_some())
            && self.granted("build")
    }
    pub fn order_item(&self) -> Option<&str> {
        self.lab
            .as_ref()?
            .order_item
            .as_deref()
            .filter(|_| self.granted("inventory") && self.commands.iter().any(|c| c == "/labshop"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fail_closed() {
        let base = serde_json::json!({"host":"127.0.0.1","auth":"offline","players":["Alice"],"version":"26.4.1"});
        for (key, value) in [
            ("players", serde_json::json!(["Alice", "ALICE"])),
            ("host", "10.0.0.1".into()),
            ("observer", true.into()),
            ("commands", serde_json::json!(["/a\n/b"])),
            ("extra", true.into()),
            ("allow", serde_json::json!(["admin"])),
        ] {
            let mut cfg = base.clone();
            cfg[key] = value;
            if let Ok(cfg) = serde_json::from_value::<Config>(cfg) {
                assert!(cfg.validate("--attach").is_err())
            }
        }
        serde_json::from_value::<Config>(base)
            .unwrap()
            .validate("--attach")
            .unwrap();
    }
}

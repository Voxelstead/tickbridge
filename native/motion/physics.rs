//! Player attributes are sparse updates. Decode the complete snapshot
//! before publishing any part of it and do not retain modifier names.
use super::{Input, Registry, invalid, io};
use serde::Serialize;

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Physics {
    pub gravity: f64,
    pub movement_speed: f32,
    pub step: f32,
    pub scale: f32,
    pub jump: f32,
    pub block_reach: f64,
    pub entity_reach: f64,
    pub air_drag: f32,
    pub friction: f32,
    pub bounce: f64,
}
impl Default for Physics {
    fn default() -> Self {
        Self {
            gravity: 0.08,
            movement_speed: 0.1,
            step: 0.6,
            scale: 1.,
            jump: 0.42,
            block_reach: 4.5,
            entity_reach: 3.,
            air_drag: 1.,
            friction: 1.,
            bounce: 0.,
        }
    }
}

fn effective(r: &mut Input<'_>, protocol: i32) -> io::Result<f64> {
    let mut base = r.double()?;
    let mut add = 0.;
    let mut mul = 1.;
    for _ in 0..r.count(1024)? {
        if protocol == 766 {
            r.take(16)?; // UUID until 1.21
        } else {
            r.text(32767)?;
        }
        let amount = r.double()?;
        match r.var()? {
            0 => base += amount,
            1 => add += amount,
            2 => mul *= 1. + amount,
            _ => return Err(invalid("attribute modifier operation")),
        }
    }
    let value = (base + base * add) * mul;
    if !value.is_finite() {
        return Err(invalid("attribute overflow"));
    }
    Ok(value)
}

impl Physics {
    pub fn update(&mut self, r: &mut Input<'_>, db: &Registry) -> io::Result<()> {
        let mut next = *self;
        for _ in 0..r.count(db.attributes.len())? {
            let name = &db.attributes[r.count(db.attributes.len() - 1)?];
            let value = effective(r, db.protocol)?;
            let key = name
                .strip_prefix("generic.")
                .or_else(|| name.strip_prefix("player."))
                .unwrap_or(name);
            match key {
                "movement_speed" => next.movement_speed = value.clamp(0., 1024.) as f32,
                "gravity" => next.gravity = value.clamp(-1., 1.),
                "step_height" => next.step = value.clamp(0., 10.) as f32,
                "scale" => next.scale = value.clamp(0.0625, 16.) as f32,
                "jump_strength" => next.jump = value.clamp(0., 32.) as f32,
                // Dynamic limits may shorten the reviewed survival range.
                "block_interaction_range" => next.block_reach = value.clamp(0., 4.5),
                "entity_interaction_range" => next.entity_reach = value.clamp(0., 3.),
                "friction_modifier" => next.friction = value.clamp(0., 2048.) as f32,
                "air_drag_modifier" => next.air_drag = value.clamp(0., 2048.) as f32,
                "bounciness" => next.bounce = value.clamp(0., 1.),
                _ => {}
            }
        }
        if !r.0.is_empty() {
            return Err(invalid("attribute trailer"));
        }
        *self = next;
        Ok(())
    }

    pub(super) fn horizontal(&self, ground: f32) -> f64 {
        f64::from(modified(ground, self.friction) * modified(0.91, self.air_drag))
    }
    // Cap the route's stride by dry, level walking at terminal speed.
    // These surfaces all have ordinary 0.6 friction. Keep the existing
    // conservative ceiling even under a speed boost. No keyboard model.
    pub fn pace(&self) -> Result<f64, &'static str> {
        let ground = modified(0.6, self.friction);
        let acceleration = self.movement_speed * 0.98 * (0.6 / ground.max(0.6)).powi(3);
        if acceleration < 0.003 {
            return Err("MOVEMENT_RESTRICTED");
        }
        let loss = 1. - self.horizontal(0.6);
        Ok(if loss > 0. {
            (f64::from(acceleration) / loss).min(0.212)
        } else {
            0.212
        })
    }

    pub fn permits_stride(&self, from: crate::state::Point, to: crate::state::Point) -> bool {
        self.scale == 1.
            && self.pace().is_ok_and(|pace| {
                (to[0] - from[0]).hypot(to[2] - from[2]) <= pace + crate::collision::EPS
            })
    }

    pub fn eye(&self) -> f64 {
        f64::from(crate::collision::EYE as f32 * self.scale)
    }
    pub fn vertical(&self) -> f64 {
        f64::from(modified(0.98, self.air_drag))
    }

    /// The impact consumes a fraction of a tick. Since 26.2 restitution
    /// accounts for the gravity and air drag before the contact.
    pub(super) fn rebound(&self, protocol: i32, speed: f64, moved: f64, surface: f32) -> f64 {
        if protocol < 776 {
            return -speed * f64::from(surface);
        }
        let factor = self.bounce.max(f64::from(surface));
        if factor == 0. || -speed <= self.gravity {
            return 0.;
        }
        let elapsed = moved / speed;
        (elapsed * self.gravity - speed) * (1. + elapsed * (self.vertical() - 1.)) * factor
    }
}
fn modified(coefficient: f32, factor: f32) -> f32 {
    (1. - (1. - coefficient) * factor).clamp(0., 1.)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::{text, var};
    #[test]
    fn movement_cap_tracks_modifiers_on_old_and_current_wires() {
        for version in ["1.20.5", "1.21", "1.21.2", "26.4.1"] {
            let db = Registry::load(version).unwrap();
            let id = db
                .attributes
                .iter()
                .position(|k| k == "movement_speed" || k == "generic.movement_speed")
                .unwrap();
            let mut p = Physics::default();
            for (factor, expected) in [
                (0., Some(19)),
                (-0.5, Some(38)),
                (-1., None),
                (1., Some(19)),
            ] {
                let mut packet = vec![1];
                var(&mut packet, id as i32);
                packet.extend(0.1_f64.to_be_bytes());
                packet.push(1);
                if db.protocol == 766 {
                    packet.extend([0; 16]);
                } else {
                    text(&mut packet, "test:walk");
                }
                packet.extend(f64::to_be_bytes(factor));
                packet.push(2);
                p.update(&mut Input(&packet), &db).unwrap();
                assert_eq!(
                    p.pace().ok().map(|limit| (4. / limit).ceil() as u32),
                    expected
                );
            }
        }
        let mut p = Physics {
            air_drag: 0.,
            friction: 0.,
            ..Default::default()
        };
        assert_eq!(p.pace().unwrap(), 0.212);
        p.movement_speed = 0.;
        assert!(p.pace().is_err());
    }

    #[test]
    fn modifier_ids_sparse_updates_and_invalid_trailer() {
        for version in ["1.20.5", "1.21", "1.21.2", "26.4.1"] {
            let db = Registry::load(version).unwrap();
            let id = db
                .attributes
                .iter()
                .position(|k| k.ends_with("gravity"))
                .unwrap();
            let mut input = vec![1];
            var(&mut input, id as i32);
            input.extend(0.04_f64.to_be_bytes());
            input.push(3);
            // Wire order need not match operation order.
            for (op, value) in [(2, 1_f64), (0, 0.01), (1, -0.5)] {
                if db.protocol == 766 {
                    input.extend([op; 16]);
                } else {
                    text(&mut input, &format!("test:{op}"));
                }
                input.extend(value.to_be_bytes());
                input.push(op);
            }
            let mut p = Physics::default();
            let mut bad = input.clone();
            bad.push(0);
            assert!(p.update(&mut Input(&bad), &db).is_err());
            assert!(
                p.update(&mut Input(&input[..input.len() - 1]), &db)
                    .is_err()
            );
            assert_eq!(p, Physics::default());
            p.update(&mut Input(&input), &db).unwrap();
            p.update(&mut Input(&[0]), &db).unwrap();
            assert_eq!(p.gravity, 0.05);
            assert_eq!(p.step, 0.6);
        }
    }
}

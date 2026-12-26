//! Small, deterministic research renderer for Asterfall's *measured* voxels.
//! It approximates lighting, geometry and material patterns. It is not a game client.
use std::{
    env, fs,
    ops::{Add, Mul, Neg, Sub},
    path::Path,
    thread,
};

#[derive(Clone, Copy, Default, Debug)]
struct V(f32, f32, f32);
impl Add for V {
    type Output = V;
    fn add(self, p: V) -> V {
        V(self.0 + p.0, self.1 + p.1, self.2 + p.2)
    }
}
impl Sub for V {
    type Output = V;
    fn sub(self, p: V) -> V {
        V(self.0 - p.0, self.1 - p.1, self.2 - p.2)
    }
}
impl Neg for V {
    type Output = V;
    fn neg(self) -> V {
        V(-self.0, -self.1, -self.2)
    }
}
impl Mul<f32> for V {
    type Output = V;
    fn mul(self, v: f32) -> V {
        V(self.0 * v, self.1 * v, self.2 * v)
    }
}
impl Mul for V {
    type Output = V;
    fn mul(self, p: V) -> V {
        V(self.0 * p.0, self.1 * p.1, self.2 * p.2)
    }
}
const WHITE: V = V(1., 1., 1.);
impl V {
    fn norm(self) -> V {
        self * (1.0 / self.dot(self).max(1.0e-14).sqrt())
    }
    fn dot(self, p: V) -> f32 {
        self.0 * p.0 + self.1 * p.1 + self.2 * p.2
    }
    fn cross(self, p: V) -> V {
        V(
            self.1 * p.2 - self.2 * p.1,
            self.2 * p.0 - self.0 * p.2,
            self.0 * p.1 - self.1 * p.0,
        )
    }
    fn min(self, p: V) -> V {
        V(self.0.min(p.0), self.1.min(p.1), self.2.min(p.2))
    }
    fn max(self, p: V) -> V {
        V(self.0.max(p.0), self.1.max(p.1), self.2.max(p.2))
    }
    fn to_int(self) -> [i32; 3] {
        [
            self.0.floor() as i32,
            self.1.floor() as i32,
            self.2.floor() as i32,
        ]
    }
    fn rgb(self) -> [u8; 3] {
        [self.0, self.1, self.2].map(|x| {
            let v = x.max(0.);
            let y = if v < 0.72 {
                v
            } else {
                0.72 + 0.28 * (1. - (-(v - 0.72) / 0.28).exp())
            };
            (y.sqrt() * 255.0 + 0.5).clamp(0., 255.) as u8
        })
    }
}
fn vec(p: &[i32]) -> V {
    V(p[0] as f32, p[1] as f32, p[2] as f32)
}
fn decode(p: &[u8], f: f32) -> V {
    V(p[0] as f32 * f, p[1] as f32 * f, p[2] as f32 * f)
}
fn linear(c: V) -> V {
    c * c
}
fn lerp(a: V, b: V, t: f32) -> V {
    a + (b - a) * t
}
fn sat(t: f32) -> f32 {
    t.clamp(0., 1.)
}
fn fade(t: f32) -> f32 {
    let s = sat(t);
    s * s * (3. - 2. * s)
}
fn hash(mut a: u32) -> u32 {
    a ^= a >> 16;
    a = a.wrapping_mul(0x7feb352d);
    a ^= a >> 15;
    a = a.wrapping_mul(0x846ca68b);
    a ^ (a >> 16)
}
fn unit(v: u32) -> f32 {
    (v >> 8) as f32 * (1. / 16777216.)
}
fn noise(x: i32, y: i32, z: i32) -> f32 {
    unit(hash(
        (x as u32).wrapping_mul(199999)
            ^ (y as u32).wrapping_mul(11235813)
            ^ (z as u32).wrapping_mul(4537823),
    ))
}
struct Rand(u32);
impl Rand {
    fn next(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        unit(x)
    }
    fn vector(&mut self) -> V {
        let a = std::f32::consts::TAU * self.next();
        let z = 2. * self.next() - 1.;
        let r = (1. - z * z).sqrt();
        V(r * a.sin(), z, r * a.cos())
    }
}
#[derive(Clone, Copy)]
struct Part {
    lo: V,
    hi: V,
    m: u8,
    cap: V,
    side: V,
}
struct Scene {
    size: [i32; 3],
    index: Vec<u16>,
    palette: Vec<Vec<Part>>,
    origin: V,
    lights: Vec<Vec<(V, V)>>,
    bins: [i32; 3],
}
impl Scene {
    fn load(file: &Path) -> Self {
        let bin = fs::read(file).expect("input voxels");
        let mut header = bin[..28]
            .chunks_exact(4)
            .map(|p| i32::from_le_bytes(p.try_into().unwrap()));
        let mut get = || {
            [
                header.next().unwrap(),
                header.next().unwrap(),
                header.next().unwrap(),
            ]
        };
        let origin = vec(&get());
        let size = get();
        let count = header.next().unwrap();
        assert!((1..=2048).contains(&count) && size.iter().all(|n| (1..=256).contains(n)));
        let mut src = &bin[28..];
        let mut palette = vec![];
        for _ in 0..count {
            let n = src[0] as usize;
            src = &src[1..];
            let mut list = vec![];
            for _ in 0..n {
                let lo = decode(src, 1. / 16.);
                let hi = decode(&src[3..], 1. / 16.);
                let cap = decode(&src[7..], 1. / 255.);
                let side = decode(&src[10..], 1. / 255.);
                list.push(Part {
                    lo,
                    hi,
                    m: src[6],
                    cap,
                    side,
                });
                src = &src[13..];
            }
            palette.push(list)
        }
        let index: Vec<u16> = src
            .chunks_exact(2)
            .map(|a| u16::from_le_bytes([a[0], a[1]]))
            .collect();
        assert_eq!(size.iter().product::<i32>() as usize, index.len());
        let bins = size.map(|n| (n + 7) / 8);
        let mut lights = vec![Vec::new(); bins.iter().product::<i32>() as usize];
        for (i, &id) in index.iter().enumerate() {
            let Some(p) = palette[id as usize].iter().find(|p| p.m == 9) else {
                continue;
            };
            let k = i as i32;
            let xyz = [k % size[0], k / (size[0] * size[2]), k / size[0] % size[2]];
            let center = vec(&xyz) + (p.hi + p.lo) * 0.5;
            let light = if p.cap.2 < 0.7 {
                V(1.9, 0.74, 0.22)
            } else {
                V(0.62, 1., 1.16)
            };
            let [x, y, z] = xyz.map(|v| v / 8);
            for b in (y - 1).max(0)..=(y + 1).min(bins[1] - 1) {
                for c in (z - 1).max(0)..=(z + 1).min(bins[2] - 1) {
                    for a in (x - 1).max(0)..=(x + 1).min(bins[0] - 1) {
                        lights[((b * bins[2] + c) * bins[0] + a) as usize].push((center, light));
                    }
                }
            }
        }
        Self {
            size,
            index,
            palette,
            origin,
            lights,
            bins,
        }
    }
}
#[derive(Clone, Copy)]
struct Hit {
    xyz: [i32; 3],
    normal: V,
    part: Part,
    t: f32,
    exit: f32,
}
fn reciprocal(x: f32) -> f32 {
    if x.abs() < 1.0e-9 {
        1.0e9_f32.copysign(x)
    } else {
        1. / x
    }
}
fn sign(v: f32) -> f32 {
    if v < 0. {
        -1.
    } else {
        1.
    }
}
#[inline]
fn range(lo: V, hi: V, org: V, inv: V) -> (V, f32) {
    let u = (lo - org) * inv;
    let v = (hi - org) * inv;
    let m = u.max(v);
    (u.min(v), m.0.min(m.1).min(m.2))
}
fn near(p: V) -> f32 {
    p.0.max(p.1).max(p.2)
}
fn normal(t: V, dir: V) -> V {
    if t.0 > t.1 && t.0 > t.2 {
        V(-sign(dir.0), 0., 0.)
    } else if t.1 > t.2 {
        V(0., -sign(dir.1), 0.)
    } else {
        V(0., 0., -sign(dir.2))
    }
}
impl Scene {
    #[inline]
    fn trace(&self, o: V, d: V, limit: f32, shadow: bool) -> Option<Hit> {
        let inv = V(reciprocal(d.0), reciprocal(d.1), reciprocal(d.2));
        let (entry, exit) = range(V::default(), vec(&self.size), o, inv);
        let mut t = near(entry).max(0.);
        let end = exit.min(limit);
        if t >= end {
            return None;
        }
        let mut q = (o + d * (t + 0.00018)).to_int();
        let dir = [d.0, d.1, d.2].map(|v| if v < 0. { -1 } else { 1 });
        let mut next = std::array::from_fn::<f32, 3, _>(|i| {
            ((q[i] + if dir[i] > 0 { 1 } else { 0 }) as f32 - [o.0, o.1, o.2][i])
                * [inv.0, inv.1, inv.2][i]
        });
        let inc = [inv.0.abs(), inv.1.abs(), inv.2.abs()];
        let size = self.size;
        while t < end
            && q[0] >= 0
            && q[1] >= 0
            && q[2] >= 0
            && q[0] < size[0]
            && q[1] < size[1]
            && q[2] < size[2]
        {
            let index = ((q[1] * size[2] + q[2]) * size[0] + q[0]) as usize;
            let id = self.index[index] as usize;
            if id > 0 {
                let b = vec(&q);
                let mut hit = None;
                let mut closest = end;
                for &part in &self.palette[id] {
                    if shadow && part.m == 7 {
                        continue;
                    }
                    let (axis, leave) = range(b + part.lo, b + part.hi, o, inv);
                    let entry = near(axis);
                    if entry > leave || leave < 0.00005 || entry >= closest || entry < -0.0001 {
                        continue;
                    }
                    hit = Some(Hit {
                        xyz: q,
                        normal: normal(axis, d),
                        part,
                        t: entry,
                        exit: leave,
                    });
                    closest = entry;
                    if shadow {
                        return hit;
                    }
                }
                if hit.is_some() {
                    return hit;
                }
            }
            let axis = if next[0] < next[1] && next[0] < next[2] {
                0
            } else if next[1] < next[2] {
                1
            } else {
                2
            };
            q[axis] += dir[axis];
            t = next[axis];
            next[axis] += inc[axis];
        }
        None
    }
}

fn fbm(u: f32, v: f32) -> f32 {
    let mut x = u;
    let mut y = v;
    let mut s = 0.;
    let mut amp = 0.56;
    for i in 0..5 {
        let a = x.floor() as i32;
        let b = y.floor() as i32;
        let u = fade(x - x.floor());
        let v = fade(y - y.floor());
        let p = noise(a, b, i) * (1. - u) + noise(a + 1, b, i) * u;
        let q = noise(a, b + 1, i) * (1. - u) + noise(a + 1, b + 1, i) * u;
        s += (p * (1. - v) + q * v) * amp;
        (x, y) = (x * 1.72 + y * 1.26 + 36., y * 1.72 - x * 1.26 + 18.);
        amp *= 0.48;
    }
    s
}
fn sky(d: V, u: f32, v: f32, sun: V) -> V {
    let height = d.1;
    let facing = sat(d.dot(sun));
    let horizon = V(0.97, 0.874, 0.78);
    let high = V(0.12, 0.514, 0.766);
    let low = V(0.205, 0.452, 0.68);
    let mut col = if height > 0. {
        lerp(horizon, high, (1. - (-height * 4.8).exp()).powf(0.70))
    } else {
        lerp(horizon, low, (1. - (height * 4.0).exp()).powf(0.83))
    };
    let x = (u + 0.16 * d.0) * 5.2;
    let y = v * 6.1 - 1.08 * height;
    let ripple = fbm(x + 14., y * 1.57 + 9.);
    let shadow = fbm(x - 11.2, y * 1.54 + 9.);
    let f = fade((ripple - 0.487 + (0.5 - v) * 0.082) * 3.0);
    let cloud = lerp(
        V(0.653, 0.8, 0.91),
        V(1.05, 0.96, 0.849),
        sat(0.51 + shadow * 0.87 + height * 0.54),
    );
    col = lerp(col, cloud, f * 0.76);
    col = col + V(0.28, 0.20, 0.07) * facing.powi(9);
    col = col + V(0.48, 0.33, 0.16) * facing.powi(76);
    linear(col)
}
fn surface(hit: Hit, p: V) -> V {
    let part = hit.part;
    let n = hit.normal;
    let [x, y, z] = hit.xyz;
    let local = p - vec(&hit.xyz);
    let (u, v) = if n.1 != 0. {
        (local.0, local.2)
    } else if n.0 != 0. {
        (local.2, local.1)
    } else {
        (local.0, local.1)
    };
    let a = (sat(u) * 15.999) as i32;
    let b = (sat(v) * 15.999) as i32;
    let salt = x * 131 + y * 4319 + z * 109;
    let fleck = noise(a, b, salt);
    let patch = noise(a / 4, b / 4, salt + 5);
    let seam = a == 0 || a == 15 || b == 0 || b == 15;
    let mut col = if n.1 > 0. { part.cap } else { part.side };
    let mut light = 1. + (noise(x, y, z) - 0.5) * 0.09 + (fleck - 0.5) * 0.065;
    match part.m {
        1 => {
            let mortar = b == 0 || b == 8 || ((a + if b > 7 { 7 } else { 0 }) % 16 == 0);
            if mortar {
                light *= 0.91
            }
            if b == 7 || b == 15 {
                light *= 1.045
            }
            light += (patch - 0.5) * 0.07;
        }
        2 => {
            light += (noise(a, b / 6, salt) - 0.5) * 0.18;
            if n.1 > 0. {
                let radius = (a - 8).abs().max((b - 8).abs());
                if radius % 3 == 0 {
                    light *= 0.88
                }
            }
        }
        3 => {
            light += 0.12 * (noise(a / 5, b, salt) - 0.5);
            if b % 4 == 0 {
                light *= 0.83
            }
            if b % 4 == 3 {
                light *= 1.04
            }
        }
        4 => {
            if seam {
                light *= 0.86
            }
            if a == 1 || b == 14 {
                light *= 1.14
            }
            if a + b > 22 {
                light *= 1.06
            }
        }
        5 | 6 => {
            light += (patch - 0.5) * 0.31 + (fleck - 0.5) * 0.11;
            if part.m == 6 && noise(a / 3, b / 3, salt) > 0.84 {
                col = V(1., 0.52, 0.72)
            }
        }
        7 => {
            if seam {
                light *= 1.33
            }
        }
        8 => {
            if n.1 <= 0. && b < 11 + (fleck * 3.) as i32 {
                col = V(0.52, 0.345, 0.225)
            }
            light += (patch - 0.5) * 0.15;
        }
        9 => light *= 1.08,
        10 => {
            if (a + b) % 2 == 0 {
                light *= 0.944
            }
        }
        11 => light = 1. + (fleck - 0.5) * 0.035,
        12 if n.1 == 0. => {
            if !seam && b != 8 && b != 7 {
                let t = noise(a / 2, b / 8, salt);
                col = if t < 0.3 {
                    V(0.7, 0.22, 0.12)
                } else if t < 0.55 {
                    V(0.11, 0.47, 0.4)
                } else if t < 0.78 {
                    V(0.34, 0.19, 0.23)
                } else {
                    V(0.19, 0.39, 0.58)
                };
                if b == 2 || b == 13 {
                    col = V(0.86, 0.65, 0.28);
                }
                if a % 2 == 0 {
                    light *= 0.65;
                }
            }
        }
        13 | 14 => {
            let frame = V(0.285, 0.153, 0.117);
            if n.1 > 0. && part.m == 13 {
                col = if a % 5 == 0 || b % 5 == 0 {
                    frame
                } else {
                    V(0.88, 0.56, 0.31)
                }
            } else if seam || b == 12 {
                col = frame;
            } else if ((a == 5 || a == 10) && (3..=10).contains(&b))
                || ((3..=7).contains(&a) && (9..=10).contains(&b))
            {
                col = if b > 7 { V(0.68, 0.73, 0.77) } else { frame };
            } else if b % 4 == 0 {
                light *= 0.76;
            }
        }
        _ => light += (patch - 0.5) * 0.13,
    }
    linear(col * light)
}
impl Scene {
    fn light(&self, p: V, n: V, xyz: [i32; 3]) -> V {
        let [x, y, z] = xyz.map(|v| v / 8);
        let id = ((y * self.bins[2] + z) * self.bins[0] + x) as usize;
        let mut col = V::default();
        for &(lamp, c) in &self.lights[id] {
            let d = lamp - p;
            let q = d.dot(d);
            if q >= 28. || n.dot(d) < 0. {
                continue;
            }
            let dist = q.sqrt().max(0.01);
            let dir = d * (1. / dist);
            let t = dir.dot(n).max(0.) * (1. - q / 28.) / (1. + q * 0.4);
            if t > 0.02 && self.trace(p, dir, dist - 0.57, true).is_none() {
                col = col + c * t
            }
        }
        col
    }
    fn shade(&self, o: V, d: V, sun: V, sky: V, rng: &mut Rand, fog: f32) -> V {
        let mut start = o;
        let mut total = 0.;
        let mut through = WHITE;
        let mut accum = V::default();
        for layer in 0..5 {
            let Some(hit) = self.trace(start, d, 800., false) else {
                return accum + sky * through;
            };
            let pos = start + d * hit.t;
            let part = hit.part;
            let base = surface(hit, pos);
            let n = hit.normal;
            let p = pos + n * 0.0007;
            let direct = (sun + rng.vector() * 0.055).norm();
            let cos = n.dot(direct);
            let sun_ray = if cos > 0. && self.trace(p, direct, 164., true).is_none() {
                cos
            } else {
                0.
            };
            let diffuse = (n + rng.vector()).norm();
            let mut ao = 1.;
            let mut bounce = V::default();
            if let Some(h) = self.trace(p, diffuse, 9., true) {
                let t = sat(1. - h.t / 9.);
                ao = 1. - t * t * 0.90;
                if h.part.m == 9 {
                    bounce = h.part.cap * 1.15
                } else {
                    bounce = linear(h.part.cap) * (0.28 * t)
                }
            }
            let hemisphere = lerp(
                V(0.35, 0.25, 0.275),
                V(0.51, 0.68, 0.94),
                sat(0.59 + 0.41 * n.1),
            );
            let sky_light = hemisphere * (0.15 + 0.69 * ao);
            let lit =
                sky_light + V(1.32, 1.10, 0.82) * sun_ray + self.light(p, n, hit.xyz) + bounce;
            let mut color = base * lit;
            if part.m == 9 {
                color = base * V(1.95, 1.68, 1.25) + V(0.25, 0.13, 0.055)
            }
            if part.m == 4 || part.m == 7 {
                let h = (direct - d).norm();
                color = color + V(1., 0.9, 0.77) * (n.dot(h).max(0.).powi(24) * sun_ray * 0.7);
            }
            if part.m == 5 || part.m == 6 || part.m == 8 {
                color = color + base * (sat(-cos) * 0.28)
            }
            let depth = total + hit.t;
            let haze = 1. - (-fog * depth * depth).exp();
            color = lerp(color, V(0.728, 0.769, 0.89), haze.min(0.66));
            if part.m != 7 || layer == 4 {
                return accum + through * color;
            }
            let reflection = 0.27 + 0.27 * (1. + d.dot(n)).max(0.).powi(3);
            accum = accum + through * color * reflection;
            through = through * lerp(WHITE, part.side, 0.27) * (1. - reflection);
            start = start + d * (hit.exit + 0.0004);
            total += hit.exit;
        }
        accum
    }
}
fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    assert_eq!(
        args.len(),
        17,
        "scene rgb w h samples XYZeye XYZtarget hFov orthoWidth sunXYZ fog"
    );
    let scene = Scene::load(Path::new(&args[0]));
    let numbers: Vec<f32> = args[2..]
        .iter()
        .map(|n| n.parse().expect("number"))
        .collect();
    let [width, height, samples] = [0, 1, 2].map(|i| numbers[i] as usize);
    assert!(
        (64..=8192).contains(&width)
            && (48..=8192).contains(&height)
            && (1..=512).contains(&samples)
    );
    let v = |i: usize| V(numbers[i], numbers[i + 1], numbers[i + 2]);
    let eye = v(3) - scene.origin;
    let forward = (v(6) - v(3)).norm();
    let right = forward.cross(V(0., 1., 0.)).norm();
    let up = right.cross(forward).norm();
    let f = (numbers[9].to_radians() * 0.5).tan() * 2.;
    let span = numbers[10];
    let sun = v(11).norm();
    let fog = numbers[14];
    let mut output = vec![0u8; width * height * 3];
    let n = thread::available_parallelism()
        .map_or(4, usize::from)
        .clamp(1, 5);
    let rows = height.div_ceil(n);
    thread::scope(|s| {
        for (page, chunk) in output.chunks_mut(rows * width * 3).enumerate() {
            let world = &scene;
            s.spawn(move || {
                for (i, pixel) in chunk.chunks_exact_mut(3).enumerate() {
                    let x = i % width;
                    let y = page * rows + i / width;
                    let mut rng = Rand(hash((y * width + x + 183274) as u32) | 1);
                    let u = (x as f32 + 0.5) / width as f32;
                    let v = (y as f32 + 0.5) / height as f32;
                    let h = (0.5 - v) * height as f32 / width as f32;
                    let aim = right * (u - 0.5) + up * h;
                    let bg = sky((forward + aim * f).norm(), u, 0.5 - h * 1.5, sun);
                    let mut sum = V::default();
                    for j in 0..samples {
                        let dx = (j as f32 + rng.next()) / samples as f32;
                        let dy = (0.618034 * j as f32 + rng.next() * 0.17).fract();
                        let offset =
                            aim + (right * (dx - 0.5) + up * (dy - 0.5)) * (1. / width as f32);
                        let (start, dir) = if span > 0. {
                            (eye + offset * span, forward)
                        } else {
                            (eye, (forward + offset * f).norm())
                        };
                        sum = sum + world.shade(start, dir, sun, bg, &mut rng, fog);
                    }
                    let c = sum * (1. / samples as f32);
                    let luminance = c.dot(V(0.2126, 0.7152, 0.0722));
                    let vivid = lerp(WHITE * luminance, c, 1.12);
                    let vignette = 1. - 0.19 * ((u - 0.5).powi(2) + (v - 0.5).powi(2));
                    pixel.copy_from_slice(&(vivid * vignette).rgb());
                }
            });
        }
    });
    fs::write(&args[1], output).unwrap();
}

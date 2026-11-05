//! Cône de vision des joueurs, coupé par la géométrie de la map et par les smokes,
//! en tenant compte des smokes cassées par une HE ou par le spam.
//!
//! Le maillage de collision vient d'awpy-data (`<map>.mesh`, format « AWMH »), téléchargé par
//! `scripts/download_geometry.py` dans `app/geometry/`. Pour chaque joueur vivant, on lance des
//! rayons horizontaux à hauteur des yeux sur le champ de vision ; la distance du premier impact
//! de chaque rayon donne un polygone de visibilité 2D, que l'interface dessine.
use crate::demo::ParsedMatch;
use crate::model::*;
use parry3d::math::Vector;
use parry3d::query::{Ray, RayCast};
use parry3d::shape::TriMesh;
use std::path::PathBuf;

/// Ticks entre deux images de vision : 4 => 16 images/s, interpolées côté interface.
pub const VISION_STEP: i32 = 4;
pub const RAYS: usize = 64;
/// Champ de vision horizontal, en degrés, centré sur le yaw.
pub const FOV: f32 = 90.0;
pub const RANGE: f32 = 2500.0;
const SMOKE_RADIUS: f32 = 144.0;
const EYE_STANDING: f32 = 64.0;
const EYE_DUCKING: f32 = 46.0;

/// Dossier des maillages. shortcut: chemin du dépôt figé à la compilation, à remplacer par
/// les ressources Tauri (`bundle.resources`) quand on distribuera l'application.
fn geometry_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../geometry")
}

/// Charge `<map>.mesh` (en-tête : "AWMH", version 1, nb sommets, nb triangles ; puis sommets
/// f32 x3 et triangles u32 x3, little endian) et construit son BVH.
pub fn load_mesh(map: &str) -> Result<TriMesh, String> {
    let path = geometry_dir().join(format!("{map}.mesh"));
    let d = std::fs::read(&path).map_err(|_| {
        format!("Géométrie absente pour {map} : lancez scripts/download_geometry.py ({})", path.display())
    })?;
    parse_mesh(&d).map_err(|e| format!("{}: {e}", path.display()))
}

fn parse_mesh(d: &[u8]) -> Result<TriMesh, String> {
    let u32_at = |o: usize| u32::from_le_bytes(d[o..o + 4].try_into().unwrap());
    if d.len() < 16 || &d[..4] != b"AWMH" || u32_at(4) != 1 {
        return Err("format de maillage inconnu (attendu AWMH v1)".into());
    }
    let (nv, nt) = (u32_at(8) as usize, u32_at(12) as usize);
    let tris_at = 16 + nv * 12;
    if d.len() < tris_at + nt * 12 {
        return Err("maillage tronqué".into());
    }
    let f = |o: usize| f32::from_le_bytes(d[o..o + 4].try_into().unwrap());
    let verts = (0..nv).map(|i| Vector::new(f(16 + i * 12), f(20 + i * 12), f(24 + i * 12))).collect();
    let tris: Vec<[u32; 3]> = (0..nt)
        .map(|i| {
            let o = tris_at + i * 12;
            [u32_at(o), u32_at(o + 4), u32_at(o + 8)]
        })
        .filter(|t| t.iter().all(|&v| (v as usize) < nv))
        .collect();
    TriMesh::new(verts, tris).map_err(|e| format!("maillage invalide : {e:?}"))
}

/// Vision d'un round, en binaire (Float32Array côté interface) :
/// [tick de la 1re image, nb d'images, VISION_STEP, RAYS, FOV, puis images * joueurs * RAYS
/// distances]. Rayon i à l'angle yaw - FOV/2 + i * FOV/(RAYS-1). Joueur mort ou absent : 0.
pub fn round_vision(m: &ParsedMatch, mesh: &TriMesh, round: usize) -> Option<Vec<u8>> {
    round_vision_with(m, mesh, round, true)
}

/// `breaks` = false : smokes toujours pleines (pour mesurer l'apport du modèle, voir probe).
pub fn round_vision_with(m: &ParsedMatch, mesh: &TriMesh, round: usize, breaks: bool) -> Option<Vec<u8>> {
    let info = &m.info;
    let r = info.rounds.get(round)?;
    let n = info.players.len();
    let first = (r.start_tick.max(0) + VISION_STEP - 1) / VISION_STEP * VISION_STEP;
    let last = r.official_end_tick.min((m.frame_count as i32 - 1) * FRAME_STEP);
    if last < first {
        return None;
    }
    let count = ((last - first) / VISION_STEP + 1) as usize;
    let tr = info.tickrate;
    let smokes: Vec<RoundSmoke> = info
        .nades
        .iter()
        .enumerate()
        .filter(|(_, g)| g.round == round)
        .filter_map(|(i, g)| smoke_span(g, tr).map(|(start, end)| RoundSmoke { idx: i, x: g.x, y: g.y, z: g.z, start, end }))
        .collect();
    // HE du round : (explosion, x, y, z)
    let hes: Vec<(i32, f32, f32, f32)> = info
        .nades
        .iter()
        .filter(|g| breaks && g.kind == "he" && g.round == round)
        .filter_map(|g| Some((g.detonate_tick?, g.x, g.y, g.z)))
        .collect();
    // Balles à travers les smokes du round : (tick, joueur, index de la smoke)
    let shots: Vec<(i32, usize, usize)> = info
        .smoke_shots
        .chunks(4)
        .filter(|_| breaks)
        .map(|c| (c[0] as i32, c[1] as usize, c[2] as usize))
        .filter(|s| smokes.iter().any(|k| k.idx == s.2))
        .collect();

    let per_frame = n * RAYS;
    let mut dist = vec![0f32; count * per_frame];
    let threads = std::thread::available_parallelism().map_or(4, |t| t.get());
    let chunk = count.div_ceil(threads).max(1);
    std::thread::scope(|sc| {
        for (c, out) in dist.chunks_mut(chunk * per_frame).enumerate() {
            let (smokes, hes, shots) = (&smokes, &hes, &shots);
            sc.spawn(move || {
                for (k, frame_out) in out.chunks_mut(per_frame).enumerate() {
                    let tick = first + ((c * chunk + k) as i32) * VISION_STEP;
                    let base = (tick / FRAME_STEP) as usize * n * PLAYER_FIELDS;
                    let active: Vec<SmokeState> = smokes
                        .iter()
                        .filter(|s| tick >= s.start && tick <= s.end)
                        .map(|s| SmokeState::at(s, tick, hes, shots, n))
                        .collect();
                    for slot in 0..n {
                        let p = &m.frames[base + slot * PLAYER_FIELDS..][..PLAYER_FIELDS];
                        let fl = p[7] as u32;
                        if fl & flags::ALIVE == 0 || p[4] <= 0.0 {
                            continue;
                        }
                        let feet = p[2];
                        let eye = feet + if fl & flags::DUCKING != 0 { EYE_DUCKING } else { EYE_STANDING };
                        // smokes qui bloquent ce joueur : à sa hauteur, et pas cassées par son propre spam
                        let blocking: Vec<&SmokeState> = active
                            .iter()
                            .filter(|s| !s.spammed_by[slot] && eye > s.z - 60.0 && eye < s.z + SMOKE_HEIGHT)
                            .collect();
                        for (i, d) in frame_out[slot * RAYS..][..RAYS].iter_mut().enumerate() {
                            let a = (p[3] - FOV / 2.0 + FOV * i as f32 / (RAYS - 1) as f32).to_radians();
                            let (dx, dy) = (a.cos(), a.sin());
                            let mut t = reach(mesh, p[0], p[1], feet, eye, dx, dy);
                            for s in &blocking {
                                if let Some(h) = s.block(p[0], p[1], dx, dy) {
                                    t = t.min(h);
                                }
                            }
                            *d = t;
                        }
                    }
                }
            });
        }
    });

    let mut out: Vec<f32> = Vec::with_capacity(5 + dist.len());
    out.extend_from_slice(&[first as f32, count as f32, VISION_STEP as f32, RAYS as f32, FOV]);
    out.extend_from_slice(&dist);
    Some(out.iter().flat_map(|v| v.to_le_bytes()).collect())
}

/// Inclinaisons (degrés) essayées au-dessus d'une marche ou d'un escalier qui monte.
const UP_PITCHES: [f32; 3] = [3.0, 6.0, 10.0];

/// Portée horizontale d'un rayon. Le rayon horizontal à hauteur des yeux bute sur le haut d'un
/// escalier qui monte, alors que le joueur voit par-dessus : si le sol juste derrière l'obstacle est
/// plus haut que ses pieds mais sous ses yeux (marche, escalier, rampe), on lève un peu le rayon,
/// jusqu'à la hauteur de la tête d'un joueur debout sur ce sol plus haut.
fn reach(mesh: &TriMesh, x: f32, y: f32, feet: f32, eye: f32, dx: f32, dy: f32) -> f32 {
    let flat = Ray::new(Vector::new(x, y, eye), Vector::new(dx, dy, 0.0));
    let Some(t) = mesh.cast_local_ray(&flat, RANGE, false) else { return RANGE };
    // sol juste derrière l'obstacle
    let probe = Ray::new(Vector::new(x + dx * (t + 16.0), y + dy * (t + 16.0), eye + 40.0), Vector::new(0.0, 0.0, -1.0));
    let Some(down) = mesh.cast_local_ray(&probe, 200.0, false) else { return t };
    let floor = eye + 40.0 - down;
    if floor < feet + 16.0 || floor >= eye {
        return t;
    }
    // tête d'un joueur debout sur ce sol, par rapport à nos yeux
    let head = floor + EYE_STANDING - eye;
    let mut best = t;
    for p in UP_PITCHES {
        let (c, s) = (p.to_radians().cos(), p.to_radians().sin());
        let ray = Ray::new(Vector::new(x, y, eye), Vector::new(dx * c, dy * c, s));
        let cap = head / p.to_radians().tan();
        let hit = mesh.cast_local_ray(&ray, RANGE, false).map_or(RANGE, |h| h * c);
        best = best.max(hit.min(cap));
    }
    best.min(RANGE)
}

// ---------- smokes cassées ----------
// Valeurs approchées, à recaler sur le jeu (voir `probe --check-smokes`). Miroir dans render.ts.

/// Trou ouvert par une HE qui explose dans une smoke : rayon, puis durée avant qu'il soit rebouché.
const HE_HOLE_RADIUS: f32 = 130.0;
const HE_HOLE_TICKS: i32 = 192; // 3 s
/// Un joueur voit à travers une smoke s'il y a tiré au moins SPAM_MIN balles dans la dernière seconde.
const SPAM_MIN: usize = 2;
const SPAM_TICKS: i32 = 64;
const SMOKE_HEIGHT: f32 = 200.0;
/// Au-delà, une balle ne compte plus pour casser une smoke.
const MAX_SHOT_RANGE: f32 = 3000.0;

/// (éclatement, fin) d'une smoke qui a éclaté.
fn smoke_span(g: &Nade, tickrate: i32) -> Option<(i32, i32)> {
    let d = g.detonate_tick.filter(|_| g.kind == "smoke")?;
    Some((d, g.end_tick.unwrap_or(d + 18 * tickrate)))
}

struct RoundSmoke {
    /// index dans `MatchInfo::nades`
    idx: usize,
    x: f32,
    y: f32,
    z: f32,
    start: i32,
    end: i32,
}

/// État d'une smoke à un tick : trous laissés par les HE, joueurs qui la spamment.
struct SmokeState {
    x: f32,
    y: f32,
    z: f32,
    holes: Vec<(f32, f32, f32)>,
    spammed_by: Vec<bool>,
}

impl SmokeState {
    fn at(s: &RoundSmoke, tick: i32, hes: &[(i32, f32, f32, f32)], shots: &[(i32, usize, usize)], players: usize) -> SmokeState {
        let holes = hes
            .iter()
            .filter(|h| h.0 >= s.start && tick >= h.0 && tick - h.0 < HE_HOLE_TICKS)
            .filter(|h| (h.1 - s.x).hypot(h.2 - s.y) < SMOKE_RADIUS + HE_HOLE_RADIUS && (h.3 - s.z).abs() < SMOKE_HEIGHT)
            .map(|h| (h.1, h.2, he_hole_radius(tick - h.0)))
            .collect();
        let mut count = vec![0usize; players];
        for sh in shots {
            if sh.2 == s.idx && tick >= sh.0 && tick - sh.0 < SPAM_TICKS && sh.1 < players {
                count[sh.1] += 1;
            }
        }
        SmokeState { x: s.x, y: s.y, z: s.z, holes, spammed_by: count.iter().map(|&c| c >= SPAM_MIN).collect() }
    }

    /// Distance où le rayon 2D est arrêté par la smoke (hors des trous), None s'il passe.
    fn block(&self, ox: f32, oy: f32, dx: f32, dy: f32) -> Option<f32> {
        let (t0, t1) = chord(ox, oy, dx, dy, self.x, self.y, SMOKE_RADIUS)?;
        let mut t = t0.max(0.0);
        while t <= t1 {
            let (px, py) = (ox + dx * t, oy + dy * t);
            if !self.holes.iter().any(|h| (px - h.0).powi(2) + (py - h.1).powi(2) < h.2 * h.2) {
                return Some(t);
            }
            t += 8.0;
        }
        None
    }
}

/// Le trou reste ouvert la moitié du temps, puis se rebouche.
fn he_hole_radius(age: i32) -> f32 {
    HE_HOLE_RADIUS * (2.0 * (1.0 - age as f32 / HE_HOLE_TICKS as f32)).min(1.0)
}

/// Balles qui traversent une smoke active : [tick, joueur, index de la smoke, yaw] aplati.
/// Tir = (tick, joueur, [origine x, y, z, pitch, yaw]). shortcut: les murs entre le tireur et la
/// smoke sont ignorés (le maillage n'est pas chargé au parsing) ; rare en pratique.
pub fn smoke_shots(shots: &[(i32, usize, [f32; 5])], nades: &[Nade], tickrate: i32) -> Vec<f32> {
    let spans: Vec<(usize, i32, i32)> =
        nades.iter().enumerate().filter_map(|(i, g)| smoke_span(g, tickrate).map(|(d, e)| (i, d, e))).collect();
    let mut out = vec![];
    for &(tick, p, [x, y, z, pitch, yaw]) in shots {
        let (dx, dy) = (yaw.to_radians().cos(), yaw.to_radians().sin());
        // pitch > 0 : regard vers le bas ; descente par unité horizontale
        let slope = pitch.clamp(-89.0, 89.0).to_radians().tan();
        for &(i, d, e) in &spans {
            let g = &nades[i];
            if tick < d || tick > e {
                continue;
            }
            let Some((t0, t1)) = chord(x, y, dx, dy, g.x, g.y, SMOKE_RADIUS) else { continue };
            // tireur dans la smoke, ou trop loin : ne compte pas
            if t0 <= 0.0 || t0 > MAX_SHOT_RANGE {
                continue;
            }
            let zm = z - slope * (t0 + t1) / 2.0;
            // une balle peut traverser plusieurs smokes à la suite : elle compte pour chacune
            if zm > g.z - 20.0 && zm < g.z + SMOKE_HEIGHT {
                out.extend_from_slice(&[tick as f32, p as f32, i as f32, yaw]);
            }
        }
    }
    out
}

/// Entrée et sortie du rayon 2D (dx, dy unitaire) dans le cercle, si la sortie est devant.
fn chord(ox: f32, oy: f32, dx: f32, dy: f32, cx: f32, cy: f32, r: f32) -> Option<(f32, f32)> {
    let (lx, ly) = (cx - ox, cy - oy);
    let b = lx * dx + ly * dy;
    let disc = b * b - (lx * lx + ly * ly - r * r);
    if disc < 0.0 {
        return None;
    }
    let q = disc.sqrt();
    (b + q > 0.0).then_some((b - q, b + q))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rayon_coupe_par_un_mur_et_une_smoke() {
        // un mur dans le plan x = 100
        let mut d = b"AWMH".to_vec();
        for v in [1u32, 4, 2] {
            d.extend(v.to_le_bytes());
        }
        for v in [[100.0f32, -50.0, -50.0], [100.0, 50.0, -50.0], [100.0, 50.0, 50.0], [100.0, -50.0, 50.0]] {
            v.iter().for_each(|f| d.extend(f.to_le_bytes()));
        }
        for t in [[0u32, 1, 2], [0, 2, 3]] {
            t.iter().for_each(|i| d.extend(i.to_le_bytes()));
        }
        let mesh = parse_mesh(&d).unwrap();
        let ray = Ray::new(Vector::new(0.0, 0.0, 0.0), Vector::new(1.0, 0.0, 0.0));
        assert!((mesh.cast_local_ray(&ray, RANGE, false).unwrap() - 100.0).abs() < 1e-3);
        let away = Ray::new(Vector::new(0.0, 0.0, 0.0), Vector::new(-1.0, 0.0, 0.0));
        assert!(mesh.cast_local_ray(&away, RANGE, false).is_none());

        assert_eq!(chord(0.0, 0.0, 1.0, 0.0, 300.0, 0.0, 144.0), Some((156.0, 444.0)));
        assert_eq!(chord(0.0, 0.0, -1.0, 0.0, 300.0, 0.0, 144.0), None);
        assert_eq!(chord(0.0, 0.0, 1.0, 0.0, 50.0, 0.0, 144.0), Some((-94.0, 194.0)));
        assert!(parse_mesh(b"NOPE").is_err());
    }

    #[test]
    fn smoke_cassee_par_une_he_et_par_le_spam() {
        let mut s = SmokeState { x: 300.0, y: 0.0, z: 0.0, holes: vec![], spammed_by: vec![false] };
        assert_eq!(s.block(0.0, 0.0, 1.0, 0.0), Some(156.0));
        // trou de HE au centre : le rayon y entre mais bute sur le bord encore plein
        s.holes.push((300.0, 0.0, 130.0));
        assert_eq!(s.block(0.0, 0.0, 1.0, 0.0), Some(156.0));
        // trou qui couvre toute la traversée : le rayon passe
        s.holes[0].2 = 200.0;
        assert_eq!(s.block(0.0, 0.0, 1.0, 0.0), None);
        assert_eq!(he_hole_radius(0), HE_HOLE_RADIUS);
        assert_eq!(he_hole_radius(HE_HOLE_TICKS), 0.0);

        let nades = [Nade {
            kind: "smoke".into(),
            thrower: None,
            round: 0,
            throw_tick: 0,
            detonate_tick: Some(0),
            end_tick: Some(1000),
            x: 500.0,
            y: 0.0,
            z: 0.0,
            path: vec![],
        }];
        // tir horizontal à hauteur des yeux : traverse ; vers le sol : non ; à l'opposé : non
        let shot = |pitch: f32, yaw: f32| (10, 0, [0.0, 0.0, 64.0, pitch, yaw]);
        assert_eq!(smoke_shots(&[shot(0.0, 0.0)], &nades, 64), vec![10.0, 0.0, 0.0, 0.0]);
        assert!(smoke_shots(&[shot(45.0, 0.0)], &nades, 64).is_empty());
        assert!(smoke_shots(&[shot(0.0, 180.0)], &nades, 64).is_empty());
    }
}

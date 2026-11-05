//! Cône de vision des joueurs, coupé par la géométrie de la map et par les smokes.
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
    let info = &m.info;
    let r = info.rounds.get(round)?;
    let n = info.players.len();
    let first = (r.start_tick.max(0) + VISION_STEP - 1) / VISION_STEP * VISION_STEP;
    let last = r.official_end_tick.min((m.frame_count as i32 - 1) * FRAME_STEP);
    if last < first {
        return None;
    }
    let count = ((last - first) / VISION_STEP + 1) as usize;
    // Smokes du round : (x, y, z au sol, début, fin).
    let smokes: Vec<(f32, f32, f32, i32, i32)> = info
        .nades
        .iter()
        .filter(|g| g.kind == "smoke" && g.round == round)
        .filter_map(|g| {
            let d = g.detonate_tick?;
            Some((g.x, g.y, g.z, d, g.end_tick.unwrap_or(d + 18 * info.tickrate)))
        })
        .collect();

    let per_frame = n * RAYS;
    let mut dist = vec![0f32; count * per_frame];
    let threads = std::thread::available_parallelism().map_or(4, |t| t.get());
    let chunk = count.div_ceil(threads).max(1);
    std::thread::scope(|s| {
        for (c, out) in dist.chunks_mut(chunk * per_frame).enumerate() {
            let smokes = &smokes;
            s.spawn(move || {
                for (k, frame_out) in out.chunks_mut(per_frame).enumerate() {
                    let tick = first + ((c * chunk + k) as i32) * VISION_STEP;
                    let base = (tick / FRAME_STEP) as usize * n * PLAYER_FIELDS;
                    let active: Vec<_> = smokes.iter().filter(|s| tick >= s.3 && tick <= s.4).collect();
                    for slot in 0..n {
                        let p = &m.frames[base + slot * PLAYER_FIELDS..][..PLAYER_FIELDS];
                        let fl = p[7] as u32;
                        if fl & flags::ALIVE == 0 || p[4] <= 0.0 {
                            continue;
                        }
                        let eye = p[2] + if fl & flags::DUCKING != 0 { EYE_DUCKING } else { EYE_STANDING };
                        for (i, d) in frame_out[slot * RAYS..][..RAYS].iter_mut().enumerate() {
                            let a = (p[3] - FOV / 2.0 + FOV * i as f32 / (RAYS - 1) as f32).to_radians();
                            let (dx, dy) = (a.cos(), a.sin());
                            let ray = Ray::new(Vector::new(p[0], p[1], eye), Vector::new(dx, dy, 0.0));
                            let mut t = mesh.cast_local_ray(&ray, RANGE, false).unwrap_or(RANGE);
                            for s in &active {
                                // la smoke : un cylindre de 144 u de rayon, posé au sol
                                if eye > s.2 - 60.0 && eye < s.2 + 220.0 {
                                    if let Some(h) = ray_circle(p[0], p[1], dx, dy, s.0, s.1, SMOKE_RADIUS) {
                                        t = t.min(h);
                                    }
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

/// Premier point (t >= 0) où le rayon 2D (dx, dy unitaire) entre dans le cercle ; 0 s'il part de dedans.
fn ray_circle(ox: f32, oy: f32, dx: f32, dy: f32, cx: f32, cy: f32, r: f32) -> Option<f32> {
    let (lx, ly) = (cx - ox, cy - oy);
    let c = lx * lx + ly * ly - r * r;
    if c <= 0.0 {
        return Some(0.0);
    }
    let b = lx * dx + ly * dy;
    let disc = b * b - c;
    (b > 0.0 && disc >= 0.0).then(|| b - disc.sqrt())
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

        assert_eq!(ray_circle(0.0, 0.0, 1.0, 0.0, 300.0, 0.0, 144.0), Some(156.0));
        assert_eq!(ray_circle(0.0, 0.0, -1.0, 0.0, 300.0, 0.0, 144.0), None);
        assert_eq!(ray_circle(0.0, 0.0, 1.0, 0.0, 50.0, 0.0, 144.0), Some(0.0));
        assert!(parse_mesh(b"NOPE").is_err());
    }
}

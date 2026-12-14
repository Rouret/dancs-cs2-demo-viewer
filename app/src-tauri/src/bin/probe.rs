//! Sonde de développement : parse une démo comme l'application et affiche un résumé.
//! Usage : cargo run --release --bin probe -- <demo.dem> [--export <dossier>]
use cs_viewer_lib::demo;
use cs_viewer_lib::model::*;
use std::time::Instant;

/// Version du format d'export, décrit dans docs/demo-export.md. À augmenter quand un champ ou un
/// fichier change de sens, de place ou disparaît ; pas quand un champ s'ajoute au JSON.
const EXPORT_VERSION: u32 = 1;

/// info.json : les infos du match, précédées de la version du format.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Export {
    format_version: u32,
    #[serde(flatten)]
    info: MatchInfo,
}

fn main() {
    let path = std::env::args().nth(1).expect("chemin de la démo");
    let t = Instant::now();
    let m = demo::parse_with_progress(std::path::Path::new(&path), &|p| {
        println!("  [{:>5.2}s] {:>3.0}% -> {:>3.0}%  {}", t.elapsed().as_secs_f64(), p.done * 100.0, p.next * 100.0, p.stage)
    })
    .expect("parse");
    let i = &m.info;
    println!("parse total : {:.2}s", t.elapsed().as_secs_f64());
    println!("flashs : {} joueurs aveuglés, {} sans lanceur", i.blinds.len() / 4, i.blinds.chunks(4).filter(|b| b[2] < 0.0).count());
    println!("map {} | {} images | {} objets", i.map, m.frame_count, i.items.len());
    for p in &i.players {
        println!("  joueur {} {}", p.steamid, p.name);
    }
    for r in &i.rounds {
        let k = i.kills.iter().filter(|k| k.round == r.num as usize - 1).count();
        let n = i.nades.iter().filter(|n| n.round == r.num as usize - 1).count();
        println!(
            "  round {:>2} [{:>6}..{:>6}..{:>6}..{:>6}] {:<3} {:<22} {:>2}-{:<2} CT={} kills={} grenades={} equip CT={} T={}",
            r.num, r.start_tick, r.freeze_end_tick, r.end_tick, r.official_end_tick, r.winner, r.reason,
            r.score_ct, r.score_t, r.ct_team, k, n, r.equip_ct, r.equip_t
        );
    }
    let mut kinds = std::collections::BTreeMap::new();
    for n in &i.nades {
        let e = kinds.entry(n.kind.clone()).or_insert((0, 0, 0));
        e.0 += 1;
        if n.detonate_tick.is_some() {
            e.1 += 1;
        }
        if n.end_tick.is_some() {
            e.2 += 1;
        }
    }
    println!("grenades (total, éclatées, avec fin) : {kinds:?}");
    println!("bombe : {}", i.bomb.iter().map(|b| format!("{}@{}", b.kind, b.tick)).collect::<Vec<_>>().join(" "));
    println!("kills sans tueur : {}", i.kills.iter().filter(|k| k.attacker.is_none()).count());
    let bytes = m.round_frames(0).unwrap();
    println!("round 1 : {} octets", bytes.len());
    // contrôle : état du 1er joueur au freeze end du round 1
    let r = &i.rounds[0];
    let fi = (r.freeze_end_tick / FRAME_STEP) as usize * i.players.len() * PLAYER_FIELDS;
    let f = &m.frames[fi..fi + PLAYER_FIELDS];
    let item = |v: f32| i.items[v as usize].clone();
    println!(
        "{} : pos=({:.0},{:.0},{:.0}) yaw={:.0} hp={} armure={} $={} flags={} arme={} inv={:?}",
        i.players[0].name, f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], item(f[8]),
        f[9..].iter().filter(|v| **v > 0.0).map(|v| item(*v)).collect::<Vec<_>>()
    );
    println!("items : {:?}", i.items);

    // maillages téléchargés par scripts/download_geometry.py
    let geometry = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../geometry");

    // --export <dossier> : écrit info.json + round_<n>.bin + vision_<n>.bin (format : docs/demo-export.md).
    let args: Vec<String> = std::env::args().collect();
    if let Some(k) = args.iter().position(|a| a == "--export") {
        let dir = std::path::PathBuf::from(&args[k + 1]);
        std::fs::create_dir_all(&dir).unwrap();
        // id = nom du fichier : le chemin local de la démo ne part pas dans l'export
        let info = MatchInfo { id: i.file_name.clone(), ..i.clone() };
        let json = serde_json::to_vec(&Export { format_version: EXPORT_VERSION, info }).unwrap();
        std::fs::write(dir.join("info.json"), json).unwrap();
        for r in 0..i.rounds.len() {
            std::fs::write(dir.join(format!("round_{r}.bin")), m.round_frames(r).unwrap()).unwrap();
        }
        // cônes de vision, si la géométrie de la map est téléchargée
        match cs_viewer_lib::vision::load_mesh(&geometry, &i.map) {
            Ok(mesh) => {
                let t = Instant::now();
                for r in 0..i.rounds.len() {
                    let v = cs_viewer_lib::vision::round_vision(&m, &mesh, r).unwrap();
                    std::fs::write(dir.join(format!("vision_{r}.bin")), v).unwrap();
                }
                println!("vision : {:.2}s pour {} rounds", t.elapsed().as_secs_f64(), i.rounds.len());
            }
            Err(e) => println!("vision ignorée : {e}"),
        }
        println!("exporté dans {}", dir.display());
    }

    // --ray <joueur> <tick> : rayon horizontal brut contre cône calculé (escaliers, marches)
    if let Some(k) = args.iter().position(|a| a == "--ray") {
        use parry3d::math::Vector;
        use parry3d::query::{Ray, RayCast};
        let mesh = cs_viewer_lib::vision::load_mesh(&geometry, &i.map).unwrap();
        let slot: usize = args[k + 1].parse().unwrap();
        let tick: i32 = args[k + 2].parse().unwrap();
        let f = &m.frames[(tick / FRAME_STEP) as usize * i.players.len() * PLAYER_FIELDS + slot * PLAYER_FIELDS..];
        println!("{} ({:.0},{:.0},{:.0}) yaw {:.0}", i.players[slot].name, f[0], f[1], f[2], f[3]);
        let v = cs_viewer_lib::vision::round_vision(&m, &mesh, i.rounds.iter().position(|r| tick <= r.official_end_tick).unwrap()).unwrap();
        let v: Vec<f32> = v.chunks(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
        let fi = ((tick - v[0] as i32) / v[2] as i32) as usize;
        let rays = &v[5 + (fi * i.players.len() + slot) * 64..][..64];
        for a in [-40.0f32, -20.0, 0.0, 20.0, 40.0] {
            let y = (f[3] + a).to_radians();
            let ray = Ray::new(Vector::new(f[0], f[1], f[2] + 64.0), Vector::new(y.cos(), y.sin(), 0.0));
            let flat = mesh.cast_local_ray(&ray, 2500.0, false).unwrap_or(2500.0);
            println!("  {a:>4}° : horizontal {flat:>4.0} | cône {:>4.0}", rays[((a + 45.0) / 90.0 * 63.0).round() as usize]);
        }
    }

    // --check-smokes : sur les kills « à travers la smoke », le cône du tueur atteint-il la victime,
    // avec smokes toujours pleines puis avec le modèle de smokes cassées ?
    if args.iter().any(|a| a == "--check-smokes") {
        let mesh = cs_viewer_lib::vision::load_mesh(&geometry, &i.map).expect("géométrie");
        println!("smokes cassées : {} balles à travers une smoke", i.smoke_shots.len() / 4);
        let n = i.players.len();
        let pos = |slot: usize, tick: i32| {
            let f = &m.frames[(tick / FRAME_STEP) as usize * n * PLAYER_FIELDS + slot * PLAYER_FIELDS..];
            (f[0], f[1], f[3])
        };
        let mut seen = [0, 0];
        let mut total = 0;
        for (r, _) in i.rounds.iter().enumerate() {
            let ks: Vec<_> = i.kills.iter().filter(|k| k.round == r && k.through_smoke).collect();
            if ks.is_empty() {
                continue;
            }
            for (b, breaks) in [false, true].into_iter().enumerate() {
                let v = cs_viewer_lib::vision::round_vision_with(&m, &mesh, r, breaks).unwrap();
                let v: Vec<f32> = v.chunks(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
                let (first, step, rays, fov) = (v[0] as i32, v[2] as i32, v[3] as usize, v[4]);
                for k in &ks {
                    let (Some(a), Some(vi)) = (k.attacker, k.victim) else { continue };
                    let tv = first + (k.tick - 2 - first) / step * step;
                    let (ax, ay, yaw) = pos(a, tv);
                    let (vx, vy, _) = pos(vi, k.tick - 2);
                    let rel = ((vy - ay).atan2(vx - ax).to_degrees() - yaw + 540.0) % 360.0 - 180.0;
                    if b == 0 {
                        total += 1;
                    }
                    if rel.abs() > fov / 2.0 {
                        continue;
                    }
                    let ray = ((rel + fov / 2.0) / fov * (rays - 1) as f32).round() as usize;
                    let d = v[5 + (((tv - first) / step) as usize * n + a) * rays + ray];
                    let dv = (vx - ax).hypot(vy - ay);
                    let ok = d >= dv - 40.0;
                    if ok {
                        seen[b] += 1;
                    }
                    if breaks {
                        let shots = i.smoke_shots.chunks(4).filter(|s| s[1] as usize == a && k.tick - s[0] as i32 >= 0 && k.tick - (s[0] as i32) < 64).count();
                        // distance du premier mur vers la victime, sans aucune smoke
                        use parry3d::query::{Ray, RayCast};
                        let f = &m.frames[(tv / FRAME_STEP) as usize * n * PLAYER_FIELDS + a * PLAYER_FIELDS..];
                        let dir = parry3d::math::Vector::new((vx - ax) / dv, (vy - ay) / dv, 0.0);
                        let ray = Ray::new(parry3d::math::Vector::new(ax, ay, f[2] + 64.0), dir);
                        let wall = mesh.cast_local_ray(&ray, 2500.0, false).unwrap_or(2500.0);
                        println!(
                            "  r{:>2} t{} {} -> {} {:<10} rel {:>4.0}° dist {:>4.0} rayon {:>4.0} mur {:>4.0} balles/1s {} {}",
                            r + 1, k.tick, i.players[a].name, i.players[vi].name, k.weapon, rel, dv, d, wall, shots,
                            if ok { "VU" } else { "-" }
                        );
                    }
                }
            }
        }
        println!("kills à travers la smoke : {total} | victime visible : {} sans le modèle, {} avec", seen[0], seen[1]);
    }
}

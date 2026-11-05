//! Sonde de développement : parse une démo comme l'application et affiche un résumé.
//! Usage : cargo run --release --bin probe -- <demo.dem>
use cs_viewer_lib::demo;
use cs_viewer_lib::model::*;
use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).expect("chemin de la démo");
    let t = Instant::now();
    let m = demo::parse_with_progress(std::path::Path::new(&path), &|p| {
        println!("  [{:>5.2}s] {:>3.0}% -> {:>3.0}%  {}", t.elapsed().as_secs_f64(), p.done * 100.0, p.next * 100.0, p.stage)
    })
    .expect("parse");
    let i = &m.info;
    println!("parse total : {:.2}s", t.elapsed().as_secs_f64());
    println!("map {} | {} images | {} objets", i.map, m.frame_count, i.items.len());
    for p in &i.players {
        println!("  joueur {} {}", p.steamid, p.name);
    }
    for r in &i.rounds {
        let k = i.kills.iter().filter(|k| k.round == r.num as usize - 1).count();
        let n = i.nades.iter().filter(|n| n.round == r.num as usize - 1).count();
        println!(
            "  round {:>2} [{:>6}..{:>6}..{:>6}..{:>6}] {:<3} {:<22} {:>2}-{:<2} CT={} kills={} grenades={}",
            r.num, r.start_tick, r.freeze_end_tick, r.end_tick, r.official_end_tick, r.winner, r.reason,
            r.score_ct, r.score_t, r.ct_team, k, n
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

    // --export <dossier> : écrit info.json + round_<n>.bin pour le mode navigateur (dev).
    let args: Vec<String> = std::env::args().collect();
    if let Some(k) = args.iter().position(|a| a == "--export") {
        let dir = std::path::PathBuf::from(&args[k + 1]);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("info.json"), serde_json::to_vec(&m.info).unwrap()).unwrap();
        for r in 0..i.rounds.len() {
            std::fs::write(dir.join(format!("round_{r}.bin")), m.round_frames(r).unwrap()).unwrap();
        }
        // cônes de vision, si la géométrie de la map est téléchargée
        match cs_viewer_lib::vision::load_mesh(&i.map) {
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
}

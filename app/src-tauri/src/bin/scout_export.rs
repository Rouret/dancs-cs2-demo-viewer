//! Export de dev pour le mode navigateur : la bibliothèque et le scouting de quelques démos.
//! Usage : cargo run --release --bin scout_export -- ../public/dev-demo <a.dem> <b.dem>…
//! Écrit library.json et scouting.json, lus par Library.tsx et Scouting.tsx hors de Tauri.
use cs_viewer_lib::{cache, demo};
use std::path::Path;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (out, demos) = args.split_first().expect("dossier de sortie puis démos");
    let tmp = std::env::temp_dir().join("dancs-scout-export");
    for d in demos {
        let mut parsed = demo::parse_with_progress(Path::new(d), &|_| {}).expect("parse");
        parsed.info.id = d.clone();
        cache::save(&tmp, Path::new(d), &parsed).expect("cache");
        println!("{d}");
    }
    let out = Path::new(out);
    std::fs::create_dir_all(out).unwrap();
    std::fs::write(out.join("library.json"), serde_json::to_vec(&cache::library(&tmp)).unwrap()).unwrap();
    std::fs::write(out.join("scouting.json"), serde_json::to_vec(&cache::scout(&tmp, demos)).unwrap()).unwrap();
    cache::clear(&tmp).unwrap();
}

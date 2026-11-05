//! Outil de dev : rounds de chaque démo, parsés exactement comme dans le viewer, une ligne JSON par démo.
//! Usage : cargo run --release --features dev-tools --bin round_keys -- <a.dem> [<b.dem> ...]
use cs_viewer_lib::{demo, dev_tools};
use std::path::Path;

fn main() {
    let mut failed = false;
    for arg in std::env::args().skip(1) {
        let p = Path::new(&arg);
        match demo::parse(p).and_then(|m| dev_tools::round_keys(p, &m)) {
            Ok(r) => println!("{}", serde_json::to_string(&r).unwrap()),
            Err(e) => {
                eprintln!("{arg} : {e}");
                failed = true;
            }
        }
    }
    std::process::exit(failed as i32);
}

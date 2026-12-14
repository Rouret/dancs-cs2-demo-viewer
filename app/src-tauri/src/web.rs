//! Entrée WebAssembly de la version navigateur, appelée par src/lib/web.worker.ts.
//!
//! Le Worker réserve la place de la démo (`demo_alloc`), y copie le fichier, puis lance `demo_parse`.
//! Tout revient par `emit` : la page garde les résultats, et la mémoire du moteur est rendue avec le Worker.
use crate::demo;
use std::path::Path;

/// Types de messages, miroir de web.worker.ts.
const PROGRESS: u32 = 0;
const INFO: u32 = 1;
const ROUND: u32 = 2;
const ERROR: u32 = 3;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    /// `ptr` n'est valable que pendant l'appel : le Worker copie.
    #[link_name = "emit"]
    fn js_emit(kind: u32, ptr: *const u8, len: usize);
}

fn emit(kind: u32, bytes: &[u8]) {
    unsafe { js_emit(kind, bytes.as_ptr(), bytes.len()) }
}

/// Place pour une démo de `len` octets, ou null si la mémoire manque.
#[unsafe(no_mangle)]
extern "C" fn demo_alloc(len: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::new();
    if v.try_reserve_exact(len).is_err() {
        return std::ptr::null_mut();
    }
    std::mem::ManuallyDrop::new(v).as_mut_ptr()
}

/// Parse la démo copiée à `ptr` (rendu par `demo_alloc(len)`), puis émet ses infos et les images de chaque round.
#[unsafe(no_mangle)]
unsafe extern "C" fn demo_parse(ptr: *const u8, len: usize) {
    std::panic::set_hook(Box::new(|p| emit(ERROR, format!("demoParseFailed: {p}").as_bytes())));
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    let progress = |p| emit(PROGRESS, &serde_json::to_vec(&p).unwrap());
    match demo::parse_bytes(bytes, Path::new(""), &progress) {
        Ok(m) => {
            emit(INFO, &serde_json::to_vec(&m.info).unwrap());
            for round in 0..m.info.rounds.len() {
                emit(ROUND, &m.round_frames(round).unwrap_or_default());
            }
        }
        Err(e) => emit(ERROR, e.as_bytes()),
    }
}

/// L'aléa ne sert qu'aux tables de hachage, sur une démo choisie par le visiteur : une graine fixe suffit.
#[unsafe(no_mangle)]
unsafe extern "Rust" fn __getrandom_v03_custom(dest: *mut u8, len: usize) -> Result<(), getrandom::Error> {
    unsafe { std::ptr::write_bytes(dest, 42, len) };
    Ok(())
}

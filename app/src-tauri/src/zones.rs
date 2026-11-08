//! Zones de la map (data/zones/<map>.json), lues et écrites par l'éditeur de zones (F3).
use std::path::{Path, PathBuf};

/// Racine du dépôt. shortcut: chemin figé à la compilation, le .exe portable ne lit les zones que sur la machine du build ; embarquer data/zones si on le distribue.
fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

fn zones_path(map: &str) -> Result<PathBuf, String> {
    // le nom vient de l'interface : on refuse tout ce qui pourrait sortir de data/zones/
    if map.is_empty() || !map.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(format!("Nom de map invalide : {map}"));
    }
    Ok(repo().join("data").join("zones").join(format!("{map}.json")))
}

/// Contenu brut de data/zones/<map>.json (None si aucune zone n'a encore été dessinée).
#[tauri::command]
pub fn zones_load(map: String) -> Result<Option<String>, String> {
    let p = zones_path(&map)?;
    if !p.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(&p).map(Some).map_err(|e| format!("Lecture de {} : {e}", p.display()))
}

/// Écrit data/zones/<map>.json (via un fichier temporaire : un plantage ne laisse jamais un fichier à moitié écrit).
#[tauri::command]
pub fn zones_save(map: String, json: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("JSON invalide : {e}"))?;
    let p = zones_path(&map)?;
    std::fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

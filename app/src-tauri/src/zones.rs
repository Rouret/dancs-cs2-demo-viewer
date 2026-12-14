//! Zones de la map (data/zones/<map>.json), lues et écrites par l'éditeur de zones (F3).
use std::path::{Path, PathBuf};

/// Dossier data/zones du dépôt qui contient le .exe. shortcut: aucune zone hors du dépôt ; embarquer data/zones si on les distribue.
fn zones_dir(exe: &Path) -> Option<PathBuf> {
    exe.ancestors().map(|d| d.join("data").join("zones")).find(|d| d.is_dir())
}

/// None hors du dépôt.
fn zones_path(map: &str) -> Result<Option<PathBuf>, String> {
    // le nom vient de l'interface : on refuse tout ce qui pourrait sortir de data/zones/
    if map.is_empty() || !map.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(format!("Nom de map invalide : {map}"));
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(zones_dir(&exe).map(|d| d.join(format!("{map}.json"))))
}

/// Contenu brut de data/zones/<map>.json (None si aucune zone n'a encore été dessinée).
#[tauri::command]
pub fn zones_load(map: String) -> Result<Option<String>, String> {
    let Some(p) = zones_path(&map)?.filter(|p| p.exists()) else { return Ok(None) };
    std::fs::read_to_string(&p).map(Some).map_err(|e| format!("Lecture de {} : {e}", p.display()))
}

/// Écrit data/zones/<map>.json (via un fichier temporaire : un plantage ne laisse jamais un fichier à moitié écrit).
#[tauri::command]
pub fn zones_save(map: String, json: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("JSON invalide : {e}"))?;
    let p = zones_path(&map)?.ok_or("Dossier data/zones introuvable : le .exe n'est pas dans le dépôt")?;
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_zones_only_inside_the_repository() {
        assert!(zones_path("de_mirage").unwrap().is_some_and(|p| p.ends_with("data/zones/de_mirage.json")));
        assert_eq!(zones_dir(Path::new("C:/ailleurs/DanCS.exe")), None);
        assert!(zones_path("../x").is_err());
    }
}

//! Outils internes de préparation des données d'entraînement (classification des strats T).
//! Compilé seulement avec la feature `dev-tools` (`npm run tauri:tools`) : rien de ce module
//! n'est dans le build normal, et le code produit n'en dépend pas.
use crate::demo::ParsedMatch;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// Racine du dépôt. shortcut: chemin figé à la compilation, valable tant que l'outil ne tourne qu'en dev.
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

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    std::io::copy(&mut f, &mut h).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", h.finalize()))
}

/// Rounds d'une démo tels que le viewer les voit. Clé d'un round = (sha256, freeze_end_tick).
#[derive(Serialize)]
pub struct DemoRounds {
    pub path: String,
    pub sha256: String,
    pub map: String,
    pub rounds: Vec<RoundKey>,
}

#[derive(Serialize)]
pub struct RoundKey {
    pub freeze_end_tick: i32,
    pub end_tick: i32,
    pub winner: String,
    pub ct_team: String,
    pub t_team: String,
}

pub fn round_keys(path: &Path, m: &ParsedMatch) -> Result<DemoRounds, String> {
    Ok(DemoRounds {
        path: path.display().to_string(),
        sha256: sha256_file(path)?,
        map: m.info.map.clone(),
        rounds: m
            .info
            .rounds
            .iter()
            .map(|r| RoundKey {
                freeze_end_tick: r.freeze_end_tick,
                end_tick: r.end_tick,
                winner: r.winner.clone(),
                ct_team: r.ct_team.clone(),
                t_team: r.t_team.clone(),
            })
            .collect(),
    })
}

/// Propositions automatiques (source 'auto') de data/labels.db pour une démo, dernière taxonomie.
#[derive(Serialize)]
pub struct AutoLabels {
    /// Définition de la taxonomie (JSON), pour séparer dimensions jugées et calculées.
    pub taxonomy: String,
    /// [freeze_end_tick, dimension, valeur JSON, confiance]
    pub labels: Vec<(i64, String, String, f64)>,
}

#[tauri::command]
pub async fn auto_labels(path: String) -> Result<AutoLabels, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = repo().join("data").join("labels.db");
        if !db.exists() {
            return Err("data/labels.db absent : lancer scripts/autolabel.py".into());
        }
        let sha = sha256_file(Path::new(&path))?;
        let con = rusqlite::Connection::open_with_flags(&db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| e.to_string())?;
        let (version, taxonomy): (i64, String) = con
            .query_row("SELECT version, definition_json FROM taxonomies ORDER BY version DESC LIMIT 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(|e| format!("Aucune taxonomie dans labels.db : {e}"))?;
        let mut q = con
            .prepare(
                "SELECT freeze_end_tick, dimension, value_json, auto_confidence FROM labels \
                 WHERE demo_id = ?1 AND taxonomy_version = ?2 AND source = 'auto' ORDER BY id",
            )
            .map_err(|e| e.to_string())?;
        let labels = q
            .query_map(rusqlite::params![sha, version], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(AutoLabels { taxonomy, labels })
    })
    .await
    .map_err(|e| e.to_string())?
}

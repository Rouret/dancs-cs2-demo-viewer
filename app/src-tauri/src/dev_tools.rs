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

// ---------- labels (data/labels.db, écrit par scripts/autolabel.py et par le mode label) ----------

fn open_db(read_only: bool) -> Result<rusqlite::Connection, String> {
    let db = repo().join("data").join("labels.db");
    if !db.exists() {
        return Err("data/labels.db absent : lancer scripts/autolabel.py".into());
    }
    let flags = if read_only {
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY
    } else {
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE
    };
    rusqlite::Connection::open_with_flags(&db, flags).map_err(|e| e.to_string())
}

fn err(e: rusqlite::Error) -> String {
    e.to_string()
}

/// Propositions automatiques et labels humains courants d'une démo, dernière taxonomie.
#[derive(Serialize)]
pub struct AutoLabels {
    pub demo_id: String,
    pub taxonomy_version: i64,
    /// Définition de la taxonomie (JSON), pour séparer dimensions jugées et calculées.
    pub taxonomy: String,
    /// [freeze_end_tick, dimension, valeur JSON, confiance, model_version]
    pub labels: Vec<(i64, String, String, f64, String)>,
    /// Dernier label humain par round et dimension : [freeze_end_tick, dimension, valeur JSON]
    pub human: Vec<(i64, String, String)>,
}

#[tauri::command]
pub async fn auto_labels(path: String) -> Result<AutoLabels, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let con = open_db(true)?;
        let demo_id = sha256_file(Path::new(&path))?;
        let (version, taxonomy): (i64, String) = con
            .query_row("SELECT version, definition_json FROM taxonomies ORDER BY version DESC LIMIT 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .map_err(|e| format!("Aucune taxonomie dans labels.db : {e}"))?;
        let labels = con
            .prepare(
                "SELECT freeze_end_tick, dimension, value_json, auto_confidence, model_version FROM labels \
                 WHERE demo_id = ?1 AND taxonomy_version = ?2 AND source = 'auto' ORDER BY id",
            )
            .map_err(err)?
            .query_map(rusqlite::params![demo_id, version], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        let human = con
            .prepare(
                "SELECT freeze_end_tick, dimension, value_json FROM labels l WHERE demo_id = ?1 AND taxonomy_version = ?2 \
                 AND source IN ('human', 'migrated') AND id = (SELECT MAX(id) FROM labels m WHERE m.demo_id = l.demo_id \
                 AND m.freeze_end_tick = l.freeze_end_tick AND m.dimension = l.dimension \
                 AND m.taxonomy_version = l.taxonomy_version AND m.source IN ('human', 'migrated'))",
            )
            .map_err(err)?
            .query_map(rusqlite::params![demo_id, version], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        Ok(AutoLabels { demo_id, taxonomy_version: version, taxonomy, labels, human })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct QueueItem {
    pub demo_id: String,
    pub freeze_end_tick: i64,
    pub round_num: i64,
    pub blind: bool,
    /// Chemin complet du .dem (demos/hf/<hf_path>).
    pub path: String,
    /// Déjà labellisé dans ce lot avec la dernière taxonomie (executeType ou skip présent).
    pub done: bool,
}

#[derive(Serialize)]
pub struct Queue {
    pub batch_id: i64,
    pub items: Vec<QueueItem>,
}

/// Rounds du dernier lot, regroupés par démo (ouvrir une démo coûte quelques secondes) puis dans l'ordre des rounds.
#[tauri::command]
pub fn batch_queue() -> Result<Queue, String> {
    let con = open_db(true)?;
    let batch_id: i64 = con
        .query_row("SELECT MAX(batch_id) FROM batches", [], |r| r.get::<_, Option<i64>>(0))
        .map_err(err)?
        .ok_or("Aucun lot : lancer scripts/select_batch.py")?;
    let hf = repo().join("demos").join("hf");
    let items = con
        .prepare(
            "SELECT b.demo_id, b.freeze_end_tick, r.round_num, b.blind, d.hf_path, \
             EXISTS (SELECT 1 FROM labels l WHERE l.demo_id = b.demo_id AND l.freeze_end_tick = b.freeze_end_tick \
                     AND l.batch_id = b.batch_id AND l.source IN ('human', 'migrated') \
                     AND l.dimension IN ('executeType', 'skip') \
                     AND l.taxonomy_version = (SELECT MAX(version) FROM taxonomies)) \
             FROM batch_rounds b JOIN rounds r USING (demo_id, freeze_end_tick) JOIN demos d USING (demo_id) \
             WHERE b.batch_id = ?1 \
             ORDER BY (SELECT MIN(c.priority) FROM batch_rounds c WHERE c.batch_id = b.batch_id AND c.demo_id = b.demo_id), \
                      r.round_num",
        )
        .map_err(err)?
        .query_map([batch_id], |r| {
            let hf_path: String = r.get(4)?;
            Ok(QueueItem {
                demo_id: r.get(0)?,
                freeze_end_tick: r.get(1)?,
                round_num: r.get(2)?,
                blind: r.get(3)?,
                path: hf.join(&hf_path).to_string_lossy().to_string(),
                done: r.get(5)?,
            })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(Queue { batch_id, items })
}

/// Un label humain, tel qu'envoyé par le mode label.
#[derive(serde::Deserialize, Serialize)]
pub struct LabelRow {
    pub demo_id: String,
    pub freeze_end_tick: i64,
    pub dimension: String,
    pub value_json: String,
    pub taxonomy_version: i64,
    pub author: String,
    pub model_version: Option<String>,
    pub auto_confidence: Option<f64>,
    /// Proposition du moment (affichée, ou masquée en aveugle).
    pub proposed_json: Option<String>,
    pub human_confidence: String,
    pub batch_id: Option<i64>,
}

/// Enregistre les labels d'un round : d'abord dans data/labels/human.jsonl (versionné, la seule copie qui
/// survit à la perte de labels.db), puis dans labels.db. Append-only : une correction pointe vers la ligne remplacée.
#[tauri::command]
pub fn labels_save(rows: Vec<LabelRow>) -> Result<(), String> {
    use std::io::Write;
    for r in &rows {
        serde_json::from_str::<serde_json::Value>(&r.value_json)
            .map_err(|e| format!("{} : JSON invalide : {e}", r.dimension))?;
    }
    let mut con = open_db(false)?;
    let now: String =
        con.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')", [], |r| r.get(0)).map_err(err)?;

    let dir = repo().join("data").join("labels");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("human.jsonl"))
        .map_err(|e| e.to_string())?;
    for r in &rows {
        let mut v = serde_json::to_value(r).map_err(|e| e.to_string())?;
        v["created_at"] = now.clone().into();
        writeln!(f, "{v}").map_err(|e| e.to_string())?;
    }
    f.sync_all().map_err(|e| e.to_string())?;

    let tx = con.transaction().map_err(err)?;
    for r in &rows {
        tx.execute(
            "INSERT INTO labels (demo_id, freeze_end_tick, dimension, value_json, taxonomy_version, source, author, \
             model_version, auto_confidence, proposed_json, human_confidence, batch_id, created_at, supersedes) \
             VALUES (?1, ?2, ?3, ?4, ?5, 'human', ?6, ?7, ?8, ?9, ?10, ?11, ?12, \
             (SELECT MAX(id) FROM labels WHERE demo_id = ?1 AND freeze_end_tick = ?2 AND dimension = ?3 \
              AND taxonomy_version = ?5 AND source IN ('human', 'migrated')))",
            rusqlite::params![
                r.demo_id, r.freeze_end_tick, r.dimension, r.value_json, r.taxonomy_version, r.author,
                r.model_version, r.auto_confidence, r.proposed_json, r.human_confidence, r.batch_id, now
            ],
        )
        .map_err(err)?;
    }
    tx.commit().map_err(err)
}

mod archive;
mod cache;
pub mod demo;
#[cfg(feature = "dev-tools")]
pub mod dev_tools;
mod zones;
pub mod model;
pub mod vision;

use demo::ParsedMatch;
use model::MatchInfo;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};

/// La démo actuellement ouverte.
#[derive(Default)]
struct AppState {
    current: Mutex<Option<Arc<ParsedMatch>>>,
    /// Maillage de collision de la dernière map utilisée (chargé au premier calcul de vision).
    mesh: Mutex<Option<(String, Arc<parry3d::shape::TriMesh>)>>,
}

/// Parse une démo (en tâche de fond) et renvoie ses infos. Les images restent côté Rust.
#[tauri::command]
async fn open_demo(path: String, app: AppHandle, state: State<'_, AppState>) -> Result<MatchInfo, String> {
    let mut p = PathBuf::from(&path);
    let ext = p.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase());
    if ext.as_deref() != Some("dem") && ext.as_deref() != Some("zip") {
        return Err("notDemo".into());
    }
    let cache_dir = app.path().app_cache_dir().map_err(|e| format!("cacheDirFailed: {e}"))?.join("demos");
    let parsed = tauri::async_runtime::spawn_blocking(move || {
        if let Some(hit) = cache::load(&cache_dir, &p) {
            return Ok(Arc::new(hit));
        }
        let source = p.clone();
        if ext.as_deref() == Some("zip") {
            let size_mb = std::fs::metadata(&p).map_or(0.0, |m| m.len() as f32 / 1_000_000.0);
            let _ = app.emit("parse-progress", demo::Progress { stage: "unzip".into(), done: 0.0, next: 0.02, size_mb });
            p = archive::extract_dem(&p, &std::env::temp_dir().join("dancs"))?;
        }
        let parsed = Arc::new(demo::parse_with_progress(&p, &|pr| {
            let _ = app.emit("parse-progress", pr);
        })?);
        // écrit en tâche de fond : l'ouverture n'attend pas le disque ; un échec redonne juste un parsing complet
        let keep = parsed.clone();
        std::thread::spawn(move || cache::save(&cache_dir, &source, &keep));
        Ok::<_, String>(parsed)
    })
        .await
        .map_err(|e| e.to_string())??;
    let info = parsed.info.clone();
    *state.current.lock().unwrap() = Some(parsed);
    Ok(info)
}

/// Supprime les démos mises en cache et les .dem extraits des .zip.
#[tauri::command]
fn clear_cache(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_cache_dir().map_err(|e| format!("cacheDirFailed: {e}"))?;
    cache::clear(&dir.join("demos")).and(cache::clear(&std::env::temp_dir().join("dancs"))).map_err(|e| e.to_string())
}

/// Images de positions d'un round, en binaire (Float32Array côté interface).
#[tauri::command]
fn round_frames(round: usize, state: State<'_, AppState>) -> Result<Response, String> {
    let cur = state.current.lock().unwrap().clone().ok_or("noDemoOpen")?;
    let bytes = cur.round_frames(round).ok_or("Round introuvable")?;
    Ok(Response::new(bytes))
}

/// Cônes de vision d'un round, en binaire (voir `vision::round_vision`). Calculés en tâche de
/// fond : l'interface ne les attend pas pour changer de round.
#[tauri::command]
async fn round_vision(round: usize, state: State<'_, AppState>) -> Result<Response, String> {
    let cur = state.current.lock().unwrap().clone().ok_or("noDemoOpen")?;
    let map = cur.info.map.clone();
    let cached = state.mesh.lock().unwrap().clone().filter(|(m, _)| *m == map);
    let mesh = match cached {
        Some((_, mesh)) => mesh,
        None => {
            let m = map.clone();
            let mesh = Arc::new(
                tauri::async_runtime::spawn_blocking(move || vision::load_mesh(&m)).await.map_err(|e| e.to_string())??,
            );
            *state.mesh.lock().unwrap() = Some((map, mesh.clone()));
            mesh
        }
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || vision::round_vision(&cur, &mesh, round))
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Round introuvable")?;
    Ok(Response::new(bytes))
}

/// Fichier `.mesh` brut de la map ouverte (format AWMH, voir `vision::load_mesh`), pour la vue 3D.
#[tauri::command]
async fn map_mesh(state: State<'_, AppState>) -> Result<Response, String> {
    let map = state.current.lock().unwrap().as_ref().ok_or("noDemoOpen")?.info.map.clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || vision::mesh_bytes(&map).map(|b| b.into_owned()))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default().plugin(tauri_plugin_dialog::init()).manage(AppState::default());
    let app = app.invoke_handler(tauri::generate_handler![
        open_demo, clear_cache, round_frames, round_vision, map_mesh, zones::zones_load, zones::zones_save
    ]);
    app.run(tauri::generate_context!())
        .expect("erreur au lancement de l'application");
}

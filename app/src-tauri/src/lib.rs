pub mod demo;
#[cfg(feature = "dev-tools")]
pub mod dev_tools;
pub mod model;
pub mod vision;

use demo::ParsedMatch;
use model::MatchInfo;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, State};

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
    let p = PathBuf::from(&path);
    if p.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()) != Some("dem".into()) {
        return Err("Ce fichier n'est pas une démo .dem".into());
    }
    let parsed = tauri::async_runtime::spawn_blocking(move || {
        demo::parse_with_progress(&p, &|pr| {
            let _ = app.emit("parse-progress", pr);
        })
    })
        .await
        .map_err(|e| e.to_string())??;
    let info = parsed.info.clone();
    *state.current.lock().unwrap() = Some(Arc::new(parsed));
    Ok(info)
}

/// Images de positions d'un round, en binaire (Float32Array côté interface).
#[tauri::command]
fn round_frames(round: usize, state: State<'_, AppState>) -> Result<Response, String> {
    let cur = state.current.lock().unwrap().clone().ok_or("Aucune démo ouverte")?;
    let bytes = cur.round_frames(round).ok_or("Round introuvable")?;
    Ok(Response::new(bytes))
}

/// Cônes de vision d'un round, en binaire (voir `vision::round_vision`). Calculés en tâche de
/// fond : l'interface ne les attend pas pour changer de round.
#[tauri::command]
async fn round_vision(round: usize, state: State<'_, AppState>) -> Result<Response, String> {
    let cur = state.current.lock().unwrap().clone().ok_or("Aucune démo ouverte")?;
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
    let map = state.current.lock().unwrap().as_ref().ok_or("Aucune démo ouverte")?.info.map.clone();
    let path = vision::geometry_dir().join(format!("{map}.mesh"));
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(&path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|_| format!("Géométrie absente pour {map} : lancez scripts/download_geometry.py"))?;
    Ok(Response::new(bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default().plugin(tauri_plugin_dialog::init()).manage(AppState::default());
    #[cfg(not(feature = "dev-tools"))]
    let app = app.invoke_handler(tauri::generate_handler![open_demo, round_frames, round_vision, map_mesh]);
    #[cfg(feature = "dev-tools")]
    let app = app.invoke_handler(tauri::generate_handler![
        open_demo, round_frames, round_vision, map_mesh, dev_tools::zones_load, dev_tools::zones_save,
        dev_tools::auto_labels, dev_tools::batch_queue, dev_tools::labels_save
    ]);
    app.run(tauri::generate_context!())
        .expect("erreur au lancement de l'application");
}

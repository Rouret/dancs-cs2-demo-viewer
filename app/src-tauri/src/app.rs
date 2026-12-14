//! Application Tauri : état, commandes appelées par l'interface et lancement. Absent sans la feature `app`.
use crate::demo::{self, ParsedMatch};
use crate::model::MatchInfo;
use crate::{archive, cache, vision, zones};
use std::path::{Path, PathBuf};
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

fn demos_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_cache_dir().map_err(|e| format!("cacheDirFailed: {e}"))?.join("demos"))
}

fn is_demo(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("dem") || e.eq_ignore_ascii_case("zip"))
}

/// Parse un .dem ou un .zip (extrait d'abord). `info.id` garde le fichier choisi par l'utilisateur,
/// pas le .dem extrait dans le dossier temporaire : la bibliothèque s'en sert pour rouvrir la démo.
fn parse_source(source: &Path, progress: &(dyn Fn(demo::Progress) + Sync)) -> Result<ParsedMatch, String> {
    let mut p = source.to_path_buf();
    if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        let size_mb = std::fs::metadata(&p).map_or(0.0, |m| m.len() as f32 / 1_000_000.0);
        progress(demo::Progress { stage: "unzip".into(), done: 0.0, next: 0.02, size_mb });
        p = archive::extract_dem(&p, &std::env::temp_dir().join("dancs"))?;
    }
    let mut parsed = demo::parse_with_progress(&p, progress)?;
    parsed.info.id = source.to_string_lossy().to_string();
    Ok(parsed)
}

/// Parse une démo (en tâche de fond) et renvoie ses infos. Les images restent côté Rust.
#[tauri::command]
async fn open_demo(path: String, app: AppHandle, state: State<'_, AppState>) -> Result<MatchInfo, String> {
    let source = PathBuf::from(&path);
    if !is_demo(&source) {
        return Err("notDemo".into());
    }
    let cache_dir = demos_cache_dir(&app)?;
    let parsed = tauri::async_runtime::spawn_blocking(move || {
        if let Some(hit) = cache::load(&cache_dir, &source) {
            return Ok(Arc::new(hit));
        }
        let parsed = Arc::new(parse_source(&source, &|pr| {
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

/// Démos de la bibliothèque : toutes celles du cache, sans charger leurs images.
#[tauri::command]
async fn library(app: AppHandle) -> Result<Vec<cache::LibraryDemo>, String> {
    let dir = demos_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || cache::library(&dir)).await.map_err(|e| e.to_string())
}

/// Données du rapport de scouting pour ces démos de la bibliothèque, sans leurs images.
#[tauri::command]
async fn scouting(paths: Vec<String>, app: AppHandle) -> Result<Vec<cache::ScoutDemo>, String> {
    let dir = demos_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || cache::scout(&dir, &paths)).await.map_err(|e| e.to_string())
}

/// Tous les .dem et .zip d'un dossier et de ses sous-dossiers.
fn find_demos(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = entry.path();
        if p.is_dir() {
            find_demos(&p, out);
        } else if is_demo(&p) {
            out.push(p);
        }
    }
}

#[derive(serde::Serialize, Clone)]
struct LibraryProgress {
    done: usize,
    total: usize,
    failed: usize,
}

/// Ajoute à la bibliothèque toutes les démos d'un dossier : parse une à une celles qui ne sont pas
/// encore en cache et les écrit dans le cache, sans toucher à la démo ouverte. Avancement : `library-progress`.
#[tauri::command]
async fn library_add_folder(folder: String, app: AppHandle) -> Result<LibraryProgress, String> {
    let cache_dir = demos_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut demos = vec![];
        find_demos(Path::new(&folder), &mut demos);
        demos.retain(|p| !cache::contains(&cache_dir, p));
        let mut prog = LibraryProgress { done: 0, total: demos.len(), failed: 0 };
        for p in &demos {
            let _ = app.emit("library-progress", prog.clone());
            // une démo illisible n'arrête pas le lot : elle est comptée et on passe à la suivante
            let ok = parse_source(p, &|_| {}).is_ok_and(|parsed| cache::save(&cache_dir, p, &parsed).is_ok());
            prog.failed += usize::from(!ok);
            prog.done += 1;
        }
        let _ = app.emit("library-progress", prog.clone());
        prog
    })
    .await
    .map_err(|e| e.to_string())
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
        open_demo, library, library_add_folder, scouting, clear_cache, round_frames, round_vision, map_mesh, zones::zones_load, zones::zones_save
    ]);
    app.run(tauri::generate_context!())
        .expect("erreur au lancement de l'application");
}

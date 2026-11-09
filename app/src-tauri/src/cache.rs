//! Cache disque des démos déjà parsées : rouvrir une démo saute le parsing.
//!
//! Un fichier par démo dans le dossier de cache de l'app (%LOCALAPPDATA%\app.dancs\demos sous
//! Windows), jamais à côté du .exe. Clé : chemin, taille, date de modif et version de l'app,
//! donc une démo modifiée ou une nouvelle version du parseur repart d'un parsing complet.
//! Format : [longueur du JSON u64][MatchInfo en JSON][frame_count u64][images f32 LE].
use crate::demo::ParsedMatch;
use crate::model::{flags, BombEvent, Kill, Player, Round};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Une démo de la bibliothèque, lue dans l'en-tête de son fichier de cache.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LibraryDemo {
    /// Fichier ouvert par l'utilisateur (.dem ou .zip), de quoi la rouvrir.
    pub path: String,
    pub file_name: String,
    pub map: String,
    /// Équipes et score final, lus au dernier round (équipe CT puis T de ce round).
    pub team_a: String,
    pub score_a: u32,
    pub team_b: String,
    pub score_b: u32,
    /// Dernière mise en cache, en secondes depuis 1970 : la plus récente en tête de liste.
    pub cached_at: u64,
    /// Fichier de cache lu (le plus récent pour cette démo).
    #[serde(skip)]
    file: PathBuf,
}

/// Seuls les champs utiles à la bibliothèque : serde saute le reste du JSON.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Header {
    id: String,
    file_name: String,
    map: String,
    rounds: Vec<Round>,
}

/// Lit l'en-tête JSON d'un fichier de cache sans charger les images (des centaines de Mo).
/// Renvoie aussi la longueur du JSON, de quoi retrouver les images derrière.
fn read_header<T: DeserializeOwned>(file: &Path) -> Option<(T, u64)> {
    let mut f = std::fs::File::open(file).ok()?;
    let size = f.metadata().ok()?.len();
    let mut len = [0u8; 8];
    f.read_exact(&mut len).ok()?;
    let len = u64::from_le_bytes(len);
    if len > size {
        return None; // fichier tronqué ou étranger : jamais d'allocation géante
    }
    let mut json = vec![0; len as usize];
    f.read_exact(&mut json).ok()?;
    Some((serde_json::from_slice(&json).ok()?, len))
}

/// Toutes les démos du cache, une seule fois chacune, la plus récemment mise en cache d'abord.
/// Une même démo peut avoir plusieurs fichiers (un par version de l'app) : on garde le plus récent.
pub fn library(dir: &Path) -> Vec<LibraryDemo> {
    let mut by_path: HashMap<String, LibraryDemo> = HashMap::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let file = entry.path();
        if file.extension().is_none_or(|e| e != "bin") {
            continue;
        }
        let Some((h, _)) = read_header::<Header>(&file) else { continue };
        let Some(last) = h.rounds.last() else { continue };
        let modified = entry.metadata().and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH);
        let demo = LibraryDemo {
            path: h.id,
            file_name: h.file_name,
            map: h.map,
            team_a: last.ct_team.clone(),
            score_a: last.score_ct,
            team_b: last.t_team.clone(),
            score_b: last.score_t,
            cached_at: modified.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()),
            file,
        };
        if by_path.get(&demo.path).is_none_or(|old| old.cached_at < demo.cached_at) {
            by_path.insert(demo.path.clone(), demo);
        }
    }
    let mut out: Vec<_> = by_path.into_values().collect();
    out.sort_by(|a, b| b.cached_at.cmp(&a.cached_at).then_with(|| a.file_name.cmp(&b.file_name)));
    out
}

/// Grenade, sans sa trajectoire : le scouting n'a besoin que du point d'éclatement et de ses ticks.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoutNade {
    pub kind: String,
    pub thrower: Option<usize>,
    pub round: usize,
    pub throw_tick: i32,
    pub detonate_tick: Option<i32>,
    pub x: f32,
    pub y: f32,
}

/// Une démo vue par le rapport de scouting : l'en-tête du cache, jamais les images,
/// plus le clan de chaque joueur (lu dans une image par round, au freeze end).
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoutDemo {
    pub id: String,
    pub map: String,
    pub tickrate: i32,
    pub players: Vec<Player>,
    pub rounds: Vec<Round>,
    pub kills: Vec<Kill>,
    pub nades: Vec<ScoutNade>,
    pub bomb: Vec<BombEvent>,
    /// Clan de chaque joueur (index = joueur), "" si inconnu.
    #[serde(default)]
    pub clans: Vec<String>,
    #[serde(skip_serializing)]
    frame_step: i32,
    #[serde(skip_serializing)]
    player_fields: usize,
}

/// Clan de chaque joueur : son camp au freeze end d'un round donne l'équipe CT ou T de ce round.
/// Lit une seule image par round, et seulement tant qu'un joueur reste sans équipe.
fn read_clans(file: &Path, json_len: u64, d: &ScoutDemo) -> Vec<String> {
    let (n, pf) = (d.players.len(), d.player_fields);
    let mut clans = vec![String::new(); n];
    let Ok(mut f) = std::fs::File::open(file) else { return clans };
    let base = 8 + json_len;
    let mut fc = [0u8; 8];
    if f.seek(SeekFrom::Start(base)).and_then(|_| f.read_exact(&mut fc)).is_err() || n == 0 || pf < 8 {
        return clans;
    }
    let frame_count = u64::from_le_bytes(fc);
    let mut buf = vec![0u8; n * pf * 4];
    for r in &d.rounds {
        if clans.iter().all(|c| !c.is_empty()) {
            break;
        }
        let fi = ((r.freeze_end_tick.max(0) / d.frame_step.max(1)) as u64).min(frame_count.saturating_sub(1));
        let at = base + 8 + fi * (n * pf * 4) as u64;
        if f.seek(SeekFrom::Start(at)).and_then(|_| f.read_exact(&mut buf)).is_err() {
            break;
        }
        for (s, clan) in clans.iter_mut().enumerate().filter(|(_, c)| c.is_empty()) {
            let o = (s * pf + 7) * 4;
            let fl = f32::from_le_bytes(buf[o..o + 4].try_into().unwrap()) as u32;
            if fl & flags::CT != 0 {
                *clan = r.ct_team.clone();
            } else if fl & flags::T != 0 {
                *clan = r.t_team.clone();
            }
        }
    }
    clans
}

/// Démos de la bibliothèque demandées par le scouting (par chemin), dans le même ordre que la bibliothèque.
/// Une démo absente du cache ou illisible est sautée.
pub fn scout(dir: &Path, ids: &[String]) -> Vec<ScoutDemo> {
    library(dir)
        .into_iter()
        .filter(|d| ids.contains(&d.path))
        .filter_map(|d| {
            let (mut s, len) = read_header::<ScoutDemo>(&d.file)?;
            s.clans = read_clans(&d.file, len, &s);
            Some(s)
        })
        .collect()
}

/// La démo est-elle déjà en cache pour cette version de l'app ? (sans rien lire)
pub fn contains(dir: &Path, demo: &Path) -> bool {
    file_for(dir, demo).is_some_and(|f| f.exists())
}

fn file_for(dir: &Path, demo: &Path) -> Option<PathBuf> {
    let meta = std::fs::metadata(demo).ok()?;
    let mut h = DefaultHasher::new();
    (std::fs::canonicalize(demo).ok()?, meta.len(), meta.modified().ok()?, env!("CARGO_PKG_VERSION")).hash(&mut h);
    Some(dir.join(format!("{:016x}.bin", h.finish())))
}

/// Démo parsée depuis le cache, ou `None` si absente ou illisible.
pub fn load(dir: &Path, demo: &Path) -> Option<ParsedMatch> {
    let bytes = std::fs::read(file_for(dir, demo)?).ok()?;
    let u64_at = |at: usize| Some(u64::from_le_bytes(bytes.get(at..at + 8)?.try_into().ok()?) as usize);
    let json_len = u64_at(0)?;
    let info = serde_json::from_slice(bytes.get(8..8 + json_len)?).ok()?;
    let frame_count = u64_at(8 + json_len)?;
    let raw = bytes.get(16 + json_len..)?;
    if raw.len() % 4 != 0 {
        return None;
    }
    let frames = raw.chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
    Some(ParsedMatch { info, frames, frame_count })
}

/// Écrit la démo parsée dans le cache (fichier temporaire puis renommage : jamais de cache à moitié écrit).
pub fn save(dir: &Path, demo: &Path, parsed: &ParsedMatch) -> std::io::Result<()> {
    let Some(file) = file_for(dir, demo) else { return Ok(()) };
    std::fs::create_dir_all(dir)?;
    let json = serde_json::to_vec(&parsed.info)?;
    let tmp = file.with_extension("tmp");
    let mut w = std::io::BufWriter::new(std::fs::File::create(&tmp)?);
    w.write_all(&(json.len() as u64).to_le_bytes())?;
    w.write_all(&json)?;
    w.write_all(&(parsed.frame_count as u64).to_le_bytes())?;
    for v in &parsed.frames {
        w.write_all(&v.to_le_bytes())?;
    }
    w.into_inner().map_err(|e| e.into_error())?.sync_all()?;
    std::fs::rename(tmp, file)
}

/// Vide le cache. Un dossier absent n'est pas une erreur.
pub fn clear(dir: &Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_load_clear() {
        let tmp = std::env::temp_dir().join(format!("dancs-cache-test-{}", std::process::id()));
        let dir = tmp.join("cache");
        std::fs::create_dir_all(&tmp).unwrap();
        let demo = tmp.join("a.dem");
        std::fs::write(&demo, b"demo").unwrap();
        let info: crate::model::MatchInfo = serde_json::from_value(serde_json::json!({
            "id": "x", "fileName": "a.dem", "map": "de_mirage", "tickrate": 64, "frameStep": 2,
            "playerFields": 17, "invSlots": 8, "server": "", "players": [], "items": [], "rounds": [],
            "kills": [], "nades": [], "bomb": [], "damages": [], "sounds": [], "smokeShots": [], "blinds": []
        }))
        .unwrap_or_else(|e| panic!("MatchInfo de test à revoir : {e}"));
        let parsed = ParsedMatch { info, frames: vec![1.5, -2.0, 3.25], frame_count: 3 };

        assert!(load(&dir, &demo).is_none());
        save(&dir, &demo, &parsed).unwrap();
        let back = load(&dir, &demo).unwrap();
        assert_eq!(back.frames, parsed.frames);
        assert_eq!(back.frame_count, 3);
        assert_eq!(back.info.map, "de_mirage");

        std::fs::write(&demo, b"demo modifiee").unwrap(); // autre taille : autre clé
        assert!(load(&dir, &demo).is_none());

        clear(&dir).unwrap();
        clear(&dir).unwrap();
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    fn info(id: &str, map: &str) -> crate::model::MatchInfo {
        serde_json::from_value(serde_json::json!({
            "id": id, "fileName": "a.zip", "map": map, "tickrate": 64, "frameStep": 2,
            "playerFields": 17, "invSlots": 8, "server": "", "players": [], "items": [],
            "rounds": [{ "num": 24, "startTick": 0, "freezeEndTick": 0, "endTick": 0, "officialEndTick": 0,
                         "winner": "CT", "reason": "", "ctTeam": "Vitality", "tTeam": "Aurora", "scoreCt": 13, "scoreT": 11 }],
            "kills": [], "nades": [], "bomb": [], "damages": [], "sounds": [], "smokeShots": [], "blinds": []
        }))
        .unwrap()
    }

    /// une démo mise en cache par deux versions de l'app ne sort qu'une fois, la plus récente ;
    /// un fichier étranger ou tronqué est ignoré.
    #[test]
    fn library_dedup() {
        let tmp = std::env::temp_dir().join(format!("dancs-library-test-{}", std::process::id()));
        let dir = tmp.join("cache");
        std::fs::create_dir_all(&dir).unwrap();
        let demo = tmp.join("a.zip");
        std::fs::write(&demo, b"v1").unwrap();
        let p = |info| ParsedMatch { info, frames: vec![0.0; 4], frame_count: 1 };
        save(&dir, &demo, &p(info("C:/demos/a.zip", "de_dust2"))).unwrap();
        let old = file_for(&dir, &demo).unwrap();
        std::fs::File::options().write(true).open(&old).unwrap().set_modified(UNIX_EPOCH + std::time::Duration::from_secs(10)).unwrap();
        std::fs::write(&demo, b"v2 plus long").unwrap(); // autre clé, comme après une mise à jour
        save(&dir, &demo, &p(info("C:/demos/a.zip", "de_mirage"))).unwrap();
        std::fs::write(dir.join("junk.bin"), [255u8; 16]).unwrap();

        let lib = library(&dir);
        assert_eq!(lib.len(), 1);
        assert_eq!(lib[0].map, "de_mirage");
        assert_eq!((lib[0].team_a.as_str(), lib[0].score_a, lib[0].team_b.as_str(), lib[0].score_b), ("Vitality", 13, "Aurora", 11));
        assert!(contains(&dir, &demo));
        assert!(library(&tmp.join("absent")).is_empty());
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    /// le scouting lit le clan de chaque joueur dans l'image du freeze end, sans charger les autres.
    #[test]
    fn scout_reads_clans() {
        let tmp = std::env::temp_dir().join(format!("dancs-scout-test-{}", std::process::id()));
        let dir = tmp.join("cache");
        std::fs::create_dir_all(&tmp).unwrap();
        let demo = tmp.join("a.dem");
        std::fs::write(&demo, b"demo").unwrap();
        let mut i = info("C:/demos/a.dem", "de_mirage");
        i.players = vec![Player { steamid: "1".into(), name: "a".into() }, Player { steamid: "2".into(), name: "b".into() }];
        i.rounds[0].freeze_end_tick = 2; // image 1 (frame_step 2)
        let pf = 17;
        let mut frames = vec![0.0; 3 * 2 * pf];
        frames[(2 + 0) * pf + 7] = (flags::ALIVE | flags::T) as f32; // image 1, joueur 0
        frames[(2 + 1) * pf + 7] = (flags::ALIVE | flags::CT) as f32; // image 1, joueur 1
        save(&dir, &demo, &ParsedMatch { info: i, frames, frame_count: 3 }).unwrap();

        let s = scout(&dir, &["C:/demos/a.dem".into(), "absente".into()]);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].clans, vec!["Aurora".to_string(), "Vitality".to_string()]);
        std::fs::remove_dir_all(&tmp).unwrap();
    }
}

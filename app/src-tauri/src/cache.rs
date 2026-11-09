//! Cache disque des démos déjà parsées : rouvrir une démo saute le parsing.
//!
//! Un fichier par démo dans le dossier de cache de l'app (%LOCALAPPDATA%\app.dancs\demos sous
//! Windows), jamais à côté du .exe. Clé : chemin, taille, date de modif et version de l'app,
//! donc une démo modifiée ou une nouvelle version du parseur repart d'un parsing complet.
//! Format : [longueur du JSON u64][MatchInfo en JSON][frame_count u64][images f32 LE].
use crate::demo::ParsedMatch;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};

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
}

//! Démos livrées dans un .zip : on en extrait le .dem vers un dossier de cache.

use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

/// Au-delà, on refuse (zip bomb) : une démo CS2 fait quelques centaines de Mo.
const MAX_DEM_BYTES: u64 = 4 << 30;

/// Extrait le .dem du zip dans `cache_dir/<nom du zip>/<nom du .dem>` et renvoie son chemin.
/// S'il y en a plusieurs, on prend le plus gros. Une extraction de même taille déjà présente est réutilisée.
pub fn extract_dem(zip_path: &Path, cache_dir: &Path) -> Result<PathBuf, String> {
    let file = File::open(zip_path).map_err(|e| format!("Impossible d'ouvrir le zip : {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("Zip illisible : {e}"))?;

    let mut best: Option<(usize, u64, String)> = None;
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i).map_err(|e| format!("Zip illisible : {e}"))?;
        // Seul le nom final sert (jamais le chemin de l'entrée : zip-slip).
        let name = entry.name().map_err(|e| format!("Zip illisible : {e}"))?.rsplit(['/', '\\']).next().unwrap_or("").to_string();
        if entry.is_file() && name.to_lowercase().ends_with(".dem") && best.as_ref().is_none_or(|b| entry.size() > b.1) {
            best = Some((i, entry.size(), name));
        }
    }
    let (index, size, name) = best.ok_or("Aucune démo .dem dans ce zip")?;
    if size > MAX_DEM_BYTES {
        return Err("Démo trop grosse dans ce zip (plus de 4 Go)".into());
    }
    let name: String = name.chars().map(|c| if c.is_control() || r#"<>:"|?*"#.contains(c) { '_' } else { c }).collect();
    let stem = zip_path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let stem: String = stem.chars().map(|c| if c.is_alphanumeric() || "-_. ".contains(c) { c } else { '_' }).collect();
    let dir = cache_dir.join(stem.trim_matches(['.', ' ']));
    let out = dir.join(&name);
    if std::fs::metadata(&out).is_ok_and(|m| m.len() == size) {
        return Ok(out);
    }

    std::fs::create_dir_all(&dir).map_err(|e| format!("Dossier de cache inaccessible : {e}"))?;
    let part = dir.join(format!("{name}.part"));
    let entry = zip.by_index(index).map_err(|e| format!("Zip illisible : {e}"))?;
    let written = (|| -> io::Result<u64> {
        // Taille déclarée non fiable : on borne aussi ce qui est réellement décompressé.
        let mut src = entry.take(MAX_DEM_BYTES + 1);
        io::copy(&mut src, &mut File::create(&part)?)
    })();
    let result = match written {
        Ok(n) if n > MAX_DEM_BYTES => Err("Démo trop grosse dans ce zip (plus de 4 Go)".into()),
        Ok(_) => std::fs::rename(&part, &out).map_err(|e| format!("Extraction impossible : {e}")),
        Err(e) => Err(format!("Décompression impossible : {e}")),
    };
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result.map(|_| out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn make_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut w = zip::ZipWriter::new(File::create(path).unwrap());
        for (name, data) in entries {
            w.start_file(*name, SimpleFileOptions::default()).unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap();
    }

    #[test]
    fn extracts_biggest_dem_and_refuses_empty() {
        let tmp = std::env::temp_dir().join(format!("dancs-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let cache = tmp.join("cache");

        let z = tmp.join("match.zip");
        make_zip(&z, &[("readme.txt", b"x"), ("small.dem", b"ab"), ("../../evil/BIG.DEM", b"abcdef")]);
        let out = extract_dem(&z, &cache).unwrap();
        assert_eq!(out, cache.join("match").join("BIG.DEM"));
        assert_eq!(std::fs::read(&out).unwrap(), b"abcdef");
        // Deuxième ouverture : même chemin, extraction réutilisée.
        assert_eq!(extract_dem(&z, &cache).unwrap(), out);

        let empty = tmp.join("none.zip");
        make_zip(&empty, &[("readme.txt", b"x")]);
        assert_eq!(extract_dem(&empty, &cache).unwrap_err(), "Aucune démo .dem dans ce zip");

        let _ = std::fs::remove_dir_all(&tmp);
    }
}

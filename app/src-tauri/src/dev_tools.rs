//! Outil de dev (binaire round_keys) : rounds d'une démo vus exactement comme dans le viewer.
//! Compilé seulement avec la feature `dev-tools` : rien de ce module n'est dans le build normal.
use crate::demo::ParsedMatch;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::Path;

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

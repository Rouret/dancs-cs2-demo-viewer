//! Modèle de données envoyé à l'interface et écrit par `probe --export` (docs/demo-export.md).
//!
//! - `MatchInfo` (JSON) : tout ce qui est léger — joueurs, rounds, kills, grenades, bombe.
//! - Les positions image par image sont envoyées round par round en binaire (voir `demo.rs`).
use serde::{Deserialize, Serialize};

/// Nombre de ticks entre deux images de positions. CS2 = 64 ticks/s, donc 2 => 32 images/s,
/// interpolées côté interface : visuellement identique à 64 et deux fois plus léger.
pub const FRAME_STEP: i32 = 2;

/// Nombre maximum d'objets d'inventaire gardés par joueur et par image.
pub const INV_SLOTS: usize = 8;

/// Valeurs stockées par joueur et par image (toutes en f32).
/// x, y, z, yaw, vie, armure, argent, flags, arme en main, puis INV_SLOTS objets d'inventaire.
pub const PLAYER_FIELDS: usize = 9 + INV_SLOTS;

pub mod flags {
    pub const ALIVE: u32 = 1;
    pub const HELMET: u32 = 2;
    pub const DEFUSER: u32 = 4;
    pub const DEFUSING: u32 = 8;
    pub const CT: u32 = 16;
    pub const T: u32 = 32;
    pub const DUCKING: u32 = 64;
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MatchInfo {
    pub id: String,
    pub file_name: String,
    pub map: String,
    pub tickrate: i32,
    pub frame_step: i32,
    pub player_fields: usize,
    pub inv_slots: usize,
    pub server: String,
    pub players: Vec<Player>,
    /// Table des noms d'armes / objets : les images référencent ces index (0 = rien).
    pub items: Vec<String>,
    pub rounds: Vec<Round>,
    pub kills: Vec<Kill>,
    pub nades: Vec<Nade>,
    pub bomb: Vec<BombEvent>,
    pub damages: Vec<Damage>,
    /// Sons émis par les joueurs (player_sound du jeu), aplatis par 4 :
    /// [tick, joueur, rayon en unités, 1 si bruit de pas sinon 0].
    pub sounds: Vec<i32>,
    /// Balles tirées à travers une smoke active, aplaties par 4 :
    /// [tick, joueur, index de la smoke dans `nades`, yaw du tir].
    pub smoke_shots: Vec<f32>,
    /// Joueurs flashés, aplatis par 4 : [tick, joueur, lanceur (-1 si inconnu), durée en s].
    pub blinds: Vec<f32>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub steamid: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Round {
    pub num: u32,
    /// Début des données du round (début du freeze time).
    pub start_tick: i32,
    pub freeze_end_tick: i32,
    pub end_tick: i32,
    /// Fin des données du round (fin officielle, juste avant le round suivant).
    pub official_end_tick: i32,
    pub winner: String,
    pub reason: String,
    pub ct_team: String,
    pub t_team: String,
    /// Score après ce round, pour l'équipe CT puis T de CE round.
    pub score_ct: u32,
    pub score_t: u32,
    /// Valeur de l'équipement de l'équipe CT puis T, 5 s après le freeze time ; 0 dans un ancien cache.
    #[serde(default)]
    pub equip_ct: u32,
    #[serde(default)]
    pub equip_t: u32,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Kill {
    pub tick: i32,
    pub round: usize,
    pub attacker: Option<usize>,
    pub victim: Option<usize>,
    pub assister: Option<usize>,
    pub weapon: String,
    pub headshot: bool,
    pub wallbang: bool,
    pub through_smoke: bool,
    pub noscope: bool,
    pub attacker_blind: bool,
    pub flash_assist: bool,
    /** Positions (x, y, z) du tueur et de la victime au moment du kill. */
    pub attacker_pos: Option<(f32, f32, f32)>,
    pub victim_pos: Option<(f32, f32, f32)>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Damage {
    pub tick: i32,
    pub attacker: Option<usize>,
    pub victim: Option<usize>,
    pub dmg: i32,
    pub weapon: String,
    /// Dégâts sur un coéquipier (exclus des stats).
    pub team: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Nade {
    /// smoke | flash | he | molotov | decoy
    pub kind: String,
    pub thrower: Option<usize>,
    pub round: usize,
    pub throw_tick: i32,
    /// Explosion / éclosion (None si la grenade n'a jamais éclaté).
    pub detonate_tick: Option<i32>,
    /// Fin d'effet (smoke dissipée, feu éteint).
    pub end_tick: Option<i32>,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    /// Trajectoire : [tick, x, y, z] aplati.
    pub path: Vec<f32>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BombEvent {
    /// plant | defuse | explode | plant_begin | defuse_begin
    pub kind: String,
    pub tick: i32,
    pub player: Option<usize>,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    /// Site de bombe où était le joueur (« A », « B »), lu dans la démo ; vide sinon.
    #[serde(default)]
    pub site: String,
}

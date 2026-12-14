//! Parsing d'une démo CS2 vers le modèle de l'interface.
//!
//! Trois passes du parseur, lancées en parallèle sur le même fichier mappé en mémoire :
//! 1. les événements (rounds, kills, dégâts, grenades, bombe) ;
//! 2. l'état de chaque joueur à chaque tick (position, vie, stuff...) ;
//! 3. la position des grenades en vol.
use crate::model::*;
use ahash::AHashMap;
use memmap2::Mmap;
use parser::first_pass::parser_settings::{rm_user_friendly_names, ParserInputs};
use parser::parse_demo::{DemoOutput, Parser, ParsingMode};
use parser::second_pass::game_events::GameEvent;
use parser::second_pass::parser_settings::create_huffman_lookup_table;
use parser::second_pass::variants::{PropColumn, VarVec, Variant};
// AHash plutôt que SipHash : des centaines de milliers de recherches par démo (build_frames, flashs).
use ahash::AHashMap as HashMap;
use std::fs::File;
use std::path::Path;

/// Une démo parsée : les infos légères + toutes les images de positions.
pub struct ParsedMatch {
    pub info: MatchInfo,
    /// Images de positions : `frame_count * players * PLAYER_FIELDS` valeurs.
    pub frames: Vec<f32>,
    pub frame_count: usize,
}

impl ParsedMatch {
    /// Images d'un round : [tick de la 1re image, nombre d'images, puis les valeurs].
    pub fn round_frames(&self, round: usize) -> Option<Vec<u8>> {
        let r = self.info.rounds.get(round)?;
        let stride = self.info.players.len() * PLAYER_FIELDS;
        let first = (r.start_tick / FRAME_STEP).max(0) as usize;
        let last = ((r.official_end_tick + FRAME_STEP - 1) / FRAME_STEP) as usize;
        let last = last.min(self.frame_count.saturating_sub(1));
        if last < first {
            return None;
        }
        let n = last - first + 1;
        let mut out: Vec<f32> = Vec::with_capacity(2 + n * stride);
        out.push((first as i32 * FRAME_STEP) as f32);
        out.push(n as f32);
        out.extend_from_slice(&self.frames[first * stride..(last + 1) * stride]);
        Some(out.iter().flat_map(|v| v.to_le_bytes()).collect())
    }
}

const PLAYER_PROPS: &[&str] = &[
    "X", "Y", "Z", "yaw", "health", "armor_value", "has_helmet", "has_defuser", "balance",
    "is_alive", "team_num", "active_weapon_name", "inventory", "is_defusing", "team_clan_name",
    "duck_amount", "flash_duration", "current_equip_value",
];

const EVENTS: &[&str] = &[
    "round_start", "round_freeze_end", "round_end", "round_officially_ended",
    "player_death", "player_hurt",
    "bomb_planted", "bomb_defused", "bomb_exploded", "bomb_beginplant", "bomb_begindefuse",
    "smokegrenade_detonate", "smokegrenade_expired", "flashbang_detonate", "hegrenade_detonate",
    "inferno_startburn", "inferno_expire", "decoy_started", "decoy_detonate",
    "player_sound", "fire_bullets",
];

fn settings<'a>(
    huf: &'a Vec<(u8, u8)>,
    player_props: &[&str],
    other_props: &[&str],
    events: &[&str],
    grenades: bool,
) -> ParserInputs<'a> {
    let wanted: Vec<String> = player_props.iter().map(|s| s.to_string()).collect();
    let real = rm_user_friendly_names(&wanted).unwrap_or_else(|_| wanted.clone());
    let other: Vec<String> = other_props.iter().map(|s| s.to_string()).collect();
    let real_other = rm_user_friendly_names(&other).unwrap_or_else(|_| other.clone());
    let mut real_to_og = AHashMap::default();
    for (r, o) in real.iter().zip(&wanted).chain(real_other.iter().zip(&other)) {
        real_to_og.insert(r.clone(), o.clone());
    }
    ParserInputs {
        real_name_to_og_name: real_to_og,
        wanted_players: vec![],
        wanted_player_props: real,
        wanted_other_props: real_other,
        wanted_events: events.iter().map(|s| s.to_string()).collect(),
        wanted_prop_states: AHashMap::default(),
        parse_ents: true,
        wanted_ticks: vec![],
        parse_projectiles: grenades,
        parse_grenades: grenades,
        // Même réglage que demoparser2 en Python pour parse_ticks.
        only_header: !player_props.is_empty() && events.is_empty(),
        list_props: false,
        only_convars: false,
        huffman_lookup_table: huf,
        order_by_steamid: false,
        fallback_bytes: None,
    }
}

fn run(bytes: &[u8], s: ParserInputs) -> Result<DemoOutput, String> {
    Parser::new(s, ParsingMode::Normal).parse_demo(bytes).map_err(|e| format!("demoParseFailed: {e}"))
}

/// Avancement du parsing, remonté à l'interface (barre de progression).
#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Clé d'étape (unzip, readDemo…), traduite par l'interface (stageText).
    pub stage: String,
    /// Part du travail terminée, de 0 à 1.
    pub done: f32,
    /// Part attendue à la fin de l'étape en cours (l'interface avance en douceur jusque-là).
    pub next: f32,
    /// Taille du fichier, pour estimer la durée des étapes.
    pub size_mb: f32,
}

/// Parse sans suivi d'avancement.
pub fn parse(path: &Path) -> Result<ParsedMatch, String> {
    parse_with_progress(path, &|_| {})
}

pub fn parse_with_progress(path: &Path, progress: &(dyn Fn(Progress) + Sync)) -> Result<ParsedMatch, String> {
    let file = File::open(path).map_err(|e| format!("demoOpenFailed: {e}"))?;
    let mmap = unsafe { Mmap::map(&file) }.map_err(|e| format!("demoReadFailed: {e}"))?;
    parse_bytes(&mmap, path, progress)
}

/// Démo déjà en mémoire (navigateur). `path` ne sert qu'à nommer le match.
pub fn parse_bytes(bytes: &[u8], path: &Path, progress: &(dyn Fn(Progress) + Sync)) -> Result<ParsedMatch, String> {
    let size_mb = bytes.len() as f32 / 1_000_000.0;
    let report = |stage: &str, done: f32, next: f32| {
        progress(Progress { stage: stage.into(), done, next, size_mb })
    };
    let huf = create_huffman_lookup_table();

    // Les trois passes tournent en parallèle : chacune qui se termine fait avancer la barre.
    // Elles représentent ~85 % du temps total.
    let passes_done = std::sync::atomic::AtomicU32::new(0);
    let pass_finished = |name: &str| {
        let n = passes_done.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let done = 0.05 + 0.8 * n as f32 / 3.0;
        let next = if n == 3 { 0.97 } else { 0.05 + 0.8 * (n + 1) as f32 / 3.0 };
        report(if n == 3 { "buildReplay" } else { name }, done, next);
    };
    report("readDemo", 0.02, 0.32);
    let (ev, (ticks, nades)) = rayon_join3(
        // Ces deux props « de partie » sont ajoutées à chaque événement (warmup, redémarrages).
        || {
            // last_place_name : place du joueur dans chaque événement (« BombsiteA » au plant)
            let r = run(bytes, settings(&huf, &["last_place_name"], &["is_warmup_period", "total_rounds_played"], EVENTS, false));
            pass_finished("eventsRead");
            r
        },
        || {
            let r = run(bytes, settings(&huf, PLAYER_PROPS, &[], &[], false));
            pass_finished("positionsRead");
            r
        },
        || {
            let r = run(bytes, settings(&huf, &[], &[], &[], true));
            pass_finished("nadesRead");
            r
        },
    );
    let (ev, ticks, nades) = (ev?, ticks?, nades?);

    let map = ev
        .header
        .as_ref()
        .and_then(|h| h.get("map_name").cloned())
        .unwrap_or_else(|| "inconnue".into());
    let server = ev
        .header
        .as_ref()
        .and_then(|h| h.get("server_name").cloned())
        .unwrap_or_default();

    let cols = Columns::new(&ticks);
    let players = collect_players(&cols);
    let clans: Vec<String> = players.iter().map(|p| p.2.clone()).collect();
    let players: Vec<(u64, String)> = players.into_iter().map(|p| (p.0, p.1)).collect();
    let slot_of: HashMap<u64, usize> =
        players.iter().enumerate().map(|(i, p)| (p.0, i)).collect();

    let (frames, frame_count, items) = build_frames(&cols, &slot_of, players.len());
    let max_tick = (frame_count as i32 - 1) * FRAME_STEP;

    let events = &ev.game_events;
    let mut rounds = build_rounds(events, max_tick);
    assign_teams(&mut rounds, &frames, frame_count, &clans);
    assign_equip(&mut rounds, &cols);
    // Round contenant ce tick, ou NO_ROUND (échauffement, redémarrage) : ces événements sont ignorés.
    const NO_ROUND: usize = usize::MAX;
    let round_of = |tick: i32| -> usize {
        rounds
            .iter()
            .position(|r| tick >= r.start_tick && tick <= r.official_end_tick)
            .unwrap_or(NO_ROUND)
    };
    let slot = |e: &GameEvent, prefix: &str| -> Option<usize> {
        let sid = field_u64(e, &format!("{prefix}_steamid"))?;
        slot_of.get(&sid).copied()
    };

    let mut kills = vec![];
    let mut damages = vec![];
    let mut bomb = vec![];
    let mut sounds = vec![];
    // Tirs : (tick, joueur, origine x y z, pitch, yaw), pour les smokes cassées par le spam.
    let mut shots: Vec<(i32, usize, [f32; 5])> = vec![];
    for e in events {
        match e.name.as_str() {
            "player_sound" => {
                if let Some(p) = slot(e, "user") {
                    if round_of(e.tick) != NO_ROUND {
                        let radius = field_i64(e, "radius").unwrap_or(0) as i32;
                        sounds.extend_from_slice(&[e.tick, p as i32, radius, field_bool(e, "step") as i32]);
                    }
                }
            }
            "fire_bullets" => {
                if let (Some(p), Some(x), Some(y), Some(z), Some(pitch), Some(yaw)) = (
                    slot(e, "user"),
                    field_f32(e, "origin_x"),
                    field_f32(e, "origin_y"),
                    field_f32(e, "origin_z"),
                    field_f32(e, "angles_x"),
                    field_f32(e, "angles_y"),
                ) {
                    shots.push((e.tick, p, [x, y, z, pitch, yaw]));
                }
            }
            "player_death" => {
                let pos = |p: Option<usize>| p.map(|p| position_at(&frames, frame_count, players.len(), p, e.tick));
                let (attacker, victim) = (slot(e, "attacker"), slot(e, "user"));
                kills.push(Kill {
                tick: e.tick,
                round: round_of(e.tick),
                attacker,
                victim,
                attacker_pos: pos(attacker),
                victim_pos: pos(victim),
                assister: slot(e, "assister"),
                weapon: field_str(e, "weapon").unwrap_or_default(),
                headshot: field_bool(e, "headshot"),
                wallbang: field_i64(e, "penetrated").unwrap_or(0) > 0,
                through_smoke: field_bool(e, "thrusmoke"),
                noscope: field_bool(e, "noscope"),
                attacker_blind: field_bool(e, "attackerblind"),
                flash_assist: field_bool(e, "assistedflash"),
                })
            }
            "player_hurt" => {
                let attacker = slot(e, "attacker");
                let victim = slot(e, "user");
                let side = |p: usize| side_at(&frames, frame_count, players.len(), p, e.tick);
                let team = match (attacker, victim) {
                    (Some(a), Some(v)) => a != v && side(a) != 0 && side(a) == side(v),
                    _ => false,
                };
                damages.push(Damage {
                    tick: e.tick,
                    attacker,
                    victim,
                    dmg: field_i64(e, "dmg_health").unwrap_or(0) as i32,
                    weapon: field_str(e, "weapon").unwrap_or_default(),
                    team,
                })
            }
            "bomb_planted" | "bomb_defused" | "bomb_exploded" | "bomb_beginplant" | "bomb_begindefuse" => {
                let kind = match e.name.as_str() {
                    "bomb_planted" => "plant",
                    "bomb_defused" => "defuse",
                    "bomb_exploded" => "explode",
                    "bomb_beginplant" => "plant_begin",
                    _ => "defuse_begin",
                };
                let player = slot(e, "user");
                let (x, y, z) = player
                    .map(|p| position_at(&frames, frame_count, players.len(), p, e.tick))
                    .unwrap_or((0.0, 0.0, 0.0));
                // « BombsiteA » -> « A » ; vide hors d'un site ou si la démo ne le dit pas
                let site = field_str(e, "user_last_place_name")
                    .and_then(|p| p.strip_prefix("Bombsite").map(str::to_string))
                    .unwrap_or_default();
                bomb.push(BombEvent { kind: kind.into(), tick: e.tick, player, x, y, z, site });
            }
            _ => {}
        }
    }
    // L'explosion n'a pas de joueur : on la place à l'endroit du dernier plant.
    let mut last_plant = (0.0, 0.0, 0.0);
    for b in bomb.iter_mut() {
        if b.kind == "plant" {
            last_plant = (b.x, b.y, b.z);
        } else if b.kind == "explode" || b.kind == "defuse" {
            (b.x, b.y, b.z) = last_plant;
        }
    }

    kills.retain(|k| k.round != NO_ROUND);
    let mut nades_out = build_nades(&nades, events, &slot_of, &round_of);
    nades_out.retain(|n| n.round != NO_ROUND);
    let smoke_shots = crate::vision::smoke_shots(&shots, &nades_out, 64);
    // Flashs subis : les démos CS2 n'ont pas player_blind, on lit flash_duration
    // et on retrouve le lanceur par la flash qui éclate au même moment.
    let mut blinds = vec![];
    for (tick, p, dur) in collect_blinds(&cols, &slot_of) {
        if round_of(tick) == NO_ROUND {
            continue;
        }
        let by = nades_out
            .iter()
            .find(|n| n.kind == "flash" && n.detonate_tick.is_some_and(|d| (0..=4).contains(&(tick - d))))
            .and_then(|n| n.thrower)
            .map_or(-1.0, |t| t as f32);
        blinds.extend_from_slice(&[tick as f32, p as f32, by, dur]);
    }

    let file_name = path.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let info = MatchInfo {
        id: path.to_string_lossy().to_string(),
        file_name,
        map,
        tickrate: 64,
        frame_step: FRAME_STEP,
        player_fields: PLAYER_FIELDS,
        inv_slots: INV_SLOTS,
        server,
        players: players
            .iter()
            .map(|(sid, name)| Player { steamid: sid.to_string(), name: name.clone() })
            .collect(),
        items,
        rounds,
        kills,
        nades: nades_out,
        bomb,
        damages,
        sounds,
        smoke_shots,
        blinds,
    };
    report("ready", 1.0, 1.0);
    Ok(ParsedMatch { info, frames, frame_count })
}

fn rayon_join3<A: Send, B: Send, C: Send>(
    a: impl FnOnce() -> A + Send,
    b: impl FnOnce() -> B + Send,
    c: impl FnOnce() -> C + Send,
) -> (A, (B, C)) {
    // pas de threads en WebAssembly : une passe après l'autre
    if cfg!(target_arch = "wasm32") {
        return (a(), (b(), c()));
    }
    std::thread::scope(|s| {
        let hb = s.spawn(b);
        let hc = s.spawn(c);
        let ra = a();
        (ra, (hb.join().expect("passe joueurs"), hc.join().expect("passe grenades")))
    })
}

// ---------- accès aux colonnes du parseur ----------

struct Columns<'a> {
    by_name: HashMap<String, &'a PropColumn>,
    len: usize,
}

impl<'a> Columns<'a> {
    fn new(out: &'a DemoOutput) -> Self {
        let mut by_name = HashMap::new();
        let mut len = 0;
        for info in &out.prop_controller.prop_infos {
            if let Some(col) = out.df.get(&info.id) {
                if let Some(d) = &col.data {
                    len = len.max(varvec_len(d));
                }
                by_name.insert(info.prop_friendly_name.clone(), col);
            }
        }
        Columns { by_name, len }
    }
    /// Colonne résolue une fois (la recherche par nom à chaque ligne coûterait cher).
    fn col(&self, name: &str) -> Col<'a> {
        Col(self.by_name.get(name).and_then(|c| c.data.as_ref()))
    }
}

#[derive(Clone, Copy)]
struct Col<'a>(Option<&'a VarVec>);

impl<'a> Col<'a> {
    fn f32(self, i: usize) -> Option<f32> {
        match self.0? {
            VarVec::F32(v) => v.get(i).copied().flatten(),
            VarVec::I32(v) => v.get(i).copied().flatten().map(|x| x as f32),
            VarVec::U32(v) => v.get(i).copied().flatten().map(|x| x as f32),
            _ => None,
        }
    }
    fn i64(self, i: usize) -> Option<i64> {
        match self.0? {
            VarVec::I32(v) => v.get(i).copied().flatten().map(|x| x as i64),
            VarVec::U32(v) => v.get(i).copied().flatten().map(|x| x as i64),
            VarVec::U64(v) => v.get(i).copied().flatten().map(|x| x as i64),
            VarVec::F32(v) => v.get(i).copied().flatten().map(|x| x as i64),
            _ => None,
        }
    }
    fn u64(self, i: usize) -> Option<u64> {
        match self.0? {
            VarVec::U64(v) => v.get(i).copied().flatten(),
            _ => self.i64(i).map(|x| x as u64),
        }
    }
    fn bool(self, i: usize) -> bool {
        match self.0 {
            Some(VarVec::Bool(v)) => v.get(i).copied().flatten().unwrap_or(false),
            _ => false,
        }
    }
    fn str(self, i: usize) -> Option<&'a str> {
        match self.0? {
            VarVec::String(v) => v.get(i).and_then(|s| s.as_deref()),
            _ => None,
        }
    }
    fn strvec(self, i: usize) -> Option<&'a Vec<String>> {
        match self.0? {
            VarVec::StringVec(v) => v.get(i),
            _ => None,
        }
    }
}

fn varvec_len(d: &VarVec) -> usize {
    match d {
        VarVec::F32(v) => v.len(),
        VarVec::I32(v) => v.len(),
        VarVec::U32(v) => v.len(),
        VarVec::U64(v) => v.len(),
        VarVec::Bool(v) => v.len(),
        VarVec::String(v) => v.len(),
        VarVec::StringVec(v) => v.len(),
        _ => 0,
    }
}

// ---------- joueurs et images ----------

/// Joueurs ayant joué (équipe T ou CT à un moment), triés par équipe de départ puis par nom.
/// Renvoie (steamid, pseudo, nom de l'équipe).
fn collect_players(c: &Columns) -> Vec<(u64, String, String)> {
    let mut seen: HashMap<u64, (String, i64, String)> = HashMap::new();
    let k_name = c.col("name");
    let k_steamid = c.col("steamid");
    let k_team_clan_name = c.col("team_clan_name");
    let k_team_num = c.col("team_num");
    for i in 0..c.len {
        let team = k_team_num.i64(i).unwrap_or(0);
        if team != 2 && team != 3 {
            continue;
        }
        let Some(sid) = k_steamid.u64(i) else { continue };
        if sid == 0 {
            continue;
        }
        let name = k_name.str(i).unwrap_or("?");
        let clan = k_team_clan_name.str(i).unwrap_or("");
        let e = seen.entry(sid).or_insert_with(|| (name.to_string(), team, clan.to_string()));
        // garde le dernier pseudo et la dernière équipe connus, sans allouer à chaque ligne
        if e.0 != name {
            e.0 = name.to_string();
        }
        if !clan.is_empty() && e.2 != clan {
            e.2 = clan.to_string();
        }
    }
    let mut v: Vec<(u64, String, i64, String)> =
        seen.into_iter().map(|(sid, (name, team, clan))| (sid, name, team, clan)).collect();
    v.sort_by(|a, b| b.2.cmp(&a.2).then(a.1.to_lowercase().cmp(&b.1.to_lowercase())));
    v.into_iter().map(|(sid, name, _, clan)| (sid, name, clan)).collect()
}

/// Valeur de l'équipement de chaque camp 5 s après le freeze time, comme `scripts/patterns.py`.
/// Lue une fois par round dans les colonnes du parsing, sans rien ajouter aux images.
fn assign_equip(rounds: &mut [Round], c: &Columns) {
    let at: HashMap<i64, usize> =
        rounds.iter().enumerate().map(|(i, r)| ((r.freeze_end_tick + 5 * 64) as i64, i)).collect();
    let (k_tick, k_team, k_equip) = (c.col("tick"), c.col("team_num"), c.col("current_equip_value"));
    for i in 0..c.len {
        let Some(&ri) = k_tick.i64(i).and_then(|t| at.get(&t)) else { continue };
        let equip = k_equip.i64(i).unwrap_or(0).max(0) as u32;
        match k_team.i64(i) {
            Some(3) => rounds[ri].equip_ct += equip,
            Some(2) => rounds[ri].equip_t += equip,
            _ => {}
        }
    }
}

/// Nom des équipes CT / T de chaque round (d'après le camp des joueurs au freeze end),
/// puis score cumulé par équipe.
fn assign_teams(rounds: &mut [Round], frames: &[f32], frame_count: usize, clans: &[String]) {
    let n = clans.len();
    let mut wins: HashMap<String, u32> = HashMap::new();
    for r in rounds.iter_mut() {
        let fi = ((r.freeze_end_tick / FRAME_STEP) as usize).min(frame_count.saturating_sub(1));
        let mut ct = None;
        let mut t = None;
        for s in 0..n {
            let fl = frames[fi * n * PLAYER_FIELDS + s * PLAYER_FIELDS + 7] as u32;
            if fl & flags::CT != 0 && ct.is_none() && !clans[s].is_empty() {
                ct = Some(clans[s].clone());
            }
            if fl & flags::T != 0 && t.is_none() && !clans[s].is_empty() {
                t = Some(clans[s].clone());
            }
        }
        r.ct_team = ct.unwrap_or_else(|| "CT".into());
        r.t_team = t.unwrap_or_else(|| "T".into());
        let winner = if r.winner == "CT" { r.ct_team.clone() } else { r.t_team.clone() };
        *wins.entry(winner).or_default() += 1;
        r.score_ct = *wins.get(&r.ct_team).unwrap_or(&0);
        r.score_t = *wins.get(&r.t_team).unwrap_or(&0);
    }
}

fn build_frames(
    c: &Columns,
    slot_of: &HashMap<u64, usize>,
    n_players: usize,
) -> (Vec<f32>, usize, Vec<String>) {
    let mut max_tick = 0;
    let k_tick = c.col("tick");
    for i in 0..c.len {
        max_tick = max_tick.max(k_tick.i64(i).unwrap_or(0) as i32);
    }
    let frame_count = (max_tick / FRAME_STEP + 1) as usize;
    let stride = n_players * PLAYER_FIELDS;
    let mut frames = vec![0f32; frame_count * stride];

    let mut items: Vec<String> = vec![String::new()];
    let mut item_idx: HashMap<String, usize> = HashMap::new();
    let mut intern = |s: &str, items: &mut Vec<String>| -> f32 {
        if s.is_empty() {
            return 0.0;
        }
        if let Some(&i) = item_idx.get(s) {
            return i as f32;
        }
        items.push(s.to_string());
        item_idx.insert(s.to_string(), items.len() - 1);
        (items.len() - 1) as f32
    };

    let k_active_weapon_name = c.col("active_weapon_name");
    let k_armor_value = c.col("armor_value");
    let k_balance = c.col("balance");
    let k_has_defuser = c.col("has_defuser");
    let k_has_helmet = c.col("has_helmet");
    let k_health = c.col("health");
    let k_inventory = c.col("inventory");
    let k_is_alive = c.col("is_alive");
    let k_is_defusing = c.col("is_defusing");
    let k_duck_amount = c.col("duck_amount");
    let k_steamid = c.col("steamid");
    let k_team_num = c.col("team_num");
    let k_tick = c.col("tick");
    let k_x = c.col("X");
    let k_y = c.col("Y");
    let k_yaw = c.col("yaw");
    let k_z = c.col("Z");
    for i in 0..c.len {
        let Some(tick) = k_tick.i64(i) else { continue };
        let tick = tick as i32;
        if tick < 0 || tick % FRAME_STEP != 0 {
            continue;
        }
        let Some(sid) = k_steamid.u64(i) else { continue };
        let Some(&slot) = slot_of.get(&sid) else { continue };
        let base = (tick / FRAME_STEP) as usize * stride + slot * PLAYER_FIELDS;
        let f = &mut frames[base..base + PLAYER_FIELDS];

        let team = k_team_num.i64(i).unwrap_or(0);
        let mut fl = 0u32;
        if k_is_alive.bool(i) {
            fl |= flags::ALIVE;
        }
        if k_has_helmet.bool(i) {
            fl |= flags::HELMET;
        }
        if k_has_defuser.bool(i) {
            fl |= flags::DEFUSER;
        }
        if k_is_defusing.bool(i) {
            fl |= flags::DEFUSING;
        }
        if k_duck_amount.f32(i).unwrap_or(0.0) > 0.5 {
            fl |= flags::DUCKING;
        }
        match team {
            3 => fl |= flags::CT,
            2 => fl |= flags::T,
            _ => {}
        }
        f[0] = k_x.f32(i).unwrap_or(0.0);
        f[1] = k_y.f32(i).unwrap_or(0.0);
        f[2] = k_z.f32(i).unwrap_or(0.0);
        f[3] = k_yaw.f32(i).unwrap_or(0.0);
        f[4] = k_health.f32(i).unwrap_or(0.0);
        f[5] = k_armor_value.f32(i).unwrap_or(0.0);
        f[6] = k_balance.f32(i).unwrap_or(0.0);
        f[7] = fl as f32;
        f[8] = intern(k_active_weapon_name.str(i).unwrap_or(""), &mut items);
        if let Some(inv) = k_inventory.strvec(i) {
            for (k, it) in inv.iter().take(INV_SLOTS).enumerate() {
                f[9 + k] = intern(it, &mut items);
            }
        }
    }
    (frames, frame_count, items)
}

/// Débuts de flash : (tick, joueur, durée en s), quand flash_duration passe à une nouvelle valeur > 0.
/// Les lignes du parseur arrivent par tick croissant.
fn collect_blinds(c: &Columns, slot_of: &HashMap<u64, usize>) -> Vec<(i32, usize, f32)> {
    let (k_tick, k_steamid, k_flash) = (c.col("tick"), c.col("steamid"), c.col("flash_duration"));
    let mut last: HashMap<usize, f32> = HashMap::new();
    let mut out = vec![];
    for i in 0..c.len {
        let (Some(tick), Some(sid)) = (k_tick.i64(i), k_steamid.u64(i)) else { continue };
        let Some(&slot) = slot_of.get(&sid) else { continue };
        let dur = k_flash.f32(i).unwrap_or(0.0);
        let prev = last.insert(slot, dur).unwrap_or(0.0);
        if dur > 0.0 && dur != prev {
            out.push((tick as i32, slot, dur));
        }
    }
    out
}

/// Camp d'un joueur à un tick (flags CT / T, 0 si inconnu).
fn side_at(frames: &[f32], frame_count: usize, n: usize, slot: usize, tick: i32) -> u32 {
    let fi = ((tick / FRAME_STEP).max(0) as usize).min(frame_count.saturating_sub(1));
    let fl = frames[fi * n * PLAYER_FIELDS + slot * PLAYER_FIELDS + 7] as u32;
    fl & (flags::CT | flags::T)
}

fn position_at(frames: &[f32], frame_count: usize, n: usize, slot: usize, tick: i32) -> (f32, f32, f32) {
    let fi = ((tick / FRAME_STEP).max(0) as usize).min(frame_count.saturating_sub(1));
    let b = fi * n * PLAYER_FIELDS + slot * PLAYER_FIELDS;
    (frames[b], frames[b + 1], frames[b + 2])
}

// ---------- rounds ----------

fn build_rounds(events: &[GameEvent], max_tick: i32) -> Vec<Round> {
    let ticks_of = |name: &str| -> Vec<i32> {
        let mut v: Vec<i32> = events.iter().filter(|e| e.name == name).map(|e| e.tick).collect();
        v.sort();
        v
    };
    let starts = ticks_of("round_start");
    let freeze_ends = ticks_of("round_freeze_end");
    let official = ticks_of("round_officially_ended");

    let mut ends: Vec<&GameEvent> = events
        .iter()
        .filter(|e| e.name == "round_end" && !field_bool(e, "is_warmup_period"))
        .collect();
    ends.sort_by_key(|e| e.tick);

    // Un redémarrage du match (total_rounds_played qui redescend) efface les rounds d'avant.
    let mut kept: Vec<&GameEvent> = vec![];
    let mut prev_played = -1;
    for e in ends {
        let played = field_i64(e, "total_rounds_played").unwrap_or(0);
        if played < prev_played {
            kept.clear();
        }
        prev_played = played;
        kept.push(e);
    }

    let mut rounds = vec![];
    let mut prev_end = 0;
    for (i, e) in kept.iter().enumerate() {
        let end = e.tick;
        let start = starts.iter().rev().find(|&&t| t <= end && t >= prev_end).copied().unwrap_or(prev_end);
        let freeze_end = freeze_ends.iter().rev().find(|&&t| t <= end && t >= start).copied().unwrap_or(start);
        let next_start = kept.get(i + 1).map(|n| {
            starts.iter().rev().find(|&&t| t <= n.tick && t > end).copied().unwrap_or(n.tick)
        });
        let official_end = official
            .iter()
            .find(|&&t| t > end)
            .copied()
            .filter(|&t| next_start.map_or(true, |ns| t <= ns))
            .or(next_start.map(|ns| ns - 1))
            .unwrap_or((end + 5 * 64).min(max_tick));

        let winner = field_str(e, "winner").unwrap_or_default();
        // Faux rounds d'un redémarrage de match (mp_restartgame) : pas de vainqueur,
        // ou fin moins d'une seconde après le début de l'action.
        if (winner != "CT" && winner != "T") || end - freeze_end < 64 {
            prev_end = end;
            continue;
        }
        rounds.push(Round {
            num: rounds.len() as u32 + 1,
            start_tick: start,
            freeze_end_tick: freeze_end,
            end_tick: end,
            official_end_tick: official_end,
            winner,
            reason: field_str(e, "reason").unwrap_or_default(),
            // remplis ensuite par assign_teams
            score_ct: 0,
            score_t: 0,
            equip_ct: 0,
            equip_t: 0,
            ct_team: String::new(),
            t_team: String::new(),
        });
        prev_end = official_end;
    }
    rounds
}

// ---------- grenades ----------

fn nade_kind(t: &str) -> Option<&'static str> {
    let t = t.to_lowercase();
    if t.contains("smoke") {
        Some("smoke")
    } else if t.contains("flash") {
        Some("flash")
    } else if t.contains("he") && t.contains("grenade") && !t.contains("smoke") {
        Some("he")
    } else if t.contains("molotov") || t.contains("incendiary") || t.contains("inferno") {
        Some("molotov")
    } else if t.contains("decoy") {
        Some("decoy")
    } else {
        None
    }
}

fn build_nades(
    out: &DemoOutput,
    events: &[GameEvent],
    slot_of: &HashMap<u64, usize>,
    round_of: &impl Fn(i32) -> usize,
) -> Vec<Nade> {
    let c = Columns::new(out);
    // (entity_id) -> lignes (tick, x, y, z, type, steamid), uniquement quand la grenade est en vol.
    let mut by_ent: HashMap<i64, Vec<(i32, f32, f32, f32, &str, u64)>> = HashMap::new();
    let k_grenade_entity_id = c.col("grenade_entity_id");
    let k_grenade_type = c.col("grenade_type");
    let k_steamid = c.col("steamid");
    let k_tick = c.col("tick");
    let k_x = c.col("x");
    let k_y = c.col("y");
    let k_z = c.col("z");
    for i in 0..c.len {
        let (Some(x), Some(y)) = (k_x.f32(i), k_y.f32(i)) else { continue };
        let Some(ent) = k_grenade_entity_id.i64(i) else { continue };
        let Some(tick) = k_tick.i64(i) else { continue };
        let kind = k_grenade_type.str(i).unwrap_or("");
        let sid = k_steamid.u64(i).unwrap_or(0);
        by_ent.entry(ent).or_default().push((tick as i32, x, y, k_z.f32(i).unwrap_or(0.0), kind, sid));
    }

    // Événements d'explosion indexés par entité.
    let mut det: HashMap<(&str, i64), Vec<(i32, f32, f32, f32)>> = HashMap::new();
    let mut ends: HashMap<(&str, i64), Vec<i32>> = HashMap::new();
    let mut infernos: Vec<(i32, i64, f32, f32, f32)> = vec![];
    for e in events {
        let ent = field_i64(e, "entityid").unwrap_or(-1);
        let pos = (
            e.tick,
            field_f32(e, "x").unwrap_or(0.0),
            field_f32(e, "y").unwrap_or(0.0),
            field_f32(e, "z").unwrap_or(0.0),
        );
        match e.name.as_str() {
            "smokegrenade_detonate" => det.entry(("smoke", ent)).or_default().push(pos),
            "flashbang_detonate" => det.entry(("flash", ent)).or_default().push(pos),
            "hegrenade_detonate" => det.entry(("he", ent)).or_default().push(pos),
            "decoy_started" => det.entry(("decoy", ent)).or_default().push(pos),
            "smokegrenade_expired" => ends.entry(("smoke", ent)).or_default().push(e.tick),
            "decoy_detonate" => ends.entry(("decoy", ent)).or_default().push(e.tick),
            "inferno_startburn" => infernos.push((e.tick, ent, pos.1, pos.2, pos.3)),
            "inferno_expire" => ends.entry(("molotov", ent)).or_default().push(e.tick),
            _ => {}
        }
    }

    let mut nades = vec![];
    for (ent, mut rows) in by_ent {
        rows.sort_by_key(|r| r.0);
        // Un même numéro d'entité est réutilisé : on coupe la trajectoire aux trous de plus d'1/4 s.
        let mut segments: Vec<Vec<(i32, f32, f32, f32, &str, u64)>> = vec![];
        for r in rows {
            match segments.last_mut() {
                Some(s) if r.0 - s.last().unwrap().0 <= 16 => s.push(r),
                _ => segments.push(vec![r]),
            }
        }
        for seg in segments {
            let Some(kind) = nade_kind(seg[0].4) else { continue };
            let first = seg[0].0;
            let last = seg.last().unwrap().0;
            let (lx, ly, lz) = (seg.last().unwrap().1, seg.last().unwrap().2, seg.last().unwrap().3);
            let (mut detonate, mut end, mut pos) = (None, None, (lx, ly, lz));
            if kind == "molotov" {
                // Le feu est une autre entité : on prend le départ de feu le plus proche, juste après.
                if let Some(f) = infernos
                    .iter()
                    .filter(|f| f.0 >= first && f.0 <= last + 32)
                    .min_by(|a, b| dist2(a.2, a.3, lx, ly).total_cmp(&dist2(b.2, b.3, lx, ly)))
                    .filter(|f| dist2(f.2, f.3, lx, ly) < 300.0 * 300.0)
                {
                    detonate = Some(f.0);
                    pos = (f.2, f.3, f.4);
                    end = ends
                        .get(&("molotov", f.1))
                        .and_then(|v| v.iter().find(|&&t| t >= f.0).copied());
                }
            } else if let Some(d) = det
                .get(&(kind, ent))
                .and_then(|v| v.iter().find(|d| d.0 >= first && d.0 <= last + 32))
            {
                detonate = Some(d.0);
                pos = (d.1, d.2, d.3);
                end = ends.get(&(kind, ent)).and_then(|v| v.iter().find(|&&t| t >= d.0).copied());
            }
            if kind == "flash" || kind == "he" {
                end = detonate;
            }

            // Trajectoire jusqu'à l'explosion seulement : une smoke reste une entité au sol
            // pendant toute sa durée, ce n'est plus un vol.
            let cutoff = detonate.unwrap_or(last);
            let flying: Vec<_> = seg.iter().filter(|r| r.0 <= cutoff).collect();
            let mut path = Vec::with_capacity(flying.len() / 2 * 4 + 8);
            for (k, r) in flying.iter().enumerate() {
                if k % 2 == 0 || k == flying.len() - 1 {
                    path.extend_from_slice(&[r.0 as f32, r.1, r.2, r.3]);
                }
            }
            if detonate.is_some() {
                // dernier point = point d'éclatement exact
                path.extend_from_slice(&[cutoff as f32, pos.0, pos.1, pos.2]);
            }

            nades.push(Nade {
                kind: kind.into(),
                thrower: slot_of.get(&seg[0].5).copied(),
                round: round_of(first),
                throw_tick: first,
                detonate_tick: detonate,
                end_tick: end,
                x: pos.0,
                y: pos.1,
                z: pos.2,
                path,
            });
        }
    }
    nades.sort_by_key(|n| n.throw_tick);
    nades
}

fn dist2(ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    (ax - bx).powi(2) + (ay - by).powi(2)
}

// ---------- champs d'événements ----------

fn field<'a>(e: &'a GameEvent, name: &str) -> Option<&'a Variant> {
    e.fields.iter().find(|f| f.name == name).and_then(|f| f.data.as_ref())
}

fn field_str(e: &GameEvent, name: &str) -> Option<String> {
    match field(e, name)? {
        Variant::String(s) => Some(s.clone()),
        v => Some(format!("{v:?}")),
    }
}

fn field_i64(e: &GameEvent, name: &str) -> Option<i64> {
    match field(e, name)? {
        Variant::I32(v) => Some(*v as i64),
        Variant::U32(v) => Some(*v as i64),
        Variant::U64(v) => Some(*v as i64),
        Variant::F32(v) => Some(*v as i64),
        Variant::Bool(b) => Some(*b as i64),
        Variant::String(s) => s.parse().ok(),
        _ => None,
    }
}

fn field_u64(e: &GameEvent, name: &str) -> Option<u64> {
    match field(e, name)? {
        Variant::U64(v) => Some(*v),
        Variant::String(s) => s.parse().ok(),
        _ => field_i64(e, name).map(|v| v as u64),
    }
    .filter(|&v| v != 0)
}

fn field_f32(e: &GameEvent, name: &str) -> Option<f32> {
    match field(e, name)? {
        Variant::F32(v) => Some(*v),
        Variant::I32(v) => Some(*v as f32),
        _ => None,
    }
}

fn field_bool(e: &GameEvent, name: &str) -> bool {
    match field(e, name) {
        Some(Variant::Bool(b)) => *b,
        Some(Variant::I32(v)) => *v != 0,
        _ => false,
    }
}

"""Propositions automatiques de strat T pour chaque round (E2, outil interne de dev, voir docs/strat-labelling.md §2).

Lit data/parsed/rounds.parquet (maps valides), les tracks et les événements parsés, applique les règles de
data/taxonomy/v<n>.json et écrit data/labels.db : demos, rounds, taxonomies, et une ligne source='auto'
par round et par dimension. Aucun label humain n'est écrit ici.

Usage :  python scripts/autolabel.py [--taxonomy 2]   (par défaut : la dernière version de data/taxonomy/)
Prérequis : ingest_strats.py
"""
import argparse
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from ingest_strats import TICKRATE, load_zones, zone_of
from parse_demos import OUT, ROOT
from patterns import buy_type

DB = ROOT / "data" / "labels.db"
MODEL = "rules-v3"
DT = 0.25  # pas des tracks (4 Hz)
NADES = {"smokes": "smoke", "molotovs": "molotov", "flashes": "flash", "he": "he"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS demos (
  demo_id TEXT PRIMARY KEY, hf_path TEXT, hf_revision TEXT,
  event TEXT, tier TEXT, played_at TEXT, map TEXT,
  team_a TEXT, team_b TEXT, match_id TEXT,
  parser_version TEXT, parsed_at TEXT
);
CREATE TABLE IF NOT EXISTS rounds (
  demo_id TEXT, freeze_end_tick INT, round_num INT,
  t_team TEXT, ct_team TEXT, winner TEXT, reason TEXT,
  buy_t TEXT, buy_ct TEXT, plant_tick INT, plant_site TEXT,
  PRIMARY KEY (demo_id, freeze_end_tick)
);
CREATE TABLE IF NOT EXISTS taxonomies (
  version INT PRIMARY KEY, created_at TEXT, definition_json TEXT, migration_notes TEXT
);
CREATE TABLE IF NOT EXISTS batches (
  batch_id INT PRIMARY KEY, created_at TEXT, map TEXT,
  taxonomy_version INT, model_version TEXT, strategy TEXT
);
CREATE TABLE IF NOT EXISTS batch_rounds (
  batch_id INT, demo_id TEXT, freeze_end_tick INT, priority REAL, blind INT,
  PRIMARY KEY (batch_id, demo_id, freeze_end_tick)
);
CREATE TABLE IF NOT EXISTS labels (
  id INTEGER PRIMARY KEY,
  demo_id TEXT, freeze_end_tick INT, dimension TEXT, value_json TEXT,
  taxonomy_version INT, source TEXT, author TEXT, model_version TEXT,
  auto_confidence REAL, proposed_json TEXT, human_confidence TEXT,
  batch_id INT, created_at TEXT, supersedes INT
);
CREATE INDEX IF NOT EXISTS labels_round ON labels (demo_id, freeze_end_tick);
"""


def conf(value: float, threshold: float, scale: float) -> float:
    """Confiance d'une règle à seuil : 0,5 sur le seuil, proche de 1 loin du seuil."""
    return round(float(np.clip(0.5 + abs(value - threshold) / scale, 0.5, 0.99)), 2)


def best_window(times: list[float], width: float) -> list[float]:
    """Plus grand groupe d'instants contenus dans une fenêtre de `width` secondes."""
    times = sorted(times)
    best: list[float] = []
    for i, t0 in enumerate(times):
        group = [t for t in times[i:] if t - t0 <= width]
        if len(group) > len(best):
            best = group
    return best


class Demo:
    """Données d'une démo, découpées par round."""

    def __init__(self, d: Path, zones: list[dict] | None, map_name: str):
        self.zones = zones or []
        self.tracks = pd.read_parquet(d / "tracks.parquet")
        self.kills = self._load(d, "kills")
        nades = []
        for f, kind in NADES.items():
            n = self._load(d, f)
            if len(n):
                n = n[n["user_team_num"] == 2]
                nades.append(pd.DataFrame({"tick": n["tick"], "kind": kind,
                                           "zone": zone_of(zones, n["x"].to_numpy(), n["y"].to_numpy(), n["z"].to_numpy(), map_name)}))
        self.nades = pd.concat(nades, ignore_index=True) if nades else pd.DataFrame(columns=["tick", "kind", "zone"])
        self.plants = self._load(d, "bomb_planted")
        self.ticks = pd.read_parquet(d / "ticks.parquet",
                                     columns=["tick", "steamid", "team_num", "current_equip_value", "X", "Y", "Z", "is_alive"])
        ct = self.ticks[(self.ticks["team_num"] == 3) & self.ticks["is_alive"]]
        self.ct = pd.DataFrame({"tick": ct["tick"].to_numpy(),
                                "zone": zone_of(zones, ct["X"].to_numpy(), ct["Y"].to_numpy(), ct["Z"].to_numpy(), map_name)})

    @staticmethod
    def _load(d: Path, name: str) -> pd.DataFrame:
        f = d / f"{name}.parquet"
        return pd.read_parquet(f) if f.exists() else pd.DataFrame(columns=["tick"])


def label_round(dm: Demo, r, tax: dict, mc: dict) -> tuple[dict, dict]:
    """(colonnes de la table rounds, {dimension: (valeur, confiance)}) pour un round."""
    fe, end = int(r.freeze_end_tick), int(r.end_tick)
    t_of = lambda tick: (np.asarray(tick) - fe) / TICKRATE
    sites = {z["name"]: z["site"] for z in dm.zones if z["site"]}
    site_zones = lambda s: [n for n, v in sites.items() if v == s]
    approach = {z: s for s, zs in mc["approach"].items() for z in zs}
    j = tax["judged"]

    tr = dm.tracks[(dm.tracks["freeze_end_tick"] == fe) & dm.tracks["alive"]]
    nades = dm.nades[(dm.nades["tick"] >= fe) & (dm.nades["tick"] <= end)].assign(t=lambda x: t_of(x["tick"]))
    kills = dm.kills[(dm.kills["tick"] >= fe) & (dm.kills["tick"] <= end)].sort_values("tick")
    round_len = (end - fe) / TICKRATE

    # --- plant et engagement
    plant_tick = plant_site = t_plant = None
    if len(dm.plants):
        p = dm.plants[(dm.plants["tick"] >= fe) & (dm.plants["tick"] <= end)]
        if len(p):
            p = p.iloc[0]
            plant_tick, t_plant = int(p["tick"]), float(t_of(p["tick"]))
            z = zone_of(dm.zones, np.array([p["user_X"]]), np.array([p["user_Y"]]), np.array([0.0]))[0] or p["user_last_place_name"]
            plant_site = sites.get(z) or next((s for s, zs in mc["siteArea"].items() if z in zs), None)
    ge = tax["engagement"]
    area = {z: s for s, zs in mc["siteArea"].items() for z in zs}
    alive_n = tr.groupby("t").size()
    g = (tr[tr["zone"].isin(list(area))].assign(site=lambda x: x["zone"].map(area), core=lambda x: x["zone"].isin(list(sites)))
         .groupby(["t", "site"]).agg(n=("steamid", "size"), core=("core", "sum")).reset_index())
    g = g[(g["n"] >= ge["min_t"]) & (g["core"] >= ge["min_t_on_site"])
          & (~ge["majority_of_alive"] | (g["n"] * 2 > g["t"].map(alive_n)))]
    e3 = (float(g["t"].iat[0]), g["site"].iat[0]) if len(g) else None
    eng = min([c for c in [e3, (t_plant, plant_site) if t_plant is not None else None] if c], default=None,
              key=lambda c: c[0])
    eng_t, eng_site = eng if eng else (None, None)
    final_site = plant_site or eng_site
    horizon = eng_t if eng_t is not None else round_len

    # --- buy (valeur d'équipement 4 à 6 s après le freeze time, comme patterns.py)
    tk = dm.ticks[(dm.ticks["tick"] >= fe + 4 * TICKRATE) & (dm.ticks["tick"] <= fe + 6 * TICKRATE)]
    equip = tk.groupby(["team_num", "steamid"])["current_equip_value"].max().groupby("team_num").sum()
    buy = {side: buy_type(int(r.round_num) - 1, float(equip.get(num, 0))) for side, num in (("T", 2), ("CT", 3))}

    # --- mapControl
    before = tr[tr["t"] <= horizon - tax["computed"]["mapControl"]["margin_s"]]
    stay = before[before["zone"].isin(mc["mapControl"])].groupby(["zone", "steamid"]).size() * DT
    control = sorted({z for (z, _), s in stay.items() if s >= tax["computed"]["mapControl"]["min_presence_s"]})

    # --- roundAltered : première cause dans le temps
    ra = tax["computed"]["roundAltered"]
    causes = []
    alive = {2: 5, 3: 5}
    # shortcut: ctPush ne voit que les kills (pas un CT poussé sans contact), passer aux positions CT de ticks.parquet si la règle rate trop
    push = set(mc["ctPushZones"])
    for _, k in kills.iterrows():
        tk_ = float(t_of(k["tick"]))
        if eng_t is not None and tk_ >= eng_t:
            break
        if tk_ < ra["early_pick_before_s"] and k["user_team_num"] in (2, 3):
            causes.append((tk_, "earlyPickT" if k["user_team_num"] == 3 else "earlyPickCT"))
        ct_pos = [(k["user_X"], k["user_Y"], k["user_last_place_name"])] if k["user_team_num"] == 3 else []
        if k.get("attacker_team_num") == 3:
            ct_pos.append((k["attacker_X"], k["attacker_Y"], k["attacker_last_place_name"]))
        for x, y, place in ct_pos:  # pas de Z dans les kills : le callout Valve de l'événement sert de repli
            if (zone_of(dm.zones, np.array([x]), np.array([y]), np.array([0.0]))[0] or place) in push:
                causes.append((tk_, "ctPush"))
        if k["user_team_num"] in alive:
            alive[k["user_team_num"]] -= 1
            if abs(alive[2] - alive[3]) >= ra["man_advantage_min_gap"]:
                causes.append((tk_, "manAdvantage"))
    altered_t, altered = min(causes) if causes else (None, None)

    # --- tempo
    g = j["tempo"]["guide"]
    bounds = [g["rush_before_s"], g["fast_before_s"], g["default_before_s"]]
    t_ref = eng_t if eng_t is not None else (altered_t if altered_t is not None else round_len)
    tempo = ["rush", "fast", "default", "slow"][int(np.searchsorted(bounds, t_ref, side="right"))]
    tempo_c = conf(t_ref, min(bounds, key=lambda b: abs(b - t_ref)), 10) if eng_t is not None else 0.4

    # --- executeType
    g = j["executeType"]["guide"]
    split, split_c = False, 0.9  # pas d'engagement ou pas d'entrée groupée : pas de split
    if eng_site is None:
        execute, execute_c = "none", 0.9
    else:
        sz = site_zones(eng_site)
        entries, prev = {}, {}
        for sid, p in tr[tr["t"] <= eng_t + g["entry_window_s"]].sort_values("t").groupby("steamid"):
            inside = p["zone"].isin(sz).to_numpy()
            if inside.any():
                i = int(inside.argmax())
                entries[sid] = float(p["t"].iat[i])
                outside = p["zone"].iloc[:i].dropna()
                prev[sid] = outside.iat[-1] if len(outside) else None
        group = best_window(list(entries.values()), g["entry_window_s"])
        if not group:
            execute, execute_c = "contact", 0.4
            split_c = 0.5
        else:
            t0 = group[0]
            who = [s for s, t in entries.items() if t0 <= t <= group[-1]]
            area = mc["siteArea"][eng_site]
            # seules les smokes posées avant l'entrée font une exec ; les utilitaires lancés en arrivant n'en font pas une
            smokes = int(((nades["t"] >= t0 - g["fullexec_smoke_window_s"]) & (nades["t"] <= t0 + g["fullexec_smoke_after_entry_s"])
                          & (nades["kind"] == "smoke") & nades["zone"].isin(mc["execSmokeZones"][eng_site])).sum())
            entry_tick = round((fe + t0 * TICKRATE) / 16) * 16  # ticks.parquet est à 4 Hz, calé sur tick % 16
            defend = set(area) | set(mc["approach"][eng_site])
            ct_def = int(((dm.ct["tick"] == entry_tick) & dm.ct["zone"].isin(defend)).sum())
            per_access = pd.Series([prev[s] for s in who]).value_counts()
            # le split est indépendant de la préparation : un fullExec ou un contact peut être un split
            accesses = int((per_access >= j["split"]["guide"]["min_t_per_access"]).sum())
            split, split_c = accesses >= 2, 0.7 if accesses >= 2 else 0.6
            if len(who) >= g["fullexec_min_t"] and smokes >= g["fullexec_min_smokes"]:
                execute, execute_c = "fullExec", conf(smokes, g["fullexec_min_smokes"] - 0.5, 3)
            elif ct_def <= g["maptake_max_ct_defenders"]:
                execute, execute_c = "mapTake", 0.8 if ct_def == 0 else 0.6
            else:
                execute, execute_c = "contact", 0.8 if smokes == 0 else 0.6

    # --- fake : avant le premier engagement, sur l'autre site
    g = j["fake"]["guide"]
    fake, fake_c = None, 0.6
    if eng_site is not None:
        other = "B" if eng_site == "A" else "A"
        w0 = eng_t - g["window_before_engagement_s"]
        util = int(((nades["t"] >= w0) & (nades["t"] < eng_t) & nades["zone"].isin(mc["siteArea"][other])).sum())
        win = tr[(tr["t"] >= w0) & (tr["t"] < eng_t) & tr["zone"].isin(site_zones(other))]
        contact = int(win.groupby("t").size().max()) if len(win) else 0
        if util >= g["min_utility"] or contact >= g["min_t_contact"]:
            fake = {"site": other, "utilityHeavy": util >= g["heavy_min_utility"]}
            fake_c = 0.8 if util >= g["heavy_min_utility"] or contact >= 3 else 0.6
        else:
            fake_c = 0.9 if util == 0 and contact == 0 else 0.7

    # --- lurk : un T seul sur l'approche de l'autre site
    g = j["lurk"]["guide"]
    lurk, lurk_c = False, 0.5
    if final_site is not None:
        far = [z for z, s in approach.items() if s != final_site]
        b = tr[tr["t"] < horizon]
        alone = b[b.groupby(["t", "zone"])["steamid"].transform("size") == 1]
        per_t = alone[alone["zone"].isin(far)].groupby("steamid").size() * DT
        longest = float(per_t.max()) if len(per_t) else 0.0
        lurk, lurk_c = longest >= g["min_alone_s"], conf(longest, g["min_alone_s"], 15)

    # --- rotate : après after_s, ≥ min_t T passent de l'approche d'un site à celle de l'autre
    g = j["rotate"]["guide"]
    movers = 0
    for _, p in tr[tr["t"] >= g["after_s"]].sort_values("t").groupby("steamid"):
        seq = [s for s in p["zone"].map(approach).dropna()]
        movers += any(a != b for a, b in zip(seq, seq[1:]))
    rotate, rotate_c = movers >= g["min_t"], conf(movers, g["min_t"] - 0.5, 2)

    row = {"buy_t": buy["T"], "buy_ct": buy["CT"], "plant_tick": plant_tick, "plant_site": plant_site}
    dims = {
        "engagement": ({"t": eng_t, "site": eng_site}, 1.0),
        "finalSite": (final_site, 1.0),
        "mapControl": (control, 1.0),
        "buy": (buy["T"], 1.0),
        "roundAltered": (altered, 1.0),
        "tempo": (tempo, tempo_c),
        "executeType": (execute, execute_c),
        "split": (bool(split), split_c),
        "fake": (fake, fake_c),
        "lurk": (bool(lurk), lurk_c),
        "rotate": (bool(rotate), rotate_c),
    }
    return row, dims


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taxonomy", type=int, help="version (défaut : la dernière)")
    a = ap.parse_args()
    versions = sorted(int(f.stem[1:]) for f in (ROOT / "data" / "taxonomy").glob("v*.json"))
    tax_file = ROOT / "data" / "taxonomy" / f"v{a.taxonomy or versions[-1]}.json"
    tax = json.loads(tax_file.read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")

    rounds = pd.read_parquet(OUT / "rounds.parquet")
    rounds = rounds[rounds["valid"] & rounds["map"].isin(tax["maps"])]
    con = sqlite3.connect(DB)
    con.executescript(SCHEMA)
    old = con.execute("SELECT definition_json FROM taxonomies WHERE version = ?", (tax["version"],)).fetchone()
    if old and json.loads(old[0]) != tax:
        humans = con.execute("SELECT COUNT(*) FROM labels WHERE taxonomy_version = ? AND source != 'auto'",
                             (tax["version"],)).fetchone()[0]
        # une taxonomie déjà utilisée par des labels humains ne se modifie plus : il faut une nouvelle version
        assert humans == 0, f"{tax_file.name} a changé alors que {humans} labels humains l'utilisent : créer v{tax['version'] + 1}"
    con.execute("INSERT OR REPLACE INTO taxonomies VALUES (?, ?, ?, NULL)", (tax["version"], now, json.dumps(tax)))

    stats = []
    for d, rr in rounds.groupby("demo_dir"):
        m = rr["map"].iat[0]
        dm = Demo(OUT / d, load_zones(m), m)
        first = rr.sort_values("round_num").iloc[0]
        sha = first["demo_sha256"]
        con.execute("INSERT OR REPLACE INTO demos VALUES (?,?,?,?,NULL,NULL,?,?,?,?,?,?)", (
            sha, first["hf_path"], first["hf_revision"], first["hf_path"].split("/")[0], m,
            first["ct_team"], first["t_team"], first["match_id"], "round_keys+demoparser2", now))
        con.execute("DELETE FROM labels WHERE demo_id = ? AND source = 'auto' AND model_version = ? "
                    "AND taxonomy_version = ?", (sha, MODEL, tax["version"]))
        for r in rr.itertuples():
            row, dims = label_round(dm, r, tax, tax["maps"][m])
            con.execute("INSERT OR REPLACE INTO rounds VALUES (?,?,?,?,?,?,NULL,?,?,?,?)", (
                sha, int(r.freeze_end_tick), int(r.round_num), r.t_team, r.ct_team, r.winner,
                row["buy_t"], row["buy_ct"], row["plant_tick"], row["plant_site"]))
            con.executemany(
                "INSERT INTO labels (demo_id, freeze_end_tick, dimension, value_json, taxonomy_version, source, "
                "model_version, auto_confidence, created_at) VALUES (?,?,?,?,?, 'auto', ?,?,?)",
                [(sha, int(r.freeze_end_tick), k, json.dumps(v), tax["version"], MODEL, c, now)
                 for k, (v, c) in dims.items()])
            stats.append({k: json.dumps(v) if k != "engagement" else (v["t"] is not None) for k, (v, _) in dims.items()})
        con.commit()
        print(f"{d} : {len(rr)} rounds")
    con.close()

    s = pd.DataFrame(stats)
    print(f"\n{DB.relative_to(ROOT)} : {len(s)} rounds")
    for k in ["engagement", "finalSite", "tempo", "executeType", "split", "roundAltered", "lurk", "rotate", "buy"]:
        print(f"  {k:<13}", s[k].value_counts(normalize=True).round(2).to_dict())
    print("  fake         ", f"{(s['fake'] != 'null').mean():.0%} des rounds")


if __name__ == "__main__":
    assert best_window([0, 1, 9, 10, 11, 30], 8) == [9, 10, 11]
    main()

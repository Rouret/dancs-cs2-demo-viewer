"""Ingestion des démos HF pour la classification des strats T (outil interne de dev, voir docs/strat-labelling.md).

Pour chaque .dem de demos/hf/<event>/<match_id>-<slug>/ :
  1. rounds lus par le binaire Rust round_keys, avec le même parse que le viewer.
     Clé d'un round = (sha256 de la démo, freeze_end_tick), jamais le numéro seul ;
  2. parse_demos.parse_one -> data/parsed/<dossier>__<démo>/*.parquet (existant) ;
  3. tracks.parquet : positions des T à 4 Hz depuis la fin du freeze time, avec leur zone (data/zones/<map>.json).
Les parts -p1, -p2... d'une même map sont regroupées dans l'ordre et la continuité des rounds est vérifiée
-> data/parsed/rounds.parquet (une ligne par round, colonne valid).

Usage :  python scripts/ingest_strats.py [--src demos/hf] [--map mirage] [--limit 3] [--force]
Prérequis : cd app/src-tauri && cargo build --release --features dev-tools --bin round_keys
"""
import argparse
import json
import re
import subprocess
from functools import cache
from pathlib import Path

import numpy as np
import pandas as pd
from demoparser2 import DemoParser
from matplotlib.path import Path as Polygon
from sklearn.neighbors import KNeighborsClassifier

from parse_demos import OUT, ROOT, parse_one

ROUND_KEYS = ROOT / "app" / "src-tauri" / "target" / "release" / "round_keys.exe"
ZONES = ROOT / "data" / "zones"
TICKRATE = 64
STEP = TICKRATE // 4  # 4 Hz
T_TEAM = 2


def part_of(dem: Path) -> int:
    m = re.search(r"-p(\d+)$", dem.stem)
    return int(m.group(1)) if m else 1


def match_id(dem: Path) -> str:
    m = re.match(r"\d+", dem.parent.name)
    if not m:
        raise ValueError(f"dossier sans id de match : {dem.parent.name}")
    return m.group(0)


def round_keys(dem: Path, out: Path, force: bool) -> dict:
    """Rounds vus par le viewer (binaire Rust), mis en cache dans <out>/round_keys.json."""
    cache = out / "round_keys.json"
    if cache.exists() and not force:
        return json.loads(cache.read_text())
    if not ROUND_KEYS.exists():
        raise SystemExit(f"{ROUND_KEYS} absent : cargo build --release --features dev-tools --bin round_keys")
    res = subprocess.run([str(ROUND_KEYS), str(dem)], capture_output=True, text=True, encoding="utf-8")
    if res.returncode != 0:
        raise RuntimeError(f"round_keys : {res.stderr.strip()}")
    keys = json.loads(res.stdout)
    out.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(keys))
    return keys


def round_numbers(out: Path, rounds: list[dict]) -> list[int]:
    """Numéro réel de chaque round (total_rounds_played au round_end), continu d'une part à l'autre."""
    re_ = pd.read_parquet(out / "round_end.parquet", columns=["tick", "total_rounds_played"])
    by_tick = dict(zip(re_["tick"].astype(int), re_["total_rounds_played"].astype(int)))
    missing = [r["end_tick"] for r in rounds if r["end_tick"] not in by_tick]
    if missing:
        raise ValueError(f"round_end introuvable côté Python aux ticks {missing}")
    return [by_tick[r["end_tick"]] for r in rounds]


def load_zones(map_name: str) -> list[dict] | None:
    f = ZONES / f"{map_name}.json"
    if not f.exists():
        return None
    data = json.loads(f.read_text(encoding="utf-8"))
    assert data.get("coords") == "world", f"{f} : coords {data.get('coords')} inattendues"
    return data["zones"]


@cache
def valve_places(map_name: str) -> KNeighborsClassifier | None:
    """Callouts Valve (navmesh, colonne last_place_name des ticks) appris sur les positions des joueurs de la map.

    Sert de repli au calque dessiné : un point hors de tout polygone prend le callout Valve le plus proche.
    shortcut: 8 démos échantillonnées à 1/16, à élargir si une zone rare est mal reconnue.
    """
    from common import demos_for  # import local : common importe matplotlib, inutile pour le reste du module
    dirs = demos_for(map_name)[:8]
    if not dirs:
        return None
    t = pd.concat([pd.read_parquet(d / "ticks.parquet", columns=["X", "Y", "Z", "last_place_name", "is_alive"]).iloc[::16]
                   for d in dirs])
    t = t[t["is_alive"].fillna(False) & t["last_place_name"].fillna("").ne("")]
    return KNeighborsClassifier(n_neighbors=5).fit(t[["X", "Y", "Z"]].to_numpy("float32"), t["last_place_name"].to_numpy())


def zone_of(zones: list[dict] | None, x, y, z, map_name: str | None = None) -> np.ndarray:
    """Nom de zone de chaque point. Chevauchement : la première zone de la liste gagne (comme le viewer).
    Avec map_name, un point hors de tout polygone prend le callout Valve (mode hybride)."""
    xy = np.column_stack([x, y])
    names = np.full(len(xy), None, dtype=object)
    free = np.ones(len(xy), dtype=bool)
    for zn in zones or []:
        m = free & Polygon(zn["polygon"]).contains_points(xy)
        if zn.get("zMin") is not None:
            m &= z >= zn["zMin"]
        if zn.get("zMax") is not None:
            m &= z <= zn["zMax"]
        names[m] = zn["name"]
        free &= ~m
    places = valve_places(map_name) if map_name and free.any() else None
    if places is not None:
        names[free] = places.predict(np.column_stack([x, y, z])[free].astype("float32"))
    return names


def tracks(dem: Path, rounds: list[dict], zones: list[dict] | None, map_name: str) -> pd.DataFrame:
    fes = np.array([r["freeze_end_tick"] for r in rounds])
    ticks = [t for r in rounds for t in range(r["freeze_end_tick"], r["end_tick"] + 1, STEP)]
    df = DemoParser(str(dem)).parse_ticks(["X", "Y", "Z", "is_alive", "team_num"], ticks=ticks)
    df = df[df["team_num"] == T_TEAM]
    fe = fes[np.searchsorted(fes, df["tick"].to_numpy(), side="right") - 1]
    out = pd.DataFrame({
        "freeze_end_tick": fe.astype("int32"),
        "t": ((df["tick"].to_numpy() - fe) / TICKRATE).astype("float32"),
        "steamid": df["steamid"].astype(str).to_numpy(),
        "side": "T",
        "x": df["X"].to_numpy("float32"),
        "y": df["Y"].to_numpy("float32"),
        "z": df["Z"].to_numpy("float32"),
        "alive": df["is_alive"].fillna(False).astype(bool).to_numpy(),
    })
    out["zone"] = None
    alive = out["alive"].to_numpy()
    out.loc[alive, "zone"] = zone_of(zones, out["x"][alive].to_numpy(), out["y"][alive].to_numpy(),
                                     out["z"][alive].to_numpy(), map_name)
    return out


def check_map(rows: pd.DataFrame) -> list[str]:
    """Problèmes d'une map regroupée : rounds en double, manquants, ou fin de match absente."""
    nums = rows["round_num"].tolist()
    problems = []
    dup = sorted({n for n in nums if nums.count(n) > 1})
    if dup:
        problems.append(f"rounds en double {dup}")
    missing = sorted(set(range(1, max(nums) + 1)) - set(nums))
    if missing:
        problems.append(f"rounds manquants {missing}")
    if nums != sorted(nums):
        problems.append("rounds dans le désordre")
    wins = rows.apply(lambda r: r["ct_team"] if r["winner"] == "CT" else r["t_team"], axis=1).value_counts()
    w, l = wins.max(), (wins.min() if len(wins) > 1 else 0)
    # 13 en temps réglementaire, puis 16, 19... (prolongations en MR3, victoire à 4 sur 6)
    if not ((len(nums) <= 24 and w == 13) or (len(nums) > 24 and (w - 13) % 3 == 0 and w - l >= 2)):
        problems.append(f"score final {w}-{l} incomplet")
    return problems


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="demos/hf")
    ap.add_argument("--map", help="ex : mirage (filtre sur le nom de fichier)")
    ap.add_argument("--limit", type=int, help="nombre de maps à traiter")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    src = ROOT / a.src
    revision = (src / "REVISION").read_text().strip() if (src / "REVISION").exists() else None

    dems = [d for d in sorted(src.rglob("*.dem")) if not a.map or f"-{a.map}" in d.stem]
    groups: dict[tuple[str, str], list[Path]] = {}
    for d in dems:  # une map = un dossier de match + le nom de la démo sans -pN
        groups.setdefault((d.parent.name, re.sub(r"-p\d+$", "", d.stem)), []).append(d)
    if a.limit:
        groups = dict(list(groups.items())[: a.limit])

    zones_cache: dict[str, list[dict] | None] = {}
    rows = []
    for (folder, name), parts in groups.items():
        parts.sort(key=part_of)
        print(f"== {folder} / {name} ({len(parts)} part(s))")
        map_rows = []
        for dem in parts:
            out = OUT / f"{dem.parent.name}__{dem.stem}"
            keys = round_keys(dem, out, a.force)
            parse_one(dem, a.force)
            nums = round_numbers(out, keys["rounds"])
            m = keys["map"]
            if m not in zones_cache:
                zones_cache[m] = load_zones(m)
                if zones_cache[m] is None:
                    print(f"  pas de data/zones/{m}.json : callouts Valve seuls")
            tf, zf = out / "tracks.parquet", ZONES / f"{m}.json"
            if a.force or not tf.exists() or (zf.exists() and zf.stat().st_mtime > tf.stat().st_mtime):
                tr = tracks(dem, keys["rounds"], zones_cache[m], m)
                tr.to_parquet(out / "tracks.parquet")
                print(f"  tracks : {len(tr)} lignes, {tr['zone'].notna().mean():.0%} avec zone")
            for r, n in zip(keys["rounds"], nums):
                map_rows.append({
                    "match_id": match_id(dem), "map": m, "map_name": name, "part": part_of(dem),
                    "demo_dir": out.name, "demo_sha256": keys["sha256"], "hf_path": dem.relative_to(src).as_posix(),
                    "hf_revision": revision, "freeze_end_tick": r["freeze_end_tick"], "end_tick": r["end_tick"],
                    "round_num": n, "winner": r["winner"], "ct_team": r["ct_team"], "t_team": r["t_team"],
                })
        mr = pd.DataFrame(map_rows)
        problems = check_map(mr)
        if len(mr["map"].unique()) > 1:
            problems.append(f"maps différentes entre les parts : {sorted(mr['map'].unique())}")
        mr["valid"] = not problems
        detail = " + ".join(f"p{p} {n}" for p, n in mr.groupby("part").size().items())
        print(f"  {len(mr)} rounds ({detail}) : {'OK' if not problems else 'REJETÉE – ' + ', '.join(problems)}")
        rows.append(mr)

    if not rows:
        print("Aucune démo ne correspond.")
        return
    new = pd.concat(rows, ignore_index=True)
    index = OUT / "rounds.parquet"
    if index.exists():  # on ne remplace que les maps traitées cette fois
        old = pd.read_parquet(index)
        new = pd.concat([old[~old["demo_dir"].isin(new["demo_dir"])], new], ignore_index=True)
    new.to_parquet(index)
    print(f"{index.relative_to(ROOT)} : {len(new)} rounds, {new.groupby(['match_id', 'map_name']).ngroups} maps")


if __name__ == "__main__":
    main()

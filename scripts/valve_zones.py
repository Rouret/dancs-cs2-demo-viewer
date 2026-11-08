"""Zones d'une map tirées des callouts Valve (last_place_name du navmesh), au format de data/zones/<map>.json.

Chaque case de la grille prend le callout le plus vu par les joueurs qui y passent, puis le contour
de chaque callout devient un polygone. Le fichier existant est d'abord copié en <map>.hand.json.
Usage :  python scripts/valve_zones.py [--map mirage]
"""
import argparse
import json
import shutil

import contourpy
import numpy as np
import pandas as pd

from common import demos_for
from ingest_strats import ZONES as ZONES_DIR, zone_of

CELL = 48  # unités monde par case
MIN_HITS = 3  # une case vue moins souvent reste vide (bruit)
GROW = 2  # cases ajoutées autour de chaque zone, vers le vide
EPS = 20  # tolérance de simplification des contours, en unités monde
LOWER = {"Underpass"}  # callouts sous un autre : zone avec zMax, placée en tête (la première zone gagne)


def rdp(pts: np.ndarray, eps: float) -> np.ndarray:
    """Simplification de Douglas-Peucker."""
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    ab = b - a
    n = np.hypot(*ab) or 1.0
    d = np.abs(ab[0] * (pts[:, 1] - a[1]) - ab[1] * (pts[:, 0] - a[0])) / n
    i = int(d.argmax())
    if d[i] <= eps:
        return np.array([a, b])
    return np.vstack([rdp(pts[: i + 1], eps)[:-1], rdp(pts[i:], eps)])


def closed_rdp(loop: np.ndarray, eps: float) -> np.ndarray:
    """Douglas-Peucker sur une boucle fermée : coupée au point le plus loin du départ (sinon début = fin)."""
    i = int(np.hypot(*(loop - loop[0]).T).argmax())
    return np.vstack([rdp(loop[: i + 1], eps)[:-1], rdp(loop[i:], eps)[:-1]])


def area(p: np.ndarray) -> float:
    return abs(np.dot(p[:, 0], np.roll(p[:, 1], 1)) - np.dot(p[:, 1], np.roll(p[:, 0], 1))) / 2


def polygons(x: np.ndarray, y: np.ndarray, lab: np.ndarray, x0: float, y0: float) -> dict[str, list[np.ndarray]]:
    """Contours de chaque callout sur la grille de vote majoritaire."""
    w, h = int((x.max() - x0) // CELL) + 3, int((y.max() - y0) // CELL) + 3
    names = sorted(set(lab))
    votes = np.zeros((len(names), h, w), dtype=np.int32)
    ix = ((x - x0) // CELL).astype(int) + 1
    iy = ((y - y0) // CELL).astype(int) + 1
    np.add.at(votes, (np.searchsorted(names, lab), iy, ix), 1)
    best = votes.argmax(0)
    seen = votes.sum(0) >= MIN_HITS
    # Le contour passe au milieu des cases du bord : on étend chaque zone de GROW cases dans le vide,
    # sinon les joueurs collés aux murs tombent hors de toute zone.
    for _ in range(GROW):
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            nb_seen, nb_best = np.roll(seen, (dy, dx), (0, 1)), np.roll(best, (dy, dx), (0, 1))
            take = ~seen & nb_seen
            best[take], seen = nb_best[take], seen | take
    out = {}
    for k, name in enumerate(names):
        mask = (seen & (best == k)).astype(float)
        lines = contourpy.contour_generator(z=mask).lines(0.5)
        polys = [closed_rdp(np.asarray(l), EPS / CELL) for l in lines if len(l) >= 4]
        polys = [p for p in polys if len(p) >= 3]
        if not polys:
            continue
        big = max(area(p) for p in polys)
        # les petits îlots (bord de mur, coin isolé) sont du bruit : on ne garde que les morceaux notables
        out[name] = [np.column_stack([x0 + (p[:, 0] - 0.5) * CELL, y0 + (p[:, 1] - 0.5) * CELL])
                     for p in polys if area(p) >= 0.2 * big]
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--map", default="mirage")
    a = ap.parse_args()
    m = a.map if a.map.startswith("de_") else f"de_{a.map}"
    dirs = demos_for(m)
    assert len(dirs) >= 11, f"il faut au moins 11 démos parsées de {m}"
    load = lambda ds: pd.concat([pd.read_parquet(d / "ticks.parquet", columns=["X", "Y", "Z", "last_place_name", "is_alive"]).iloc[::16] for d in ds])
    t = load(dirs[:8])
    t = t[t["is_alive"].fillna(False) & t["last_place_name"].fillna("").ne("")]
    x0, y0 = t["X"].min(), t["Y"].min()

    zones = []
    low = t["last_place_name"].isin(LOWER)
    for name, polys in polygons(t.loc[low, "X"].to_numpy(), t.loc[low, "Y"].to_numpy(), t.loc[low, "last_place_name"].to_numpy(), x0, y0).items():
        z_max = float(np.percentile(t.loc[t["last_place_name"] == name, "Z"], 98)) + 30
        zones += [{"name": name, "site": None, "polygon": p.round().astype(int).tolist(), "zMax": round(z_max)} for p in polys]
    for name, polys in polygons(t["X"].to_numpy(), t["Y"].to_numpy(), t["last_place_name"].to_numpy(), x0, y0).items():
        if name in LOWER:
            continue
        site = "A" if name == "BombsiteA" else "B" if name == "BombsiteB" else None
        zones += [{"name": name, "site": site, "polygon": p.round().astype(int).tolist()} for p in polys]

    # Contrôle sur des démos que la grille n'a pas vues.
    v = load(dirs[8:11])
    v = v[v["is_alive"].fillna(False) & v["last_place_name"].fillna("").ne("")]
    pred = zone_of(zones, v["X"].to_numpy(), v["Y"].to_numpy(), v["Z"].to_numpy())
    ok = (pred == v["last_place_name"].to_numpy()).mean()
    print(f"{m} : {len(zones)} zones, {len(set(z['name'] for z in zones))} callouts, {ok:.1%} de positions bien nommées")
    assert ok > 0.85

    path = ZONES_DIR / f"{m}.json"
    backup = ZONES_DIR / f"{m}.hand.json"
    if path.exists() and not backup.exists():
        shutil.copy(path, backup)
    path.write_text(json.dumps({"map": m, "coords": "world", "source": "valve", "zones": zones}, indent=2), encoding="utf-8")
    print(f"écrit {path}" + (f" (ancien fichier dans {backup.name})" if backup.exists() else ""))


if __name__ == "__main__":
    main()

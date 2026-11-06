"""Contrôle d'un calque de zones contre les vraies positions T (tracks.parquet) : trous et chevauchements.

Orpheline = position d'un T vivant qui ne tombe dans aucune zone. Chevauchement = position dans plusieurs zones
(c'est alors l'ordre de la liste qui décide, voir zone_of). Les zones sont recalculées depuis x, y, z : on peut
donc tester un calque pas encore utilisé par l'ingestion.

Usage :  python scripts/check_zones.py --map mirage [--zones chemin/vers/calque.json]
Sortie : résumé dans le terminal + output/zones_check_<map>.png (orphelines en rouge, chevauchements en orange).
"""
import argparse
import json
from collections import Counter
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.path import Path as Polygon

from common import OUTPUT, RADARS_DIR, demos_for, to_pixel
from ingest_strats import ZONES


def membership(zones: list[dict], x, y, z) -> np.ndarray:
    """Matrice booléenne (points × zones) : le point est-il dans la zone, hauteur comprise."""
    xy = np.column_stack([x, y])
    cols = []
    for zn in zones:
        m = Polygon(zn["polygon"]).contains_points(xy)
        if zn.get("zMin") is not None:
            m &= z >= zn["zMin"]
        if zn.get("zMax") is not None:
            m &= z <= zn["zMax"]
        cols.append(m)
    return np.column_stack(cols) if cols else np.zeros((len(xy), 0), dtype=bool)


def _selftest():
    # deux carrés qui se chevauchent sur [8, 10], et un trou au-delà de 20
    sq = lambda x0, x1: {"name": f"{x0}", "polygon": [[x0, 0], [x1, 0], [x1, 10], [x0, 10]]}
    m = membership([sq(0, 10), sq(8, 20)], np.array([5, 9, 25.0]), np.array([5, 5, 5.0]), np.zeros(3))
    assert m.sum(axis=1).tolist() == [1, 2, 0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--map", required=True)
    ap.add_argument("--zones", type=Path, help="calque à tester (défaut : data/zones/<map>.json)")
    a = ap.parse_args()
    _selftest()

    m = a.map if a.map.startswith("de_") else f"de_{a.map}"
    path = a.zones or ZONES / f"{m}.json"
    zones = json.loads(path.read_text(encoding="utf-8"))["zones"]
    dirs = [d for d in demos_for(m) if (d / "tracks.parquet").exists()]
    if not dirs:
        raise SystemExit(f"aucun tracks.parquet pour {m} : lancer ingest_strats.py")
    tr = pd.concat([pd.read_parquet(d / "tracks.parquet", columns=["x", "y", "z", "alive"]) for d in dirs])
    tr = tr[tr["alive"]]

    inside = membership(zones, tr["x"].to_numpy(), tr["y"].to_numpy(), tr["z"].to_numpy())
    n_in = inside.sum(axis=1)
    orphan, overlap = n_in == 0, n_in > 1
    names = [z["name"] for z in zones]
    pairs = Counter(" / ".join(names[j] for j in np.flatnonzero(row)) for row in inside[overlap])

    n = len(tr)
    print(f"{path.name} : {len(zones)} zones, {n} positions T vivantes ({len(dirs)} démos)")
    print(f"  orphelines      : {orphan.sum():>7} ({orphan.mean():.2%})")
    print(f"  chevauchements  : {overlap.sum():>7} ({overlap.mean():.2%})")
    for k, v in pairs.most_common(10):
        print(f"    {k} : {v}")
    for zn, c in zip(names, inside.sum(axis=0)):
        print(f"  {zn:<14} {c:>7}")

    fig, ax = plt.subplots(figsize=(10, 10))
    radar = RADARS_DIR / f"{m}.png"
    if radar.exists():
        ax.imshow(plt.imread(radar), extent=(0, 1024, 1024, 0))
    for zn in zones:
        px, py = to_pixel(m, *np.array(zn["polygon"], dtype=float).T)
        ax.fill(px, py, alpha=0.15, edgecolor="white", linewidth=0.8)
    for mask, color in ((orphan, "red"), (overlap, "orange")):
        px, py = to_pixel(m, tr["x"].to_numpy()[mask], tr["y"].to_numpy()[mask])
        ax.scatter(px, py, s=1, c=color, alpha=0.4)
    ax.set_xlim(0, 1024), ax.set_ylim(1024, 0), ax.axis("off")
    OUTPUT.mkdir(exist_ok=True)
    out = OUTPUT / f"zones_check_{m}.png"
    fig.savefig(out, dpi=100, bbox_inches="tight")
    print(f"-> {out}")


if __name__ == "__main__":
    main()

"""Heatmap des kills et des morts de l'équipe sur une map.

Usage :  python scripts/heatmap.py dust2            (les deux côtés)
         python scripts/heatmap.py dust2 --side CT
Sortie : output/heatmap_<map>[_<side>].png
"""
import argparse

import matplotlib.pyplot as plt
import pandas as pd

from common import OUTPUT, RADARS_DIR, TEAM, demos_for, is_team, load, map_name, rounds, to_pixel, with_round


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("map")
    ap.add_argument("--side", choices=["T", "CT"])
    a = ap.parse_args()

    dirs = demos_for(a.map)
    if not dirs:
        print("Aucune démo parsée pour cette map.")
        return
    m = map_name(dirs[0])

    kills = []
    for d in dirs:
        rs = rounds(d)
        k = with_round(load(d, "kills"), rs).merge(rs[["round", "side"]], on="round", how="left")
        kills.append(k)
    k = pd.concat(kills, ignore_index=True)
    k = k[k["attacker_team_clan_name"] != k["user_team_clan_name"]]  # pas de teamkills / suicides
    if a.side:
        k = k[k["side"] == a.side]

    ours = k[is_team(k["attacker_team_clan_name"])]  # nos kills : position du tueur
    deaths = k[is_team(k["user_team_clan_name"])]    # nos morts : position du joueur tué

    fig, axes = plt.subplots(1, 2, figsize=(16, 8))
    radar = RADARS_DIR / f"{m}.png"
    for ax, df, prefix, title, color in [
        (axes[0], ours, "attacker", f"Kills {TEAM}", "#4dff6a"),
        (axes[1], deaths, "user", f"Morts {TEAM}", "#ff4d4d"),
    ]:
        if radar.exists():
            ax.imshow(plt.imread(radar), extent=(0, 1024, 1024, 0))
        px, py = to_pixel(m, df[f"{prefix}_X"], df[f"{prefix}_Y"])
        ax.scatter(px, py, s=14, alpha=0.6, c=color, edgecolors="black", linewidths=0.3)
        ax.set_xlim(0, 1024)
        ax.set_ylim(1024, 0)
        ax.set_aspect("equal")
        ax.axis("off")
        ax.set_title(f"{title} ({len(df)})")

    side = f"_{a.side}" if a.side else ""
    fig.suptitle(f"{m} – {len(dirs)} maps{' – côté ' + a.side if a.side else ''}")
    OUTPUT.mkdir(exist_ok=True)
    out = OUTPUT / f"heatmap_{m}{side}.png"
    fig.savefig(out, dpi=110, bbox_inches="tight")
    print(f"-> {out}")


if __name__ == "__main__":
    main()

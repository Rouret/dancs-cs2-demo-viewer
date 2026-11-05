"""Chemins des joueurs par phase du round : plus un trait est marqué, plus le chemin est emprunté.

Usage :  python scripts/paths.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
         python scripts/paths.py --map dust2 --phases 0 20 40 115
Sorties (output/<label>/) : paths_<map>_<side>.png
"""
import argparse

import pandas as pd

from common import (TEAM, add_selection_args, draw_radar, in_round, is_team, load, opponent, rounds,
                    save, select_demos, share_figure, to_pixel)

PHASES = [0, 15, 35, 115]  # secondes après la fin du freeze time
COLORS = ["#4dc3ff", "#ffd84d", "#ff7a4d", "#b44dff", "#4dff9a", "#ff4dc4", "#ffffff"]


def tracks_of(d) -> pd.DataFrame:
    rs = rounds(d)
    t = in_round(load(d, "ticks"), rs)
    t = t[is_team(t["team_clan_name"]) & t["is_alive"]]
    return t.merge(rs[["round", "side"]], on="round")[["round", "side", "name", "time", "X", "Y"]].assign(demo=d.name)


def draw(m, t, side, phases, colors, n_maps, opp, out) -> None:
    s = t[t["side"] == side]
    n_rounds = s.groupby(["demo", "round"]).ngroups
    fig, axes = share_figure(len(phases) - 1, f"{TEAM} côté {side} – chemins sur {m.removeprefix('de_').capitalize()}",
                             f"vs {opp} · {n_rounds} rounds · un trait = un joueur sur un round",
                             f"{n_maps} map(s) · positions 4 fois par seconde, jusqu'à la mort du joueur")
    for ax, t0, t1 in zip(axes, phases[:-1], phases[1:]):
        draw_radar(ax, m, f"{t0}–{t1} s" if t1 < 115 else f"{t0} s et +")
        w = s[(s["time"] >= t0) & (s["time"] < t1)]
        for (_, _, name), g in w.groupby(["demo", "round", "name"]):
            x, y = to_pixel(m, g["X"].values, g["Y"].values)
            ax.plot(x, y, color=colors[name], lw=1.6, alpha=0.35, solid_capstyle="round")
            ax.scatter(x[-1:], y[-1:], s=6, color=colors[name], alpha=0.6)
    for name, c in colors.items():
        axes[0].plot([], [], color=c, lw=3, label=name)
    axes[0].legend(loc="lower left", facecolor="#1b1e24", edgecolor="none", labelcolor="#e8e8e8", fontsize=9)
    save(fig, out / f"paths_{m}_{side}.png")


def main() -> None:
    ap = argparse.ArgumentParser()
    add_selection_args(ap)
    ap.add_argument("--phases", nargs="+", type=int, default=PHASES, help="bornes en secondes, ex : 0 15 35 115")
    a = ap.parse_args()
    by_map, label, out = select_demos(a)
    if not by_map:
        print("Aucune démo ne correspond.")
        return
    for m, dirs in by_map.items():
        t = pd.concat([tracks_of(d) for d in dirs], ignore_index=True)
        # une couleur fixe par joueur (les plus présents d'abord)
        names = t["name"].value_counts().index
        colors = {n: COLORS[i % len(COLORS)] for i, n in enumerate(sorted(names[:len(COLORS)]))}
        t = t[t["name"].isin(colors)]
        opp = ", ".join(sorted({opponent(d) for d in dirs}))
        for side in ["T", "CT"]:
            draw(m, t, side, a.phases, colors, len(dirs), opp, out)


if __name__ == "__main__":
    main()

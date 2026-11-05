"""Smokes de l'équipe, dessinées comme de vraies smokes : un disque par smoke à l'endroit où elle éclate.
Les smokes répétées se superposent (plus opaque = plus souvent smoké) et chaque spot fréquent porte
la probabilité qu'il soit smoké sur un round de ce côté.
Sur toutes les démos d'une map :  python scripts/smokes.py --map dust2 --label toutes_les_demos

Usage :  python scripts/smokes.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
         python scripts/smokes.py --map dust2
Sorties (output/<label>/) : smokes_<map>.png, smokes.csv
"""
import argparse

import pandas as pd
from matplotlib.patches import Circle
from sklearn.cluster import DBSCAN

from common import (RADARS, add_selection_args, draw_radar, in_round, is_team, load, match_title, opponent,
                    rounds, save, select_demos, share_figure, to_pixel)

SMOKE_RADIUS = 144  # rayon d'une smoke CS2, en unités du jeu
SPOT = 150          # deux smokes à moins de 150 u = même spot
COLORS = {"T": "#f5c66b", "CT": "#7cc4ff"}
MIN_PCT = 0.10      # on n'affiche le % que des spots smokés sur au moins 10 % des rounds


def smokes_of(d) -> pd.DataFrame:
    rs = rounds(d)
    s = in_round(load(d, "smokes"), rs)
    s = s[is_team(s["user_team_clan_name"])].merge(rs[["round", "side"]], on="round")
    return s.assign(demo=d.name, opponent=opponent(d))[["demo", "opponent", "round", "side", "time", "user_name",
                                                         "user_last_place_name", "x", "y"]]


def draw(m, s, n_rounds, dirs, out) -> None:
    """Chaque spot porte la probabilité qu'il soit smoké sur un round de ce côté (rounds avec ≥ 1 smoke dedans)."""
    fig, axes = share_figure(2, match_title(m, dirs))
    r = SMOKE_RADIUS / RADARS[m][2]
    for ax, side in zip(axes, ["T", "CT"]):
        x = s[s["side"] == side]
        n = n_rounds[side]
        draw_radar(ax, m, f"Côté {side} · {n} rounds · % = chance que l'endroit soit smoké sur un round")
        ax.title.set_fontsize(11)
        if x.empty or not n:
            continue
        # plus il y a de rounds, plus chaque disque est transparent : l'opacité reste lisible sur 1 ou 100 maps
        alpha = min(0.22, max(0.02, 4 / n))
        px, py = to_pixel(m, x["x"].values, x["y"].values)
        for cx, cy in zip(px, py):
            ax.add_patch(Circle((cx, cy), r, facecolor=COLORS[side], edgecolor="none", alpha=alpha, zorder=2))
        min_rounds = max(2, round(MIN_PCT * n))
        spots = DBSCAN(eps=SPOT, min_samples=min_rounds).fit_predict(x[["x", "y"]].values)
        for k in set(spots) - {-1}:
            sel = spots == k
            p = x[sel].groupby(["demo", "round"]).ngroups / n
            if p < MIN_PCT:
                continue
            ax.add_patch(Circle((px[sel].mean(), py[sel].mean()), r, facecolor="none", edgecolor=COLORS[side],
                                lw=1.2, alpha=0.9, zorder=3))
            ax.text(px[sel].mean(), py[sel].mean(), f"{p:.0%}", color="white", fontsize=10.5, fontweight="bold",
                    ha="center", va="center", zorder=4,
                    bbox=dict(boxstyle="round,pad=0.22", facecolor="#0f1115", edgecolor=COLORS[side], alpha=0.85))
    save(fig, out / f"smokes_{m}.png")


def main() -> None:
    ap = argparse.ArgumentParser()
    add_selection_args(ap)
    a = ap.parse_args()
    by_map, label, out = select_demos(a)
    if not by_map:
        print("Aucune démo ne correspond.")
        return
    allx = []
    for m, dirs in by_map.items():
        s = pd.concat([smokes_of(d) for d in dirs], ignore_index=True)
        rs = pd.concat([rounds(d) for d in dirs])
        allx.append(s.assign(map=m))
        draw(m, s, rs["side"].value_counts().to_dict(), dirs, out)
    pd.concat(allx, ignore_index=True).to_csv(out / "smokes.csv", index=False)


if __name__ == "__main__":
    main()

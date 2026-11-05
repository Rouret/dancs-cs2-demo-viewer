"""Les 2 images du tweet d'awards, par map, en DA « la ruche » :
  1_ruche.png          : le tweet (6 awards autour du score)
  2_ruche_complete.png : la réponse au tweet (les 12 awards, avec les 2es)

Usage :  python scripts/tweet_ruche.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
Sorties : output/<label>/tweet_<map>/1_ruche.png et 2_ruche_complete.png
"""
import argparse

from awards import compute
from awards_styles import STYLES, build
from common import add_selection_args, select_demos


def main() -> None:
    from render import render
    ap = argparse.ArgumentParser()
    add_selection_args(ap)
    a = ap.parse_args()
    by_map, label, out = select_demos(a)
    if not by_map:
        print("Aucune démo ne correspond.")
        return
    for m, dirs in by_map.items():
        for d in dirs:
            aw, team = compute(d)
            folder = out / f"tweet_{m}"
            folder.mkdir(parents=True, exist_ok=True)
            render("awards_ruche.html", build(m, d, aw, team, STYLES["ruche"]), folder / "1_ruche.png")
            render("awards_ruche_complete.html", build(m, d, aw, team, STYLES["ruche_complete"], keep_order=True),
                   folder / "2_ruche_complete.png")


if __name__ == "__main__":
    main()

"""Les 2 images du tweet d'awards, par match (stats cumulées sur tout le BO), en DA « la ruche », en anglais :
  1_ruche.png          : le tweet (6 des awards autour du score en maps)
  2_ruche_complete.png : la réponse au tweet (les 12 mêmes awards, avec les 2es)
  tweet.txt            : le texte sobre du tweet et de la réponse

Usage :  python scripts/tweet_ruche.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
Sorties : output/<label>/tweet_<match>/
"""
import argparse

import pandas as pd

from awards import compute_bo, num, pick
from awards_styles import STYLES, build
from common import add_selection_args, is_team, map_name, select_demos

# comptes X des équipes (vérifier avant d'en ajouter un : une équipe absente est écrite sans @)
HANDLES = {"vitality": "@TeamVitality", "mouz": "@mousesports", "falcons": "@FalconsEsport"}

# accroche par award : {p} joueur, {n} valeur, {b} meilleur clutch ; rare = événement rare dès ce seuil
HOOKS = {
    "thrusmoke": ("WTF {p} 🤯 {n} kills through smoke", 2),
    "wallbang": ("{p} doesn't need doors: {n} wallbangs 🧱", 3),
    "noscope": ("{p} said scopes are optional: {n} no-scope kills 😳", 1),
    "inair": ("{p} is flying: {n} kills mid-air 🪽", 1),
    "blind": ("Flashed? {p} doesn't care: {n} kills while blind 😵", 2),
    "clutch": ("{p} clutching like it's nothing: {n} rounds won as last man standing 🧊", 3),
    "hit_run": ("{p} hit & run x{n}: peek, kill, gone 💨", 3),
    "util_dmg": ("{p} cooking {n} utility damage 🔥", None),
    "jumps": ("{p} jumped {n} times. Kangaroo mode 🦘", None),
    "distance": ("{p} ran {n} m in one map 🏃", None),
    "reloads": ("{p} reloaded {n} times. Trust issues with the mag 🔄", None),
    "fastest": ("{p} found a kill {n}s into the round ⚡", None),
    "taken": ("{p} tanked {n} HP of damage 🛡️", None),
    "shots": ("{p} sent {n} bullets downrange 🔫", None),
    "slow": ("{p} average speed: {n} m/s. Certified camper ⛺", None),
    "knife": ("{p} spent {n}s knife out 🔪", None),
    "scoped": ("{p} spent {n}s scoped in 🔭", None),
    "ducking": ("{p} spent {n}s crouching 🦆", None),
    "smoke_hit": ("{p} hit an enemy with a smoke {n} times 🎯", 1),
    "flash_assist": ("{p} set up {n} kills with flashes ☀️", None),
    "spent": ("{p} spent ${n} 💸", None),
}
LOW_WINS = {"fastest", "slow"}


def handle(name: str) -> str:
    n = name.lower()
    return next((h for k, h in HANDLES.items() if k in n), name)


def craziest(a, team, ours) -> tuple:
    """L'award le plus fou : événement rare au-dessus du seuil, sinon le plus gros écart avec le 2e.
    Un joueur de l'équipe suivie passe devant à score égal."""
    best = None
    for key, title, phrase, fmt, one, many, s in pick(a):
        if key not in HOOKS:
            continue
        win, v = s.index[0], s.iat[0]
        v2 = s.iat[1] if len(s) > 1 else None
        if key in LOW_WINS:
            gap = (v2 / v) if v2 and v else 1
        else:
            gap = (v / v2) if v2 else 2
        rare = HOOKS[key][1]
        score = gap + (3 if rare is not None and v >= rare else 0) + (1 if team.get(win) == ours else 0)
        if best is None or score > best[0]:
            best = (score, key, win, num(fmt, v))
    return best


def tweet_text(data) -> str:
    """Texte sobre : les stats en image, le détail dans la réponse."""
    us, them = data["us"], data["them"]
    maps = ", ".join(f"{m} {u}-{t}" for m, u, t in data["maps"])
    result = f"{us['score']}-{them['score']} ({maps})" if len(data["maps"]) > 1 else maps
    main = (f"Fun stats from {handle(us['name'])} vs {handle(them['name'])} 🐝\n"
            f"{data['event']}, {result}\n\nMore details in the replies 👇")
    reply = "All 12 awards, with the runners-up"
    return (f"TWEET (image 1_ruche.png)\n{main}\n\n({len(main)} caractères)\n\n"
            f"RÉPONSE (image 2_ruche_complete.png)\n{reply}\n")


def main() -> None:
    from render import render
    ap = argparse.ArgumentParser()
    add_selection_args(ap)
    a = ap.parse_args()
    by_map, label, out = select_demos(a)
    if not by_map:
        print("Aucune démo ne correspond.")
        return
    # un kit par match (BO), stats cumulées sur toutes ses maps
    matches = {}
    for d in sorted(d for dirs in by_map.values() for d in dirs):
        matches.setdefault(d.name.split("__")[0], []).append(d)
    for match, dirs in matches.items():
        aw, team = compute_bo(dirs)
        folder = out / f"tweet_{match.rsplit('-', 1)[0]}"
        folder.mkdir(parents=True, exist_ok=True)
        ours = next(t for t in set(team.values()) if is_team(pd.Series([t]))[0])
        hook = craziest(aw, team, ours)
        m = map_name(dirs[0])
        data = build(m, dirs, aw, team, STYLES["ruche"], first=hook[1], en=True)
        render("awards_ruche.html", data, folder / "1_ruche.png")
        render("awards_ruche_complete.html", build(m, dirs, aw, team, STYLES["ruche_complete"], keep_order=True, en=True),
               folder / "2_ruche_complete.png")
        txt = tweet_text(data)
        (folder / "tweet.txt").write_text(txt, encoding="utf-8")
        print(f"\n--- {match} ---\n{txt}")
        for t in (data["us"]["name"], data["them"]["name"]):
            if handle(t) == t:
                print(f"(pas de compte X connu pour {t} : ajoute-le dans HANDLES)")


if __name__ == "__main__":
    main()

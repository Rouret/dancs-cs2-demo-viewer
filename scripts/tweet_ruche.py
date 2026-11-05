"""Les 2 images du tweet d'awards, par map, en DA « la ruche », + le texte du tweet en anglais :
  1_ruche.png          : le tweet (6 awards autour du score)
  2_ruche_complete.png : la réponse au tweet (les 12 awards, avec les 2es)
  tweet.txt            : le texte du tweet et de la réponse, accroche sur la stat la plus folle

Usage :  python scripts/tweet_ruche.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
Sorties : output/<label>/tweet_<map>/
"""
import argparse
import zlib

import pandas as pd

from awards import compute, num, pick
from awards_styles import STYLES, build
from common import add_selection_args, is_team, select_demos

# comptes X des équipes (vérifier avant d'en ajouter un : une équipe absente est écrite sans @)
HANDLES = {"vitality": "@TeamVitality", "mouz": "@mousesports"}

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
INTROS = ["Fun stats from {a} vs {b} 🐝", "The weird stats of {a} vs {b} 🐝", "{a} vs {b}: the fun stats 🐝",
          "Fun awards from {a} vs {b} 🐝"]
REPLIES = ["All 12 awards 👇 Which one surprised you the most?", "Full awards 👇 Who deserved better?",
           "The full hive 👇 12 awards, with the runners-up", "All the awards 👇 Which one is the most cursed?"]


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


def tweet_text(d, hook_award, data) -> str:
    _, key, p, n = hook_award
    seed = zlib.crc32(f"{d.name}".encode())
    us, them = data["us"], data["them"]
    hook = HOOKS[key][0].format(p=p, n=n)
    intro = INTROS[seed % len(INTROS)].format(a=handle(us["name"]), b=handle(them["name"]))
    result = f"{data['map']} {us['score']}-{them['score']}"
    main = f"{hook}\n\n{intro}\n{data['event']} – {result}"
    reply = REPLIES[seed // 7 % len(REPLIES)]
    return f"TWEET (image 1_ruche.png)\n{main}\n\n({len(main)} caractères)\n\n" \
           f"RÉPONSE (image 2_ruche_complete.png)\n{reply}\n"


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
            ours = next(t for t in set(team.values()) if is_team(pd.Series([t]))[0])
            hook = craziest(aw, team, ours)
            data = build(m, d, aw, team, STYLES["ruche"], first=hook[1])
            render("awards_ruche.html", data, folder / "1_ruche.png")
            render("awards_ruche_complete.html", build(m, d, aw, team, STYLES["ruche_complete"], keep_order=True),
                   folder / "2_ruche_complete.png")
            txt = tweet_text(d, hook, data)
            (folder / "tweet.txt").write_text(txt, encoding="utf-8")
            print(f"\n--- {m} ---\n{txt}")
            for t in (data["us"]["name"], data["them"]["name"]):
                if handle(t) == t:
                    print(f"(pas de compte X connu pour {t} : ajoute-le dans HANDLES)")


if __name__ == "__main__":
    main()

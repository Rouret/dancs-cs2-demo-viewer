"""Variantes de style des awards (moins de données, plus « affiche ») — ne touche pas à awards.py.

Mêmes calculs que awards.py, rendus avec d'autres templates :
  - poster  : un award en héros + 4 en liste, éditorial noir
  - affiche : fond jaune Vitality, liste numérotée façon affiche brutaliste
  - trio    : 3 awards en colonnes, gros chiffres en contour

Usage :  python scripts/awards_styles.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
         (--styles poster trio pour n'en rendre que certains)
Sorties : output/<label>/awards_<style>_<map>.png
"""
import argparse

import pandas as pd

from awards import compute, event_name, num, pick, unit
from common import add_selection_args, is_team, map_name, match_date, rounds, select_demos

STYLES = {"poster": 5, "affiche": 6, "trio": 3,  # style -> nombre d'awards affichés
          "une": 5, "etiquette": 7, "riso": 4, "ruche": 6, "ruche_complete": 12}
KEEP_ORDER = {"ruche_complete"}  # mêmes awards, même ordre que la version d'origine

# titres plus clairs que ceux d'awards.py (sans toucher à l'original)
TITLES = {"fastest": ("Kill le plus rapide", "Le kill le plus tôt après le début d'un round")}

# titres de « une » de journal, {p} = le joueur
HEADLINES = {
    "distance": "{p} avale les kilomètres", "jumps": "{p}, le kangourou", "hit_run": "{p} frappe et disparaît",
    "util_dmg": "{p} met le feu", "reloads": "{p} ne lâche plus son chargeur",
    "thrusmoke": "{p} voit à travers la fumée", "wallbang": "{p} traverse les murs", "clutch": "{p}, seul contre tous",
    "fastest": "{p} dégaine le premier", "taken": "{p} encaisse tout", "shots": "{p} vide ses chargeurs",
    "slow": "{p} ne bouge plus", "knife": "{p} sort le couteau", "scoped": "{p} ne quitte plus sa lunette",
    "ducking": "{p} reste à couvert", "blind": "{p} tue à l'aveugle", "inair": "{p} tire en plein vol",
    "noscope": "{p} n'a pas besoin de lunette", "smoke_hit": "{p} vise la tête... avec une smoke",
    "flash_assist": "{p} éblouit tout le monde", "spent": "{p} fait chauffer la carte",
}


# version anglaise (DA ruche, pour X) : clé -> (titre, unité au singulier, unité au pluriel)
EN = {
    "distance": ("The marathoner", "m", "m"), "jumps": ("The kangaroo", "jump", "jumps"),
    "hit_run": ("Hit & run", "kill", "kills"), "util_dmg": ("The pyromaniac", "damage", "damage"),
    "reloads": ("Compulsive reloader", "reload", "reloads"), "thrusmoke": ("Through the fog", "kill", "kills"),
    "wallbang": ("Wall breaker", "wallbang", "wallbangs"), "clutch": ("The clutcher", "clutch", "clutches"),
    "fastest": ("Fastest kill", "s", "s"), "taken": ("The punching bag", "HP", "HP"),
    "shots": ("Trigger happy", "bullet", "bullets"), "slow": ("The camper", "m/s", "m/s"),
    "knife": ("Knife between the teeth", "s", "s"), "scoped": ("Eagle eye", "s", "s"),
    "ducking": ("Always crouching", "s", "s"), "blind": ("Blind but deadly", "kill", "kills"),
    "inair": ("Mid-air kill", "kill", "kills"), "noscope": ("No-scope", "kill", "kills"),
    "smoke_hit": ("Smoke to the face", "hit", "hits"), "flash_assist": ("The flasher", "kill", "kills"),
    "spent": ("Big spender", "$", "$"),
}


def en_date(fr: str) -> str:
    """'11/11/2026' -> 'Nov 11, 2026'."""
    import datetime
    return datetime.datetime.strptime(fr, "%d/%m/%Y").strftime("%b %d, %Y") if fr else fr


def build(m, d, a, team, n, keep_order=False, first=None, en=False) -> dict:
    """d : une démo, ou la liste des démos d'un BO (score en maps gagnées, détail par map dans « maps »)."""
    from render import team_color
    ds = d if isinstance(d, list) else [d]
    d = ds[0]
    per_map = []
    for x in ds:
        rs = rounds(x)
        rs = rs[rs["winner"].notna()]
        per_map.append((map_name(x).removeprefix("de_").capitalize(), int(rs["won"].sum()), int((~rs["won"]).sum())))
    ours = next(t for t in set(team.values()) if is_team(pd.Series([t]))[0])
    opp = next(t for t in set(team.values()) if t != ours)
    if len(ds) == 1:
        s_us, s_them = per_map[0][1], per_map[0][2]
    else:
        s_us, s_them = sum(u > t for _, u, t in per_map), sum(t > u for _, u, t in per_map)
    c_us = team_color(ours)
    c_them = team_color(opp, taken={c_us})
    short = lambda t: t.replace("Team ", "").replace(" Gaming", "").replace(" Esports", "")
    cards = []
    for key, title, phrase, fmt, one, many, s in pick(a):
        win, v = s.index[0], s.iat[0]
        title, phrase = TITLES.get(key, (title, phrase))
        if en:
            title, one, many = EN[key]
        fnum = (lambda f, x: f.format(x)) if en else num  # milliers : virgule en anglais, espace en français
        second = None
        if len(s) > 1:
            v2 = s.iat[1]
            second = {"name": s.index[1], "tie": bool(v2 == v), "value": f"{fnum(fmt, v2)} {unit(one, many, v2)}"}
        best = a["clutch_best"].get(win, 0) if key == "clutch" else 0
        cards.append({"key": key, "headline": HEADLINES.get(key, "{p} : " + title).format(p=win), "title": title, "phrase": phrase, "player": win, "num": fnum(fmt, v),
                      "unit": unit(one, many, v), "ours": team.get(win) == ours,
                      "color": c_us if team.get(win) == ours else c_them,
                      "second": second, "note": (f"incl. a 1v{best}" if en else f"dont un 1v{best}") if best > 1 else ""})
    # un joueur de Vitality en tête si possible, puis on varie les joueurs
    chosen, seen = [], set()
    if not keep_order:
        cards.sort(key=lambda c: not c["ours"])
    for c in cards:
        if c["player"] not in seen or keep_order:
            chosen.append(c)
            seen.add(c["player"])
    chosen += [c for c in cards if c not in chosen]
    if first:  # cet award en premier (ex. celui de l'accroche du tweet)
        chosen.sort(key=lambda c: c["key"] != first)
    return {"us": {"name": short(ours), "score": s_us, "color": c_us},
            "them": {"name": short(opp), "score": s_them, "color": c_them},
            "won": s_us > s_them, "rounds": s_us + s_them, "cards": chosen[:n],
            "map": " & ".join(x for x, _, _ in per_map) if len(ds) > 1 else m.removeprefix("de_").capitalize(), "maps": per_map,
            "event": event_name(d, opp), "date": en_date(match_date(d)) if en else match_date(d)}


def main() -> None:
    from render import render
    ap = argparse.ArgumentParser()
    add_selection_args(ap)
    ap.add_argument("--styles", nargs="+", choices=list(STYLES), default=list(STYLES))
    a = ap.parse_args()
    by_map, label, out = select_demos(a)
    if not by_map:
        print("Aucune démo ne correspond.")
        return
    for m, dirs in by_map.items():
        for d in dirs:
            aw, team = compute(d)
            for st in a.styles:
                render(f"awards_{st}.html", build(m, d, aw, team, STYLES[st], st in KEEP_ORDER), out / f"awards_{st}_{m}.png")


if __name__ == "__main__":
    main()

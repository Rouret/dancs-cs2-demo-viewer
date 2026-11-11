"""Les awards d'une game : des stats fun, une par case, avec le joueur qui la remporte.

Exemples : le marathonien (distance parcourue), le kangourou (sauts), le recharge-compulsif, l'artificier
(dégâts d'utilitaire), le hit & run (avance, tue, recule), wallbangs, kills dans la smoke, clutchs...
Une case n'apparaît que si quelqu'un a vraiment fait la chose dans la game.

Usage :  python scripts/awards.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
Sorties : output/<label>/awards_<map>.png (une image par game), awards.csv
"""
import argparse

import numpy as np
import pandas as pd

from common import ROOT, TEAM, TICKRATE, add_selection_args, in_round, is_team, load, match_date, rounds, select_demos

UNIT_M = 0.0254          # 1 unité du jeu = 1 pouce
HIT_RUN_BEFORE, HIT_RUN_AFTER, HIT_RUN_U = 2.0, 1.25, 60
UTIL = {"hegrenade", "inferno", "molotov", "incgrenade"}


def per_name(s: pd.Series) -> pd.Series:
    return s.groupby(level=0).sum() if s.index.duplicated().any() else s


def compute(d) -> tuple[dict[str, pd.Series], dict[str, str]]:
    rs = rounds(d)
    t = in_round(load(d, "ticks"), rs)
    alive = t[t["is_alive"].astype(bool)].sort_values(["name", "tick"])
    team = t.groupby("name")["team_clan_name"].agg(lambda s: s.mode().iat[0]).to_dict()
    ex = in_round(load(d, "extra"), rs).sort_values(["name", "tick"])
    ex = ex.merge(alive[["tick", "name"]].assign(ok=True), on=["tick", "name"], how="left")  # 1 ligne sur 2 est datée
    ex["ok"] = ex.groupby(["name", "round"])["ok"].transform(lambda s: s.ffill(limit=1)).fillna(False)
    ex = ex[ex["ok"].astype(bool)]
    k = in_round(load(d, "kills"), rs)
    k = k[k["attacker_name"].notna() & (k["attacker_team_num"] != k["user_team_num"])]
    h = in_round(load(d, "hurt"), rs)
    shots = in_round(load(d, "shots"), rs)

    a = {}
    # déplacements
    step = alive.groupby(["name", "round"])[["X", "Y", "Z"]].diff()
    dist = np.sqrt((step ** 2).sum(axis=1))
    dist = dist.where(dist < 300)  # téléportations / respawns
    a["distance"] = dist.groupby(alive["name"]).sum() * UNIT_M
    alive_s = alive.groupby("name").size() * 16 / TICKRATE
    a["slow"] = a["distance"] / alive_s  # m/s, le plus petit gagne

    # états fins : sauts, rechargements, scope, accroupi, couteau
    def rises(col):
        x = ex[col].astype(bool)
        prev = x.groupby([ex["name"], ex["round"]]).shift(fill_value=False)
        return (x & ~prev).groupby(ex["name"]).sum()
    a["jumps"] = rises("is_airborne")
    a["reloads"] = rises("m_bInReload")
    sec = 8 / TICKRATE
    a["scoped"] = ex["is_scoped"].astype(bool).groupby(ex["name"]).sum() * sec
    a["ducking"] = ex["ducking"].astype(bool).groupby(ex["name"]).sum() * sec
    knife = ex["active_weapon_name"].fillna("").str.contains("Knife|Bayonet|Karambit|Daggers|Kukri", case=False)
    a["knife"] = knife.groupby(ex["name"]).sum() * sec
    a["spent"] = load(d, "extra").groupby("name")["total_cash_spent"].max()

    # combat
    hh = h[h["attacker_team_num"] != h["user_team_num"]].assign(dmg_health=lambda x: x["dmg_health"].clip(upper=100))
    a["util_dmg"] = hh[hh["weapon"].isin(UTIL)].groupby("attacker_name")["dmg_health"].sum()
    a["taken"] = hh.groupby("user_name")["dmg_health"].sum()
    a["smoke_hit"] = h[h["weapon"] == "smokegrenade"].groupby("attacker_name").size()
    a["shots"] = shots[~shots["weapon"].fillna("").str.contains("knife|grenade|flash|molotov|decoy|c4|inc", case=False)] \
        .groupby("user_name").size()
    a["wallbang"] = k[k["penetrated"] > 0].groupby("attacker_name").size()
    a["thrusmoke"] = k[k["thrusmoke"].astype(bool)].groupby("attacker_name").size()
    a["blind"] = k[k["attackerblind"].astype(bool)].groupby("attacker_name").size()
    a["noscope"] = k[k["noscope"].astype(bool)].groupby("attacker_name").size()
    a["inair"] = k[k["attackerinair"].astype(bool)].groupby("attacker_name").size()
    a["hs"] = k[k["headshot"].astype(bool)].groupby("attacker_name").size()
    a["flash_assist"] = k[k["assistedflash"].astype(bool)].groupby("assister_name").size()
    fastest = k.sort_values("time").drop_duplicates("attacker_name").set_index("attacker_name")["time"]
    a["fastest"] = fastest  # le plus petit gagne

    # hit & run : il avance vers sa cible, la tue, puis recule (et survit)
    pos = ex[["tick", "name", "X", "Y"]].sort_values("tick")
    hr = []
    for _, r in k.iterrows():
        p = pos[pos["name"] == r["attacker_name"]]
        db, da = int(HIT_RUN_BEFORE * TICKRATE), int(HIT_RUN_AFTER * TICKRATE)
        before = p[(p["tick"] <= r["tick"] - db)].tail(1)
        after = p[(p["tick"] >= r["tick"] + da)].head(1)
        if before.empty or after.empty or after["tick"].iat[0] > r["tick"] + da + 16:
            continue
        vx, vy, ax_, ay_ = r["user_X"], r["user_Y"], r["attacker_X"], r["attacker_Y"]
        d0 = np.hypot(before["X"].iat[0] - vx, before["Y"].iat[0] - vy)
        d1 = np.hypot(ax_ - vx, ay_ - vy)
        d2 = np.hypot(after["X"].iat[0] - vx, after["Y"].iat[0] - vy)
        if d0 - d1 > HIT_RUN_U and d2 - d1 > HIT_RUN_U:
            hr.append(r["attacker_name"])
    a["hit_run"] = pd.Series(hr, dtype=object).value_counts()

    # clutchs : dernier en vie face à au moins un adversaire, et le round est gagné
    side = alive.assign(side=alive["team_num"].map({2: "T", 3: "CT"}))
    cnt = side.groupby(["round", "tick", "side"]).size().unstack(fill_value=0)
    cl, best = [], {}
    for rnd, c in cnt.groupby(level=0):
        win = rs.loc[rs["round"] == rnd, "winner"]
        for sd, other in (("T", "CT"), ("CT", "T")):
            if sd not in c or other not in c:
                continue
            hit = c[(c[sd] == 1) & (c[other] >= 1)]
            if hit.empty:
                continue
            tick = hit.index[0][1]
            who = side[(side["tick"] == tick) & (side["side"] == sd)]["name"]
            if len(who) and len(win) and win.iat[0] == sd:
                cl.append(who.iat[0])
                best[who.iat[0]] = max(best.get(who.iat[0], 0), int(hit[other].iat[0]))
    a["clutch"] = pd.Series(cl, dtype=object).value_counts()
    a = {key: per_name(s.dropna()) for key, s in a.items()}
    a["clutch_best"] = pd.Series(best)
    return a, team


def compute_bo(dirs) -> tuple[dict[str, pd.Series], dict[str, str]]:
    """Les awards cumulés sur plusieurs maps (un BO) : sommes, sauf le kill le plus rapide (min),
    le meilleur clutch (max) et la vitesse moyenne (distance totale / temps en vie total)."""
    parts = [compute(d) for d in dirs]
    team = {k: v for _, t in parts for k, v in t.items()}
    a = {}
    for key in parts[0][0]:
        ss = [p[key] for p, _ in parts]
        if key == "fastest":
            a[key] = pd.concat(ss).groupby(level=0).min()
        elif key == "clutch_best":
            a[key] = pd.concat(ss).groupby(level=0).max()
        elif key == "slow":
            alive = pd.concat([p["distance"] / p["slow"] for p, _ in parts]).groupby(level=0).sum()
            a[key] = (pd.concat([p["distance"] for p, _ in parts]).groupby(level=0).sum() / alive).dropna()
        else:
            a[key] = pd.concat(ss).groupby(level=0).sum()
    return a, team


# (clé, titre, phrase, format du nombre, unité au singulier, unité au pluriel, le plus petit gagne ?)
AWARDS = [
    ("distance", "Le marathonien", "A parcouru le plus de chemin", "{:,.0f}", "m", "m", False),
    ("jumps", "Le kangourou", "A sauté le plus", "{:.0f}", "saut", "sauts", False),
    ("hit_run", "Hit & run", "Avance, tue, recule", "{:.0f}", "kill", "kills", False),
    ("util_dmg", "L'artificier", "Dégâts de grenades et molotovs", "{:.0f}", "dégât", "dégâts", False),
    ("reloads", "Recharge compulsive", "A rechargé le plus souvent", "{:.0f}", "rechargement", "rechargements", False),
    ("thrusmoke", "Dans le brouillard", "Kills à travers une smoke", "{:.0f}", "kill", "kills", False),
    ("wallbang", "Le perce-muraille", "Kills à travers un mur", "{:.0f}", "wallbang", "wallbangs", False),
    ("clutch", "Le clutcheur", "Rounds gagnés en dernier vivant", "{:.0f}", "clutch", "clutchs", False),
    ("fastest", "Dégaine éclair", "Kill le plus tôt dans un round", "{:.1f}", "s", "s", True),
    ("taken", "Le sac à PV", "A encaissé le plus de dégâts", "{:,.0f}", "PV", "PV", False),
    ("shots", "Gâchette facile", "A tiré le plus de balles", "{:.0f}", "balle", "balles", False),
    ("slow", "Le campeur", "Vitesse moyenne la plus basse", "{:.1f}", "m/s", "m/s", True),
    ("knife", "Couteau entre les dents", "Temps couteau en main", "{:.0f}", "s", "s", False),
    ("scoped", "L'œil de lynx", "Temps passé au scope", "{:.0f}", "s", "s", False),
    ("ducking", "Toujours accroupi", "Temps passé accroupi", "{:.0f}", "s", "s", False),
    ("blind", "Aveugle mais mortel", "Kills en étant flashé", "{:.0f}", "kill", "kills", False),
    ("inair", "Kill en plein vol", "Kills en l'air", "{:.0f}", "kill", "kills", False),
    ("noscope", "No-scope", "Kills sans lunette", "{:.0f}", "kill", "kills", False),
    ("smoke_hit", "Smoke dans la tête", "Touché un ennemi avec une smoke", "{:.0f}", "fois", "fois", False),
    ("flash_assist", "Le flasheur", "Kills sur ses flashs", "{:.0f}", "kill", "kills", False),
    ("spent", "Le dépensier", "Argent dépensé", "{:,.0f}", "$", "$", False),
]
N_TILES = 12


def num(fmt: str, v) -> str:
    return fmt.format(v).replace(",", " ")  # espace fine pour les milliers


def unit(one: str, many: str, v) -> str:
    return one if v == 1 else many


def pick(a) -> list[tuple]:
    out = []
    for key, title, phrase, fmt, one, many, low in AWARDS:
        s = a.get(key, pd.Series(dtype=float))
        s = s[s > 0] if not low else s
        if s.empty:
            continue
        s = s.sort_values(ascending=low)
        out.append((key, title, phrase, fmt, one, many, s))
        if len(out) == N_TILES:
            break
    return out


ICONS = {
    "distance": "footprints", "jumps": "rabbit", "hit_run": "zap", "util_dmg": "bomb", "reloads": "refresh-cw",
    "thrusmoke": "cloud-fog", "wallbang": "brick-wall", "clutch": "crown", "fastest": "timer",
    "taken": "heart-crack", "shots": "crosshair", "slow": "tent", "knife": "sword", "scoped": "scan-eye",
    "ducking": "arrow-down-to-line", "blind": "eye-off", "inair": "plane", "noscope": "target",
    "smoke_hit": "cloud", "flash_assist": "sun", "spent": "wallet",
}


PHOTOS = ROOT / "assets" / "players"


def player_photo(name: str) -> str | None:
    """Photo du joueur si elle existe : assets/players/<pseudo>.png (ou .webp / .jpg), pseudo en minuscules."""
    for ext in ("png", "webp", "jpg", "jpeg"):
        f = PHOTOS / f"{name.lower()}.{ext}"
        if f.exists():
            return f.resolve().as_uri()
    return None


def event_name(d, opp: str) -> str:
    """'esl-pro-league-season-24-vitality-vs-mouz-bo5-…' -> 'ESL Pro League Season 24'."""
    s = d.name.split("__")[0]
    cut = [s.find(x) for x in ("-" + TEAM.lower(), "-" + opp.lower().replace(" ", "-")) if s.find(x) > 0]
    s = s[:min(cut)] if cut else s
    words = [w.upper() if w in {"esl", "pgl", "iem", "blast", "cct", "epl"} else w.capitalize() for w in s.split("-")]
    return " ".join(words)


def draw(m, d, a, team, out) -> None:
    from render import render, team_color
    rs = rounds(d)
    rs = rs[rs["winner"].notna()]
    ours = next(t for t in set(team.values()) if is_team(pd.Series([t]))[0])
    opp = next(t for t in set(team.values()) if t != ours)
    s_us, s_them = int(rs["won"].sum()), int((~rs["won"]).sum())
    c_us = team_color(ours)
    c_them = team_color(opp, taken={c_us})
    short = lambda t: t.replace("Team ", "").replace(" Gaming", "").replace(" Esports", "")
    teams = [{"name": short(ours), "short": short(ours), "score": s_us, "color": c_us, "won": s_us > s_them},
             {"name": short(opp), "short": short(opp), "score": s_them, "color": c_them, "won": s_them > s_us}]
    cards = []
    for key, title, phrase, fmt, one, many, s in pick(a):
        win, v = s.index[0], s.iat[0]
        note = f"dont un 1v{a['clutch_best'][win]}" if key == "clutch" and a["clutch_best"].get(win, 0) > 1 else ""
        second = None
        if len(s) > 1:
            v2 = s.iat[1]
            second = {"name": s.index[1], "tie": v2 == v, "value": f"{num(fmt, v2)} {unit(one, many, v2)}"}
        cards.append({"icon": ICONS.get(key, "star"), "title": title, "phrase": phrase, "player": win,
                      "photo": player_photo(win), "color": c_us if team.get(win) == ours else c_them,
                      "num": num(fmt, v), "unit": unit(one, many, v), "note": note, "second": second})
    date = match_date(d)
    render("awards.html", {"teams": teams, "cards": cards, "map": m.removeprefix("de_").capitalize(),
                           "event": event_name(d, opp), "date": date},
           out / f"awards_{m}.png")


def main() -> None:
    ap = argparse.ArgumentParser()
    add_selection_args(ap)
    a = ap.parse_args()
    by_map, label, out = select_demos(a)
    if not by_map:
        print("Aucune démo ne correspond.")
        return
    rows = []
    for m, dirs in by_map.items():
        for d in dirs:
            aw, team = compute(d)
            draw(m, d, aw, team, out)
            for key, s in aw.items():
                for name, v in s.items():
                    rows.append({"demo": d.name, "map": m, "award": key, "player": name, "value": v})
    pd.DataFrame(rows).to_csv(out / "awards.csv", index=False)


if __name__ == "__main__":
    main()

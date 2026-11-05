"""Anatomie des morts : POURQUOI Vitality perd les rounds qu'elle avait en main.

Pour chaque mort de Vitality, on mesure (aucune règle de map, que des faits tirés de la démo) :
  - duel     : la victime a-t-elle touché son tueur ? a-t-elle tiré dans les 2 dernières secondes ?
  - flash    : tuée en étant aveuglée par une flash ennemie (assistedflash de la démo) ;
  - utilitaire ennemi : tuée par une grenade, ou déjà abîmée par HE / molotov dans les 10 s avant ;
  - placement : ennemis et coéquipiers vivants à moins de 1200 unités au moment de la mort ;
  - mouvement : la victime avançait-elle vers son tueur (push) ou tenait-elle sa position ?
  - PV avant le duel (déjà blessée ?).

Chaque mort reçoit une cause principale (première règle vérifiée, dans cet ordre) :
  flashée > utilitaire ennemi > en infériorité locale > duel perdu (a touché le tueur) > prise sans riposte.

On compare : morts après la prise de main (1er passage au seuil) dans les rounds LÂCHÉS / dans les rounds CONVERTIS (même situation
de départ : Vitality avait >= 70 % de chances). Ce qui ressort plus souvent dans les rounds lâchés
est la piste d'erreur.

Usage :  python scripts/anatomy.py dust2 --side CT
Sorties : output/<map>/anatomie_<side>.txt / .csv
"""
import argparse
import warnings

import numpy as np
import pandas as pd
from scipy.stats import fisher_exact, mannwhitneyu

from common import OUTPUT, PARSED, TEAM, demos_for, in_round, is_team, load, map_name, rounds
from throws import jump, load_all

warnings.filterwarnings("ignore", category=FutureWarning)
TICKRATE, SAMPLE = 64, 16
LOCAL = 1200            # rayon « dans la zone » (unités du jeu)
PUSH_SPEED = 60         # u/s vers le tueur pour dire qu'il avançait (marche ~130, course ~250)
HURT_HP = 60            # PV sous lesquels la victime était déjà blessée
UTIL_WEAPONS = {"hegrenade", "inferno", "molotov", "incgrenade"}
NOT_A_SHOT = ("grenade", "flash", "molotov", "decoy", "smoke", "knife", "c4", "inferno")
CAUSES = ["flashée", "utilitaire ennemi", "en infériorité locale", "duel perdu (a touché)", "prise sans riposte"]
TAGS = [("en avançant (push)", "pushing"), ("déjà blessée", "hurt_before"), ("n'a pas tiré", "no_shot")]


def deaths_of_team(d) -> pd.DataFrame:
    rs = rounds(d)
    t = in_round(load(d, "ticks"), rs)
    t["steamid"] = t["steamid"].astype(str)
    alive = t[t["is_alive"].astype(bool)]
    pos = alive.set_index(["tick", "steamid"])[["X", "Y", "health", "team_num"]]

    k = load(d, "kills")
    k = k[k["attacker_steamid"].notna() & (k["attacker_team_num"] != k["user_team_num"])]
    k = in_round(k, rs)
    k = k[is_team(k["user_team_clan_name"])].reset_index(drop=True)
    hurt, shots = load(d, "hurt"), load(d, "shots")
    shots = shots[~shots["weapon"].str.contains("|".join(NOT_A_SHOT), na=False)]

    rows = []
    for _, r in k.iterrows():
        t0, vic, kil = r["tick"], r["user_steamid"], r["attacker_steamid"]
        s_now = ((t0 - 1) // SAMPLE) * SAMPLE
        s_past = s_now - TICKRATE  # 1 s avant
        h = hurt[(hurt["tick"] <= t0) & (hurt["tick"] >= t0 - 5 * TICKRATE)]
        dealt = h[(h["attacker_steamid"] == vic) & (h["user_steamid"] == kil)]["dmg_health"].sum()
        util_dmg = hurt[(hurt["user_steamid"] == vic) & (hurt["tick"] <= t0) & (hurt["tick"] >= t0 - 10 * TICKRATE)
                        & hurt["weapon"].isin(UTIL_WEAPONS) & (hurt["attacker_team_num"] != r["user_team_num"])]
        fired = ((shots["user_steamid"] == vic) & (shots["tick"] <= t0) & (shots["tick"] >= t0 - 2 * TICKRATE)).sum()

        snap = alive[alive["tick"] == s_now]
        dist = np.hypot(snap["X"] - r["user_X"], snap["Y"] - r["user_Y"])
        near = snap[(dist < LOCAL) & (snap["steamid"] != vic)]
        mates = int((near["team_num"] == r["user_team_num"]).sum())
        enemies = int((near["team_num"] != r["user_team_num"]).sum())

        # mouvement sur la dernière seconde, projeté sur la direction du tueur
        to_k = np.array([r["attacker_X"] - r["user_X"], r["attacker_Y"] - r["user_Y"]])
        to_k = to_k / (np.linalg.norm(to_k) or 1)
        toward = np.nan
        hp_before = np.nan
        if (s_past, vic) in pos.index and (s_now, vic) in pos.index:
            a, b = pos.loc[(s_past, vic)], pos.loc[(s_now, vic)]
            toward = float(np.dot([b["X"] - a["X"], b["Y"] - a["Y"]], to_k))  # u/s (1 s d'écart)
        s_hp = s_now - 3 * TICKRATE
        if (s_hp, vic) in pos.index:
            hp_before = float(pos.loc[(s_hp, vic), "health"])

        rows.append({
            "demo": d.name, "round": r["round"], "tick": t0, "time": r["time"], "who": r["user_name"],
            "killer": r["attacker_name"], "where": r["user_last_place_name"],
            "weapon": r["weapon"], "flashed": bool(r.get("assistedflash", False)),
            "dealt": dealt, "fired": int(fired), "util_dmg": util_dmg["dmg_health"].sum(),
            "mates_near": mates, "enemies_near": enemies, "toward": toward, "hp_before": hp_before,
            "distance": float(np.hypot(r["attacker_X"] - r["user_X"], r["attacker_Y"] - r["user_Y"])),
        })
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    df["cause"] = np.select(
        [df["flashed"], df["weapon"].isin(UTIL_WEAPONS) | (df["util_dmg"] >= 40),
         df["enemies_near"] > df["mates_near"] + 1, df["dealt"] > 0],
        CAUSES[:4], CAUSES[4])
    df["pushing"] = df["toward"] > PUSH_SPEED
    df["hurt_before"] = df["hp_before"] < HURT_HP
    df["no_shot"] = df["fired"] == 0
    return df


def compare(lines, a, b, la, lb):
    lines.append(f"  {'':30}{la:>12}{lb:>12}   confiance que c'est plus fréquent dans « {la} »")
    lines.append(f"  {'(nombre de morts)':30}{len(a):12d}{len(b):12d}")
    for label, mask_a, mask_b in ([(c, a["cause"] == c, b["cause"] == c) for c in CAUSES]
                                  + [("", None, None)]
                                  + [(lab, a[col], b[col]) for lab, col in TAGS]):
        if mask_a is None:
            lines.append("  tags (non exclusifs) :")
            continue
        x, y = int(mask_a.sum()), int(mask_b.sum())
        _, p = fisher_exact([[x, len(a) - x], [y, len(b) - y]], alternative="greater")
        flag = "  <==" if 1 - p >= 0.9 else ""
        lines.append(f"  {label:<30}{x / max(len(a), 1):12.0%}{y / max(len(b), 1):12.0%}   {1 - p:.0%}{flag}")


def placement_at_hand(lines, hand):
    """Placement de l'équipe à l'instant où elle prend la main : lâchés vs convertis."""
    rows = []
    for r in hand.itertuples():
        t = load(PARSED / r.demo, "ticks")
        s = t[(t["tick"] == r.hand_tick) & t["is_alive"].astype(bool)]
        v = s[is_team(s["team_clan_name"])][["X", "Y"]].to_numpy()
        if len(v) < 2:
            continue
        D = np.hypot(*(v[:, None] - v[None]).transpose(2, 0, 1))
        np.fill_diagonal(D, np.inf)
        rows.append({"thrown": not r.won, "spread": np.hypot(*(v - v.mean(0)).T).mean(),
                     "mate": D.min(1).mean(), "alone": (D.min(1) > LOCAL).mean() * 100,
                     "vit": r.hand_vit, "opp": r.hand_opp, "time": r.hand_time})
    df = pd.DataFrame(rows)
    if df.empty:
        return
    x, y = df[df["thrown"]], df[~df["thrown"]]
    lines.append(f"  Placement à l'instant de la prise de main ({len(x)} rounds lâchés / {len(y)} convertis)"
                 f"{'':6}lâchés convertis")
    for label, c in (("joueurs vivants Vitality", "vit"), ("joueurs vivants adversaires", "opp"),
                     ("moment du round (s)", "time"), ("dispersion (distance moy. au centre, u)", "spread"),
                     ("distance au coéquipier le plus proche (u)", "mate"),
                     (f"% de joueurs seuls (> {LOCAL} u)", "alone")):
        p = mannwhitneyu(x[c], y[c]).pvalue
        lines.append(f"    {label:<44}{x[c].mean():8.1f}{y[c].mean():8.1f}   confiance {1 - p:.0%}"
                     + ("  <==" if 1 - p >= 0.9 else ""))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("map")
    ap.add_argument("--side", choices=["T", "CT", "all"], default="CT")
    ap.add_argument("--seuil", type=float, default=0.70)
    a = ap.parse_args()

    dirs = demos_for(a.map)
    m = map_name(dirs[0])
    rs, st, duels, pl = load_all(dirs, a.seuil)
    dd = pd.concat([deaths_of_team(d) for d in dirs], ignore_index=True)
    dd = dd.merge(rs[["demo", "round", "side", "won", "peak", "hand_tick", "hand_vit", "hand_opp", "opponent"]],
                  on=["demo", "round"])
    if a.side != "all":
        dd = dd[dd["side"] == a.side]

    # mort la plus coûteuse de chaque round lâché (saut de la courbe de proba)
    dd["jump"] = [jump(st[(st["demo"] == r.demo) & (st["round"] == r.round)].sort_values("tick"), r.tick, float(r.won))
                  for r in dd.itertuples()]
    hand = dd["hand_tick"].notna() & (dd["tick"] > dd["hand_tick"])
    thrown, conv = dd[hand & ~dd["won"]], dd[hand & dd["won"]]
    decisive = thrown.loc[thrown.groupby(["demo", "round"])["jump"].idxmin()]

    lines = [f"{m} – anatomie des morts de {TEAM} côté {a.side}",
             f"{len(dd)} morts au total ; après la prise de main (1er passage à {a.seuil:.0%}) : {len(thrown)} dans les rounds lâchés, "
             f"{len(conv)} dans les rounds convertis\n",
             "Cause principale (une seule par mort, dans l'ordre) : flashée > utilitaire ennemi > "
             "en infériorité locale (ennemis proches > coéquipiers proches + 1) > duel perdu (a touché son tueur)"
             " > prise sans riposte (n'a pas touché son tueur)\n",
             "0. TESTS SANS CIRCULARITÉ (mesurés AVANT que le round ne bascule)"]
    placement_at_hand(lines, rs[rs["hand_tick"].notna() & ((rs["side"] == a.side) | (a.side == "all"))])
    first = dd[hand].sort_values("tick").groupby(["demo", "round"]).head(1)
    fa, fb = first[~first["won"]], first[first["won"]]
    lines.append(f"\n  Première mort de {TEAM} après la prise de main ({len(fa)} rounds lâchés / {len(fb)} convertis)")
    for label, x, y in (("délai depuis la prise de main (s, médiane)", (fa["tick"] - fa["hand_tick"]) / TICKRATE,
                         (fb["tick"] - fb["hand_tick"]) / TICKRATE),
                        ("coéquipiers à < 1200 u", fa["mates_near"], fb["mates_near"]),
                        ("ennemis à < 1200 u", fa["enemies_near"], fb["enemies_near"])):
        p = mannwhitneyu(x, y).pvalue if len(x) and len(y) else np.nan
        lines.append(f"    {label:<44}{x.median() if 'délai' in label else x.mean():8.1f}"
                     f"{y.median() if 'délai' in label else y.mean():8.1f}   confiance {1 - p:.0%}")
    lines.append("    cause : " + " | ".join(f"{c} {(fa['cause'] == c).mean():.0%} vs {(fb['cause'] == c).mean():.0%}"
                                           for c in CAUSES))
    lines.append("\n1. TOUTES LES MORTS APRÈS LA PRISE DE MAIN : rounds lâchés vs rounds convertis")
    lines.append("   (attention : en partie circulaire, un round qui s'effondre laisse des survivants seuls)")
    compare(lines, thrown, conv, "lâchés", "convertis")
    lines.append("\n2. LA MORT LA PLUS COÛTEUSE DE CHAQUE ROUND LÂCHÉ vs toutes les morts de Vitality de ce côté")
    compare(lines, decisive, dd, "décisives", "toutes")

    lines.append("\n3. MORTS DÉCISIVES EN DÉTAIL")
    for r in decisive.sort_values("jump").itertuples():
        mv = "avançait" if r.pushing else ("tenait" if not np.isnan(r.toward) else "?")
        lines.append(f"  vs {r.opponent} r{int(r.round) + 1} {r.time:4.0f}s  {r.who:<8} ({r.where}) tué par {r.killer}"
                     f" : {r.cause} | {mv}, {int(r.mates_near)} coéq. / {int(r.enemies_near)} enn. proches,"
                     f" dégâts au tueur {int(r.dealt)}, tirs {r.fired}, PV avant {r.hp_before:.0f}"
                     f" | {r.jump * 100:+.0f} pts")

    lines.append("\n4. PAR JOUEUR (morts après la prise de main dans les rounds lâchés)")
    for who, g in thrown.groupby("who"):
        c = g["cause"].value_counts()
        lines.append(f"  {who:<8} {len(g):2d} morts : " + ", ".join(f"{k} {v}" for k, v in c.items())
                     + f" | en avançant {g['pushing'].mean():.0%}")

    text = "\n".join(lines)
    print(text)
    out = OUTPUT / m.removeprefix("de_")
    out.mkdir(parents=True, exist_ok=True)
    (out / f"anatomie_{a.side}.txt").write_text(text, encoding="utf-8")
    dd.to_csv(out / f"anatomie_{a.side}.csv", index=False)
    print(f"-> {out / f'anatomie_{a.side}.txt'}")


if __name__ == "__main__":
    main()

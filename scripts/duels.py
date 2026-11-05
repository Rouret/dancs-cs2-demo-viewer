"""Où Vitality perd ses duels, et ce que ça coûte.

Unité de mesure : le DUEL (un kill entre deux équipes), pas le round.

Pour chaque duel on mesure, sans aucune règle de map :
  - position du joueur T et du joueur CT, moment du round ;
  - coût de la mort : probabilité de victoire du round perdue par l'équipe du mort (modèle wp_model.py) ;
  - échangé ? (un coéquipier tue le tueur dans les 5 s) ;
  - isolé ? (distance au coéquipier vivant le plus proche) ;
  - utilitaire ? (grenades de l'équipe tombées près du joueur dans les 10 s avant) ;
  - rapport de force au moment du duel (5v4, 3v3...), duel d'ouverture ou non.

Puis l'algorithme regroupe les duels qui se ressemblent (positions des deux joueurs + timing) en
« situations », sur TOUS les duels de la map (Vitality et adversaires du même côté). Dans chaque
situation on compare Vitality aux autres équipes : un endroit perdu par tout le monde est un
désavantage de position, un endroit perdu surtout par Vitality est un point faible.

Usage :  python scripts/duels.py dust2 --side T
         python scripts/duels.py dust2 --side CT --buy all
Sorties : output/<map>/duels_<side>_<buy>.txt / .csv / .png
"""
import argparse
import warnings

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy.stats import fisher_exact
from sklearn.cluster import HDBSCAN

from common import OUTPUT, RADARS, RADARS_DIR, TEAM, demos_for, in_round, is_team, load, map_name, rounds, to_pixel
from wp_model import add_context, load_model, p_t_win, plants, team_state

warnings.filterwarnings("ignore", category=FutureWarning)

TICKRATE = 64
SAMPLE = 16             # parse_demos garde une position tous les 16 ticks
TRADE_S = 5             # un mort est « échangé » si son tueur meurt dans les 5 s
ISOLATED = 800          # unités du jeu (~ 25 m) : au-delà, aucun coéquipier proche
UTIL_S, UTIL_DIST = 10, 1000
FULL_MIN = 18000        # valeur d'équipement d'équipe = full buy
TIME_SCALE = 30         # pour regrouper : 1 s d'écart compte comme 30 unités de distance
MIN_SITUATION = 10     # réglages choisis sur Dust2 T : ~19 situations de 13 à 70 duels
NADES = ["smokes", "flashes", "molotovs", "he"]


# ---------------------------------------------------------------- construction des duels

def duel_table(d, model) -> pd.DataFrame:
    rs = rounds(d)
    pl = plants(d, rs)
    t = in_round(load(d, "ticks"), rs)
    t["steamid"] = t["steamid"].astype(str)
    alive = t[t["is_alive"].astype(bool)]

    # équipement de chaque camp en début de round (pour séparer full buy / eco)
    eq = (alive[alive["time"].between(4, 6)].groupby(["round", "team_num", "steamid"])["current_equip_value"].max()
          .groupby(["round", "team_num"]).sum().unstack(fill_value=0))
    eq = eq.rename(columns={2: "t_buy", 3: "ct_buy"}).reset_index()

    k = load(d, "kills")
    k = k[k["attacker_steamid"].notna() & (k["attacker_team_num"] != k["user_team_num"])]  # vrais duels
    k = in_round(k, rs).sort_values("tick").reset_index(drop=True)
    if k.empty:
        return pd.DataFrame()
    k["sample"] = ((k["tick"] - 1) // SAMPLE) * SAMPLE  # dernière position connue AVANT le kill

    # état du round juste avant, puis juste après (le mort retiré)
    before = team_state(alive[alive["tick"].isin(k["sample"])], keys=("round", "tick")).rename(columns={"tick": "sample"})
    k = k.merge(before, on=["round", "sample"], how="left")
    vic = alive[["tick", "steamid", "current_equip_value", "health"]].rename(
        columns={"tick": "sample", "steamid": "user_steamid", "current_equip_value": "v_equip", "health": "v_hp"})
    k = k.merge(vic, on=["sample", "user_steamid"], how="left").dropna(subset=["v_hp", "t_alive"])
    k = add_context(k.drop(columns=["start_tick", "time", "end_tick"]), rs, pl)
    after = k.copy()
    vt = after["user_team_num"] == 2
    for side, mask in (("t", vt), ("ct", ~vt)):
        after.loc[mask, f"{side}_alive"] -= 1
        after.loc[mask, f"{side}_equip"] -= after.loc[mask, "v_equip"]
        after.loc[mask, f"{side}_hp"] -= after.loc[mask, "v_hp"]
    pb, pa = p_t_win(model, k), p_t_win(model, after)
    k["wp_loss"] = np.where(vt, pb - pa, pa - pb)  # ce que l'équipe du mort a perdu

    # échangé : le tueur meurt à son tour dans les TRADE_S secondes
    nxt = k[["tick", "user_steamid"]].rename(columns={"tick": "t2", "user_steamid": "attacker_steamid"})
    m = k[["tick", "attacker_steamid"]].reset_index().merge(nxt, on="attacker_steamid")
    m = m[(m["t2"] > m["tick"]) & (m["t2"] <= m["tick"] + TRADE_S * TICKRATE)]
    k["traded"] = k.index.isin(m["index"])

    # isolement : distance au coéquipier vivant le plus proche
    mates = alive[["tick", "steamid", "team_num", "X", "Y"]].rename(columns={"tick": "sample"})
    m = k[["sample", "user_steamid", "user_team_num", "user_X", "user_Y"]].reset_index().merge(
        mates, left_on=["sample", "user_team_num"], right_on=["sample", "team_num"])
    m = m[m["steamid"] != m["user_steamid"]]
    m["dist"] = np.hypot(m["X"] - m["user_X"], m["Y"] - m["user_Y"])
    k["mate_dist"] = m.groupby("index")["dist"].min().reindex(k.index)  # NaN = plus aucun coéquipier vivant

    # utilitaire : grenades de chaque camp tombées près de son joueur juste avant
    nades = []
    for n in NADES:
        g = load(d, n)
        if len(g):
            nades.append(g[["tick", "user_team_num", "x", "y"]])
    nades = pd.concat(nades, ignore_index=True) if nades else pd.DataFrame(columns=["tick", "user_team_num", "x", "y"])
    for side, num in (("t", 2), ("ct", 3)):
        px = np.where(k["attacker_team_num"] == num, k["attacker_X"], k["user_X"])
        py = np.where(k["attacker_team_num"] == num, k["attacker_Y"], k["user_Y"])
        own = nades[nades["user_team_num"] == num]
        cnt = []
        for tick, x, y in zip(k["tick"], px, py):
            w = own[(own["tick"] <= tick) & (own["tick"] > tick - UTIL_S * TICKRATE)]
            cnt.append(int((np.hypot(w["x"] - x, w["y"] - y) < UTIL_DIST).sum()))
        k[f"{side}_util"] = cnt

    # une ligne par duel, vue côté T / côté CT
    t_att = k["attacker_team_num"] == 2
    pick = lambda a, b: np.where(t_att, k[a], k[b])
    out = pd.DataFrame({
        "demo": d.name, "round": k["round"], "tick": k["tick"], "time": k["time"],
        "t_team": np.where(t_att, k["attacker_team_clan_name"], k["user_team_clan_name"]),
        "ct_team": np.where(t_att, k["user_team_clan_name"], k["attacker_team_clan_name"]),
        "t_won": t_att,
        "t_name": pick("attacker_name", "user_name"), "ct_name": pick("user_name", "attacker_name"),
        "t_X": pick("attacker_X", "user_X"), "t_Y": pick("attacker_Y", "user_Y"),
        "ct_X": pick("user_X", "attacker_X"), "ct_Y": pick("user_Y", "attacker_Y"),
        "t_place": pick("attacker_last_place_name", "user_last_place_name"),
        "ct_place": pick("user_last_place_name", "attacker_last_place_name"),
        "t_alive": k["t_alive"], "ct_alive": k["ct_alive"], "planted": k["planted"],
        "wp_loss": k["wp_loss"], "traded": k["traded"], "mate_dist": k["mate_dist"],
        "t_util": k["t_util"], "ct_util": k["ct_util"], "weapon": k["weapon"],
    })
    out["opening"] = ~out.duplicated("round")
    out = out.merge(eq, on="round", how="left")
    return out


# ---------------------------------------------------------------- analyse

def wilson(k, n, z=1.645):
    """Fourchette à 90 % d'un taux de réussite k/n (intervalle de Wilson)."""
    p = k / n
    c = (p + z * z / (2 * n)) / (1 + z * z / n)
    h = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return c - h, c + h


def situations(duels: pd.DataFrame) -> np.ndarray:
    Z = np.column_stack([duels["t_X"], duels["t_Y"], duels["ct_X"], duels["ct_Y"], duels["time"] * TIME_SCALE])
    # « leaf » : groupes fins et homogènes plutôt qu'un gros groupe englobant
    return HDBSCAN(min_cluster_size=MIN_SITUATION, min_samples=3, cluster_selection_method="leaf",
                   copy=True).fit_predict(Z)


def death_profile(deaths: pd.DataFrame, side: str) -> dict:
    s, o = side.lower(), "ct" if side == "T" else "t"
    if deaths.empty:
        return {}
    return {
        "morts": len(deaths),
        "coût moyen (pts de proba)": deaths["wp_loss"].mean() * 100,
        "non échangées": 1 - deaths["traded"].mean(),
        "isolées (> 800 u)": (deaths["mate_dist"].fillna(np.inf) > ISOLATED).mean(),
        "sans utilitaire proche": (deaths[f"{s}_util"] == 0).mean(),
        "en supériorité numérique": (deaths[f"{s}_alive"] > deaths[f"{o}_alive"]).mean(),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("map")
    ap.add_argument("--side", choices=["T", "CT"], required=True)
    ap.add_argument("--buy", default="full", choices=["full", "all"], help="full = les deux camps en full buy")
    ap.add_argument("--top", type=int, default=8)
    a = ap.parse_args()

    dirs = demos_for(a.map)
    m = map_name(dirs[0])
    model = load_model()
    duels = pd.concat([duel_table(d, model) for d in dirs], ignore_index=True)
    if a.buy == "full":
        duels = duels[(duels["t_buy"] >= FULL_MIN) & (duels["ct_buy"] >= FULL_MIN)]

    s, o = a.side.lower(), "ct" if a.side == "T" else "t"
    duels = duels.reset_index(drop=True)
    duels["subject"] = duels[f"{s}_team"]                    # l'équipe qui joue le côté étudié
    duels["vit"] = is_team(duels["subject"])
    duels["won"] = duels["t_won"] if a.side == "T" else ~duels["t_won"]
    duels["situation"] = situations(duels)

    out_dir = OUTPUT / m.removeprefix("de_")
    out_dir.mkdir(parents=True, exist_ok=True)
    base = out_dir / f"duels_{a.side}_{a.buy}"
    duels.to_csv(base.with_suffix(".csv"), index=False)

    vit, oth = duels[duels["vit"]], duels[~duels["vit"]]
    lines = [f"{m} – duels côté {a.side} ({'full buy des deux côtés' if a.buy == 'full' else 'tous achats'})",
             f"{len(vit)} duels {TEAM} / {len(oth)} duels des adversaires au même côté, {len(dirs)} maps",
             "Attention : « adversaires » = les équipes qui jouaient ce côté CONTRE Vitality.\n"]

    # 1. profil des morts : Vitality vs les autres
    pv = death_profile(vit[~vit["won"]], a.side)
    po = death_profile(oth[~oth["won"]], a.side)
    lines.append("PROFIL DES MORTS               " + f"{TEAM:>10}   adversaires")
    for key in pv:
        fmt = (lambda v: f"{v:10.0f}") if key == "morts" else (lambda v: f"{v:10.1f}") if "coût" in key else (lambda v: f"{v:10.0%}")
        lines.append(f"  {key:<28}{fmt(pv[key])}   {fmt(po.get(key, np.nan))}")
    ov, oo = vit[vit["opening"]], oth[oth["opening"]]
    lines.append(f"  {'duels d’ouverture gagnés':<28}{ov['won'].mean():10.0%}   {oo['won'].mean():10.0%}"
                 f"   ({len(ov)} / {len(oo)} duels)\n")

    # 2. situations récurrentes : où Vitality fait moins bien que les autres
    rows = []
    for sid, g in duels[duels["situation"] >= 0].groupby("situation"):
        gv, go = g[g["vit"]], g[~g["vit"]]
        if len(gv) < 6 or len(go) < 4:
            continue
        kv, ko = int(gv["won"].sum()), int(go["won"].sum())
        _, p = fisher_exact([[kv, len(gv) - kv], [ko, len(go) - ko]], alternative="less")
        lo, hi = wilson(kv, len(gv))
        dv = gv[~gv["won"]]
        rows.append({
            "situation": sid, "n_vit": len(gv), "vit_win": kv / len(gv), "ic_bas": lo, "ic_haut": hi,
            "n_autres": len(go), "autres_win": ko / len(go), "p": p,
            "temps": g["time"].median(),
            "pts_perdus": dv["wp_loss"].sum() * 100,
            "non_echangees": 1 - dv["traded"].mean() if len(dv) else np.nan,
            "zone_vit": g[f"{s}_place"].mode().iat[0], "zone_adv": g[f"{o}_place"].mode().iat[0],
            "morts": ", ".join(dv[f"{s}_name"].value_counts().head(3).index),
        })
    tab = pd.DataFrame(rows)
    if tab.empty:
        lines.append("Pas assez de duels pour former des situations.")
    else:
        def block(title, t):
            lines.append(title)
            for i, r in enumerate(t.itertuples(), 1):
                lines.append(
                    f"#{i} (situation {r.situation}) {r.zone_vit} contre {r.zone_adv}, vers {r.temps:.0f} s\n"
                    f"    {TEAM} gagne {r.vit_win:.0%} de {r.n_vit} duels (fourchette {r.ic_bas:.0%}-{r.ic_haut:.0%})"
                    f" | autres équipes : {r.autres_win:.0%} de {r.n_autres}\n"
                    f"    confiance {1 - r.p:.0%} | {r.pts_perdus:.0f} pts de proba de victoire perdus au total"
                    f" | morts non échangées {r.non_echangees:.0%}\n"
                    f"    morts les plus fréquents : {r.morts}\n")

        lines.append("  confiance = probabilité que Vitality fasse VRAIMENT moins bien que les autres ici"
                     " (test de Fisher)")
        lines.append("  fourchette = taux de victoire réel de Vitality, avec 90 % de certitude\n")
        weak = tab.sort_values("p").head(a.top)
        block("A. SITUATIONS OÙ VITALITY FAIT MOINS BIEN QUE LES AUTRES (les plus sûres d'abord)", weak)
        block("B. SITUATIONS QUI COÛTENT LE PLUS À VITALITY (probabilité de victoire perdue)",
              tab.sort_values("pts_perdus", ascending=False).head(5))
        tab.to_csv(out_dir / f"situations_{a.side}_{a.buy}.csv", index=False)

    text = "\n".join(lines)
    print(text)
    base.with_suffix(".txt").write_text(text, encoding="utf-8")
    if not tab.empty:
        draw(m, duels, weak, a, base)
    print(f"-> {base}.txt / .csv / .png")


def draw(m, duels, top, a, base):
    s, o = a.side.lower(), "ct" if a.side == "T" else "t"
    cols = min(len(top), 4)
    rows = -(-len(top) // cols)
    fig, axes = plt.subplots(rows, cols, figsize=(5 * cols, 5.4 * rows), squeeze=False)
    radar = RADARS_DIR / f"{m}.png"
    for i, (ax, r) in enumerate(zip(axes.flat, top.itertuples()), 1):
        if radar.exists():
            ax.imshow(plt.imread(radar), extent=(0, 1024, 1024, 0))
        g = duels[duels["situation"] == r.situation]
        if m in RADARS:
            for vit, won, color, size in [(False, None, "white", 10), (True, True, "#4dff6a", 30), (True, False, "#ff4d4d", 30)]:
                h = g[g["vit"] == vit] if won is None else g[(g["vit"] == vit) & (g["won"] == won)]
                sx, sy = to_pixel(m, h[f"{s}_X"], h[f"{s}_Y"])
                ex, ey = to_pixel(m, h[f"{o}_X"], h[f"{o}_Y"])
                if vit:
                    for x1, y1, x2, y2 in zip(sx, sy, ex, ey):
                        ax.plot([x1, x2], [y1, y2], color=color, lw=0.6, alpha=0.6)
                    ax.scatter(ex, ey, marker="x", c="yellow", s=18, linewidths=1)
                ax.scatter(sx, sy, c=color, s=size, edgecolors="black", linewidths=0.4, alpha=0.9 if vit else 0.5)
        ax.set_title(f"#{i} {TEAM} {r.vit_win:.0%} ({r.n_vit}) vs autres {r.autres_win:.0%} – conf. {1 - r.p:.0%}",
                     fontsize=9)
        ax.set_xlim(0, 1024)
        ax.set_ylim(1024, 0)
    for ax in axes.flat:
        ax.axis("off")
    fig.suptitle(f"{m} – duels {TEAM} côté {a.side}   (vert = gagné, rouge = perdu, × jaune = adversaire, "
                 f"blanc = autres équipes au même côté)")
    fig.savefig(base.with_suffix(".png"), dpi=100, bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    main()

"""Fiche d'identité d'un joueur : son style de jeu en chiffres, comparé aux autres joueurs des démos.

Tout est mesuré sans aucune règle de map (temps, distances, duels, probabilité de victoire) :
  Impact        points de probabilité de victoire gagnés par ses kills - perdus par ses morts, par round
  Entry         % des rounds où il est dans le premier duel
  Ouverture     % de ces premiers duels qu'il gagne
  Agressivité   à quel moment du round il prend son premier contact (dégâts donnés ou reçus) - tôt = agressif
  Survie        % des rounds où il est encore en vie à la fin
  Trade         kills qui vengent un coéquipier mort dans les 5 s, par round
  Utilitaire    grenades lancées par round
  Jeu groupé    distance médiane au coéquipier le plus proche - proche = groupé
Les jauges sont des percentiles parmi tous les joueurs des démos choisies ayant assez de rounds.

Usage :  python scripts/player_card.py                          (une fiche par joueur Vitality, toutes les démos)
         python scripts/player_card.py --player ZywOo --vs torzsi
         python scripts/player_card.py --player flameZ --map dust2 --label dust2
Sorties : output/<label>/fiche_<joueur>[_vs_<joueur>].png, joueurs.csv
"""
import argparse
import warnings

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.gridspec import GridSpec
from scipy.ndimage import gaussian_filter

from common import (BG, FG, ROOT, SIDES, TEAM, TICKRATE, add_selection_args, draw_radar, in_round, is_team, load,
                    map_name, rounds, save, select_demos, to_pixel)

warnings.filterwarnings("ignore", category=FutureWarning)

CACHE = ROOT / "data" / "cache" / "player_rounds"
MIN_ROUNDS = 40          # en dessous, un joueur n'entre pas dans la base de comparaison
TRADE_S = 5
NADES = ["smokes", "flashes", "molotovs", "he"]
COL_A, COL_B = "#ffd300", "#4dc3ff"
MUTED = "#9aa0a6"

# (clé, libellé, sens : +1 = plus c'est haut, plus la jauge monte ; -1 = l'inverse, format)
AXES = [
    ("impact", "Impact (pts/round)", 1, "{:+.1f}"),
    ("entry", "Entry (% des rounds)", 1, "{:.0%}"),
    ("open_win", "Ouverture (% gagnées)", 1, "{:.0%}"),
    ("contact", "Agressivité (1er contact)", -1, "{:.0f} s"),
    ("survival", "Survie", 1, "{:.0%}"),
    ("trades", "Trade (/round)", 1, "{:.2f}"),
    ("util", "Utilitaire (grenades/round)", 1, "{:.1f}"),
    ("spacing", "Jeu groupé (dist. coéquipier)", -1, "{:.0f} u"),
]


# ------------------------------------------------------------------ une ligne par joueur et par round

def player_rounds(d, model) -> pd.DataFrame:
    f = CACHE / f"{d.name}.parquet"
    if f.exists():
        return pd.read_parquet(f)
    from duels import duel_table
    rs = rounds(d)
    t = in_round(load(d, "ticks"), rs)
    t["is_alive"] = t["is_alive"].astype(bool)
    base = (t.groupby(["round", "name"])
            .agg(team=("team_clan_name", lambda s: s.mode().iat[0]), team_num=("team_num", lambda s: s.mode().iat[0]))
            .reset_index())
    last = t.sort_values("tick").groupby(["round", "name"])["is_alive"].last().rename("survived")
    base = base.join(last, on=["round", "name"])
    base["side"] = base["team_num"].map(SIDES)

    # distance au coéquipier vivant le plus proche, à chaque instant
    a = t[t["is_alive"]][["tick", "round", "name", "team_num", "X", "Y"]]
    m = a.merge(a, on=["tick", "team_num"], suffixes=("", "_m"))
    m = m[m["name"] != m["name_m"]]
    m["dist"] = np.hypot(m["X"] - m["X_m"], m["Y"] - m["Y_m"])
    near = m.groupby(["tick", "round", "name"])["dist"].min().groupby(["round", "name"]).median().rename("spacing")
    base = base.join(near, on=["round", "name"])

    # premier contact et dégâts (entre équipes uniquement)
    h = in_round(load(d, "hurt"), rs)
    h = h[h["attacker_team_num"].notna() & (h["attacker_team_num"] != h["user_team_num"])]
    contact = pd.concat([h[["round", "attacker_name", "time"]].rename(columns={"attacker_name": "name"}),
                         h[["round", "user_name", "time"]].rename(columns={"user_name": "name"})])
    base = base.join(contact.groupby(["round", "name"])["time"].min().rename("contact"), on=["round", "name"])
    dmg = h.assign(d=h["dmg_health"].clip(upper=100)).groupby(["round", "attacker_name"])["d"].sum()
    base = base.join(dmg.rename("dmg"), on=["round", "name"])

    # duels : kills, morts, ouverture, impact (modèle de probabilité), trades
    k = duel_table(d, model)
    k["killer"] = np.where(k["t_won"], k["t_name"], k["ct_name"])
    k["victim"] = np.where(k["t_won"], k["ct_name"], k["t_name"])
    prev = k[["tick", "killer"]].rename(columns={"tick": "t1", "killer": "victim"})
    tr = k[["tick", "victim"]].reset_index().merge(prev, on="victim")
    tr = tr[(tr["t1"] < tr["tick"]) & (tr["t1"] >= tr["tick"] - TRADE_S * TICKRATE)]
    k["trade_kill"] = k.index.isin(tr["index"])
    for col, who, val in [("kills", "killer", 1), ("deaths", "victim", 1)]:
        base = base.join(k.groupby(["round", who]).size().rename(col).rename_axis(["round", "name"]), on=["round", "name"])
    g = k.groupby(["round", "killer"])
    base = base.join(g["wp_loss"].sum().rename("wp_gain").rename_axis(["round", "name"]), on=["round", "name"])
    base = base.join(g["trade_kill"].sum().rename("trades").rename_axis(["round", "name"]), on=["round", "name"])
    base = base.join(k.groupby(["round", "victim"])["wp_loss"].sum().rename("wp_lost").rename_axis(["round", "name"]),
                     on=["round", "name"])
    op = k[k["opening"]]
    base["entry"] = base.set_index(["round", "name"]).index.isin(
        list(zip(op["round"], op["killer"])) + list(zip(op["round"], op["victim"])))
    base["open_won"] = base.set_index(["round", "name"]).index.isin(list(zip(op["round"], op["killer"])))

    kl = in_round(load(d, "kills"), rs)
    kl = kl[kl["attacker_team_num"] != kl["user_team_num"]]
    base = base.join(kl[kl["headshot"].astype(bool)].groupby(["round", "attacker_name"]).size().rename("hs")
                     .rename_axis(["round", "name"]), on=["round", "name"])
    fa = kl[kl["assistedflash"].astype(bool)].groupby(["round", "assister_name"]).size()
    base = base.join(fa.rename("flash_assists").rename_axis(["round", "name"]), on=["round", "name"])
    n = pd.concat([in_round(load(d, x), rs)[["round", "user_name"]] for x in NADES if len(load(d, x))])
    base = base.join(n.groupby(["round", "user_name"]).size().rename("util").rename_axis(["round", "name"]),
                     on=["round", "name"])
    for c in ["dmg", "kills", "deaths", "wp_gain", "wp_lost", "trades", "hs", "flash_assists", "util"]:
        base[c] = base[c].fillna(0)
    base["demo"], base["map"] = d.name, map_name(d)
    CACHE.mkdir(parents=True, exist_ok=True)
    base.drop(columns="team_num").to_parquet(f)
    return base


def profile(pr: pd.DataFrame) -> pd.DataFrame:
    """Une ligne par joueur : les 8 axes + stats classiques."""
    g = pr.groupby("name")
    p = pd.DataFrame({
        "team": g["team"].agg(lambda s: s.mode().iat[0]),
        "rounds": g.size(), "maps": g["demo"].nunique(),
        "impact": (g["wp_gain"].sum() - g["wp_lost"].sum()) / g.size() * 100,
        "entry": g["entry"].mean(),
        "open_win": g["open_won"].sum() / g["entry"].sum().replace(0, np.nan),
        "contact": g["contact"].median(),
        "survival": g["survived"].mean(),
        "trades": g["trades"].mean(),
        "util": g["util"].mean(),
        "spacing": g["spacing"].median(),
        "adr": g["dmg"].mean(),
        "kpr": g["kills"].mean(),
        "kd": g["kills"].sum() / g["deaths"].sum().replace(0, np.nan),
        "hs": g["hs"].sum() / g["kills"].sum().replace(0, np.nan),
        "flash_assists": g["flash_assists"].mean(),
    })
    return p


def percentiles(p: pd.DataFrame, pool: pd.DataFrame) -> pd.DataFrame:
    out = {}
    for key, _, sign, _ in AXES:
        ref = pool[key].dropna().values * sign
        out[key] = p[key].apply(lambda v: np.nan if pd.isna(v) else (ref < v * sign).mean() + 0.5 * (ref == v * sign).mean())
    return pd.DataFrame(out, index=p.index)


# ------------------------------------------------------------------ rendu

def spider(ax, pcts: list[pd.Series], colors) -> None:
    n = len(AXES)
    ang = np.linspace(0, 2 * np.pi, n, endpoint=False)
    ax.set_facecolor(BG)
    ax.set_theta_offset(np.pi / 2)
    ax.set_theta_direction(-1)
    for r in (0.25, 0.5, 0.75, 1.0):
        ax.plot(np.r_[ang, ang[0]], [r] * (n + 1), color="#2a2e36", lw=0.8, zorder=0)
    for a in ang:
        ax.plot([a, a], [0, 1], color="#2a2e36", lw=0.8, zorder=0)
    for pc, c in zip(pcts, colors):
        v = np.r_[pc[[k for k, *_ in AXES]].fillna(0).values, 0]
        v[-1] = v[0]
        ax.fill(np.r_[ang, ang[0]], v, color=c, alpha=0.22, zorder=2)
        ax.plot(np.r_[ang, ang[0]], v, color=c, lw=2.4, zorder=3)
        ax.scatter(ang, v[:-1], s=28, color=c, zorder=4, edgecolors=BG, linewidths=1)
    ax.set_ylim(0, 1.0)
    ax.set_xticks(ang)
    ax.set_xticklabels([lab for _, lab, *_ in AXES], color=FG, fontsize=12, fontweight="bold")
    ax.tick_params(axis="x", pad=22)
    ax.set_yticks([])
    ax.spines["polar"].set_visible(False)
    ax.grid(False)


def tiles(ax, rows: list[tuple[str, list[str]]], colors) -> None:
    ax.axis("off")
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    h = 1 / len(rows)
    for i, (label, vals) in enumerate(rows):
        y = 1 - (i + 0.5) * h
        ax.text(0.0, y + h * 0.18, label.upper(), color=MUTED, fontsize=9, va="center")
        for j, (v, c) in enumerate(zip(vals, colors)):
            ax.text(0.0 + j * 0.5, y - h * 0.15, v, color=c, fontsize=17, fontweight="bold", va="center")
        ax.plot([0, 1], [y - h * 0.5, y - h * 0.5], color="#22262d", lw=0.8)


def density(ax, m, pos, color, title) -> None:
    draw_radar(ax, m, title)
    ax.title.set_fontsize(11)
    if pos.empty:
        return
    px, py = to_pixel(m, pos["X"].values, pos["Y"].values)
    edges = np.arange(0, 1024 + 8, 8)
    h, _, _ = np.histogram2d(py, px, bins=[edges, edges])
    h = gaussian_filter(h, 2.2)
    cmap = LinearSegmentedColormap.from_list("p", [(*plt.matplotlib.colors.to_rgb(color), 0),
                                                    (*plt.matplotlib.colors.to_rgb(color), 0.95)])
    ax.imshow(np.sqrt(h / h.max()), extent=(0, 1024, 1024, 0), cmap=cmap, vmin=0.15, vmax=1, interpolation="bilinear")


def fmt_rows(ps: list[pd.Series]) -> list[tuple[str, list[str]]]:
    f = lambda key, fmt: [fmt.format(p[key]) if pd.notna(p[key]) else "–" for p in ps]
    return [("Impact (proba de victoire)", f("impact", "{:+.1f} pts/round")),
            ("ADR", f("adr", "{:.0f}")),
            ("K/D · kills par round", [f"{p['kd']:.2f} · {p['kpr']:.2f}" for p in ps]),
            ("Headshots", f("hs", "{:.0%}")),
            ("Premier duel : présent / gagné", [f"{p['entry']:.0%} / {p['open_win']:.0%}" for p in ps]),
            ("Survie", f("survival", "{:.0%}")),
            ("Grenades · flashs décisives /round", [f"{p['util']:.1f} · {p['flash_assists']:.2f}" for p in ps])]


def card(name, p, pc, pr, dirs_by_map, label, out, vs=None) -> None:
    names = [name] + ([vs] if vs else [])
    colors = [COL_A if is_team(pd.Series([p.loc[n, "team"]]))[0] else COL_B for n in names]
    if vs and colors[0] == colors[1]:
        colors[1] = COL_B if colors[0] == COL_A else COL_A
    fig = plt.figure(figsize=(16, 9), facecolor=BG)
    gs = GridSpec(2, 1, figure=fig, left=0.72, right=0.98, top=0.82, bottom=0.04, hspace=0.12)

    if vs:
        title = f"{name}  vs  {vs}"
        sub = (f"{p.loc[name, 'team']} · {p.loc[name, 'rounds']} rounds   |   "
               f"{p.loc[vs, 'team']} · {p.loc[vs, 'rounds']} rounds")
    else:
        title = name
        sub = f"{p.loc[name, 'team']} · {p.loc[name, 'maps']} maps · {p.loc[name, 'rounds']} rounds"
    fig.text(0.03, 0.955, title, color=FG, fontsize=30, fontweight="bold", va="top")
    fig.text(0.03, 0.875, sub, color=MUTED, fontsize=12, va="top")
    fig.text(0.98, 0.955, "PROFIL DE JEU", color=colors[0], fontsize=12, fontweight="bold", ha="right", va="top")
    fig.text(0.98, 0.915, f"jauges = percentile parmi {len(pc.attrs.get('pool', []))} joueurs",
             color=MUTED, fontsize=9, ha="right", va="top")

    w = 0.40 if not vs else 0.48
    ax = fig.add_axes([0.08, 0.13, w - 0.11, 0.58], projection="polar")
    spider(ax, [pc.loc[n] for n in names], colors)
    # nom de l'axe + valeur brute sous le nom
    labels = []
    for key, lab, _, fmt in AXES:
        txt = " | ".join(fmt.format(p.loc[n, key]) if pd.notna(p.loc[n, key]) else "–" for n in names)
        labels.append(lab.replace(" (", "\n(") + "\n" + txt)
    ax.set_xticklabels(labels, fontsize=10, linespacing=1.3)

    tiles(fig.add_axes([w + 0.06, 0.06, 0.24 if not vs else 0.40, 0.74]), fmt_rows([p.loc[n] for n in names]), colors)

    if not vs:
        mine = pr[pr["name"] == name]
        m = mine["map"].value_counts().index[0]
        pos = pd.concat([in_round(load(d, "ticks"), rounds(d)) for d in dirs_by_map[m]])
        pos = pos[(pos["name"] == name) & pos["is_alive"].astype(bool)]
        for i, side in enumerate(["T", "CT"]):
            s = pos[pos["team_num"].map(SIDES) == side]
            density(fig.add_subplot(gs[i, 0]), m, s, colors[0],
                    f"Où il joue · {m.removeprefix('de_').capitalize()} côté {side}")
    fn = f"fiche_{name}" + (f"_vs_{vs}" if vs else "")
    save(fig, out / f"{fn}.png")


def main() -> None:
    ap = argparse.ArgumentParser()
    add_selection_args(ap)
    ap.add_argument("--player", nargs="+", help="un ou plusieurs joueurs (défaut : les joueurs de l'équipe)")
    ap.add_argument("--vs", help="joueur à superposer sur la fiche")
    a = ap.parse_args()
    by_map, label, out = select_demos(a)
    if not by_map:
        print("Aucune démo ne correspond.")
        return
    from wp_model import load_model
    model = load_model()
    dirs = [d for ds in by_map.values() for d in ds]
    pr = []
    for i, d in enumerate(dirs, 1):
        print(f"[{i}/{len(dirs)}] {d.name}")
        pr.append(player_rounds(d, model))
    pr = pd.concat(pr, ignore_index=True)

    p = profile(pr)
    pool = p[p["rounds"] >= MIN_ROUNDS]
    if len(pool) < 5:  # petite sélection (un seul match) : tout le monde sert de base
        pool = p
    pc = percentiles(p, pool)
    pc.attrs["pool"] = list(pool.index)
    p.join(pc.add_suffix("_pct")).sort_values("rounds", ascending=False).to_csv(out / "joueurs.csv")

    lookup = {n.lower(): n for n in p.index}
    if a.player:
        players = [lookup[x.lower()] for x in a.player if x.lower() in lookup]
    else:
        ours = p[is_team(p["team"])].sort_values("rounds", ascending=False)
        players = list(ours.index[:5])
    vs = lookup.get(a.vs.lower()) if a.vs else None
    for name in players:
        card(name, p, pc, pr, by_map, label, out, vs=vs)


if __name__ == "__main__":
    main()

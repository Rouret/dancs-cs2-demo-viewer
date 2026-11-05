"""Rounds lâchés : Vitality avait la main (probabilité de victoire >= 70 %) et a perdu le round.

Pour chaque round, le modèle de probabilité de victoire (wp_model.py) donne une courbe seconde par seconde.
Un round est « lâché » si la courbe de Vitality est montée au-dessus du seuil et que le round est perdu.
Pour chacun, on retrouve ce qui a fait chuter la probabilité après le pic : morts (avec leur contexte),
bombe posée par l'adversaire, ou simplement le temps qui passe.

Comparaison : les mêmes rounds lâchés, mesurés pour les adversaires dans les mêmes matchs.
Aucune règle de map : seul l'état du round (vivants, équipement, PV, temps, bombe) est utilisé.

Usage :  python scripts/throws.py dust2
         python scripts/throws.py dust2 --seuil 0.8
Sorties : output/<map>/rounds_laches.txt / .csv / .png
"""
import argparse
import warnings

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy.stats import fisher_exact

from common import OUTPUT, TEAM, demos_for, in_round, is_team, load, map_name, rounds
from duels import ISOLATED, duel_table
from wp_model import add_context, load_model, p_t_win, plants, team_state

warnings.filterwarnings("ignore", category=FutureWarning)
TICKRATE = 64
REASONS = {"t_killed": "T éliminés", "ct_killed": "CT éliminés", "bomb_exploded": "bombe explosée",
           "bomb_defused": "bombe désamorcée", "time_ran_out": "temps écoulé"}


def analyse_demo(d, model):
    rs = rounds(d)
    pl = plants(d, rs)
    t = in_round(load(d, "ticks"), rs)
    st = add_context(team_state(t[t["is_alive"].astype(bool)]), rs, pl)
    st["p_t"] = p_t_win(model, st)
    st = st.merge(rs[["round", "side"]], on="round")
    st["wp"] = np.where(st["side"] == "T", st["p_t"], 1 - st["p_t"])  # proba de victoire de Vitality
    st["vit_alive"] = np.where(st["side"] == "T", st["t_alive"], st["ct_alive"])
    st["opp_alive"] = np.where(st["side"] == "T", st["ct_alive"], st["t_alive"])

    re_ = load(d, "round_end")[["tick", "reason"]].rename(columns={"tick": "end_tick"})
    rs = rs.merge(re_, on="end_tick", how="left")
    duels = duel_table(d, model)
    duels["demo"] = d.name
    opp = t.loc[~is_team(t["team_clan_name"]), "team_clan_name"].mode().iat[0]
    eq = (t[t["time"].between(4, 6) & t["is_alive"].astype(bool)].groupby(["round", "team_num"])["current_equip_value"]
          .sum().unstack(fill_value=0).rename(columns={2: "t_buy", 3: "ct_buy"}).reset_index())
    rs = rs.merge(eq, on="round", how="left")
    rs["opponent"], rs["demo"] = opp, d.name
    st["demo"] = d.name
    pl = pl.merge(rs[["round", "start_tick"]], on="round")
    pl["plant_time"] = (pl["plant_tick"] - pl["start_tick"]) / TICKRATE
    pl["demo"] = d.name
    return rs, st, duels, pl


def jump(curve, tick, final):
    """Variation de la courbe de Vitality au moment d'un événement (dernière valeur avant -> première après).
    S'il n'y a plus de mesure après (l'événement termine le round), on prend le résultat final (0 ou 1)."""
    before = curve[curve["tick"] < tick]["wp"]
    after = curve[curve["tick"] > tick]["wp"]
    if before.empty:
        return 0.0
    return float((after.iat[0] if len(after) else final) - before.iat[-1])


def events_after(r, curve, duels, pl, start="peak_tick"):
    """Ce qui s'est passé après un instant (pic ou prise de main), avec la variation de proba de Vitality."""
    ev = []
    for _, k in duels[(duels["round"] == r["round"]) & (duels["tick"] > r[start])].iterrows():
        vit_side = r["side"]
        loser_is_t = not k["t_won"]
        vit_died = (vit_side == "T") == loser_is_t
        s = "t" if loser_is_t else "ct"
        o = "ct" if s == "t" else "t"
        vs, os_ = ("t", "ct") if vit_side == "T" else ("ct", "t")
        ev.append({
            "time": k["time"], "kind": "mort" if vit_died else "kill",
            "delta": jump(curve, k["tick"], float(r["won"])),
            "who": k[f"{s}_name"], "where": k[f"{s}_place"], "by": k[f"{o}_name"], "by_where": k[f"{o}_place"],
            "state": f"{int(k[f'{vs}_alive'])}v{int(k[f'{os_}_alive'])}",
            "traded": bool(k["traded"]), "mate_dist": k["mate_dist"], "planted": bool(k["planted"]),
        })
    p = pl[(pl["round"] == r["round"])]
    if len(p) and p["plant_tick"].iat[0] > r[start]:
        ev.append({"time": p["plant_time"].iat[0], "kind": "plant",
                   "delta": jump(curve, p["plant_tick"].iat[0], float(r["won"])), "who": "", "where": "", "by": "",
                   "by_where": "", "state": "", "traded": False, "mate_dist": np.nan, "planted": True})
    return sorted(ev, key=lambda e: e["time"])


def fmt_event(e) -> str:
    if e["kind"] == "plant":
        return f"    {e['time']:5.0f}s  bombe posée {e['delta'] * 100:+5.0f} pts"
    if e["kind"] == "kill":
        return f"    {e['time']:5.0f}s  {e['state']}  kill sur {e['who']} ({e['where']}) {e['delta'] * 100:+5.0f} pts"
    tags = ["échangé" if e["traded"] else "NON échangé"]
    if np.isnan(e["mate_dist"]):
        tags.append("dernier en vie")
    elif e["mate_dist"] > ISOLATED:
        tags.append(f"isolé ({e['mate_dist']:.0f} u)")
    if e["planted"]:
        tags.append("après plant")
    return (f"    {e['time']:5.0f}s  {e['state']}  ✝ {e['who']} ({e['where']}) tué par {e['by']} ({e['by_where']})"
            f" {e['delta'] * 100:+5.0f} pts  [{', '.join(tags)}]")


def load_all(dirs, seuil=0.70):
    """Rounds (avec pic de proba de Vitality et prise de main), courbes, duels et plants des maps données.
    Prise de main = PREMIER instant où la proba de Vitality atteint le seuil : c'est le moment de
    référence pour comparer rounds lâchés et convertis (le pic d'un round gagné est à la fin, inutilisable)."""
    model = load_model()
    parts = [analyse_demo(d, model) for d in dirs]
    rs = pd.concat([p[0] for p in parts], ignore_index=True).dropna(subset=["winner"])
    st = pd.concat([p[1] for p in parts], ignore_index=True)
    duels = pd.concat([p[2] for p in parts], ignore_index=True)
    pl = pd.concat([p[3] for p in parts], ignore_index=True)
    g = st.groupby(["demo", "round"])
    peak = st.loc[g["wp"].idxmax(), ["demo", "round", "tick", "time", "wp", "vit_alive", "opp_alive"]]
    peak.columns = ["demo", "round", "peak_tick", "peak_time", "peak", "peak_vit", "peak_opp"]
    low = g["wp"].min().rename("low").reset_index()
    rs = rs.merge(peak, on=["demo", "round"]).merge(low, on=["demo", "round"])
    first = st[st["wp"] >= seuil].sort_values("tick").groupby(["demo", "round"]).head(1)
    first = first[["demo", "round", "tick", "time", "vit_alive", "opp_alive"]]
    first.columns = ["demo", "round", "hand_tick", "hand_time", "hand_vit", "hand_opp"]
    rs = rs.merge(first, on=["demo", "round"], how="left")
    return rs, st, duels, pl


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("map")
    ap.add_argument("--seuil", type=float, default=0.70)
    a = ap.parse_args()

    dirs = demos_for(a.map)
    m = map_name(dirs[0])
    rs, st, duels, pl = load_all(dirs, a.seuil)

    thrown = rs[(rs["peak"] >= a.seuil) & ~rs["won"]].sort_values("peak", ascending=False)
    opp_thrown = rs[(rs["low"] <= 1 - a.seuil) & rs["won"]]   # l'adversaire avait la main et a perdu
    had_hand = rs[rs["peak"] >= a.seuil]
    opp_hand = rs[rs["low"] <= 1 - a.seuil]

    lines = [f"{m} – rounds lâchés (proba de victoire >= {a.seuil:.0%} puis round perdu)",
             f"{len(rs)} rounds, {len(dirs)} maps\n",
             f"{TEAM} : avait la main dans {len(had_hand)} rounds, en a perdu {len(thrown)} "
             f"({len(thrown) / max(len(had_hand), 1):.0%})",
             f"Adversaires : avaient la main dans {len(opp_hand)} rounds, en ont perdu {len(opp_thrown)} "
             f"({len(opp_thrown) / max(len(opp_hand), 1):.0%})"]
    for side in ("T", "CT"):
        h, th = had_hand[had_hand["side"] == side], thrown[thrown["side"] == side]
        lines.append(f"  {TEAM} côté {side} : {len(th)} lâchés sur {len(h)} ({len(th) / max(len(h), 1):.0%})")
    lines.append("")

    all_events, rows, detail = [], [], []
    for _, r in had_hand.sort_values("peak", ascending=False).iterrows():
        curve = st[(st["demo"] == r["demo"]) & (st["round"] == r["round"])].sort_values("tick")
        dk, pk = duels[duels["demo"] == r["demo"]], pl[pl["demo"] == r["demo"]]
        ev = events_after(r, curve, dk, pk)                          # affichage : depuis le pic
        morts = [e for e in events_after(r, curve, dk, pk, start="hand_tick") if e["kind"] == "mort"]
        worst = min(morts, key=lambda e: e["delta"]) if morts else None
        for e in morts:
            all_events.append({**e, "demo": r["demo"], "round": r["round"], "side": r["side"],
                               "thrown": not r["won"], "decisive": e is worst})
        if r["won"]:
            continue
        detail.append(f"vs {r['opponent']} – round {r['round'] + 1} – côté {r['side']} – "
                      f"pic {r['peak']:.0%} à {r['peak_time']:.0f}s ({int(r['peak_vit'])}v{int(r['peak_opp'])}) – "
                      f"fin : {REASONS.get(r['reason'], r['reason'])}"
                      + ("  [avantage économique dès le départ]" if r["peak_time"] < 5 else ""))
        detail += [fmt_event(e) for e in ev] + [""]
        rows.append({"demo": r["demo"], "opponent": r["opponent"], "round": r["round"] + 1, "side": r["side"],
                     "peak": r["peak"], "peak_time": r["peak_time"], "reason": r["reason"],
                     "worst": fmt_event(worst).strip() if worst else ""})

    if all_events:
        de = pd.DataFrame(all_events)
        de["isolated"] = de["mate_dist"].fillna(np.inf) > ISOLATED
        de["last_alive"] = de["mate_dist"].isna()
        lines.append("MORTS DE VITALITY APRÈS LA PRISE DE MAIN (1er passage à 70 %) : rounds lâchés vs rounds convertis")
        lines.append(f"  {'':34}{'lâchés':>10}{'convertis':>11}   confiance que l'écart est réel")
        lines.append("  (sans les morts de « dernier en vie » : personne ne peut les échanger, et ils sont forcément seuls)")
        tw, cw = de[de["thrown"] & ~de["last_alive"]], de[~de["thrown"] & ~de["last_alive"]]
        for label, col in (("non échangées", "untraded"), ("isolées (> 800 u)", "isolated"),
                           ("après plant", "planted")):
            if col == "untraded":
                a1, a2 = (~tw["traded"]).sum(), (~cw["traded"]).sum()
            else:
                a1, a2 = tw[col].sum(), cw[col].sum()
            _, p = fisher_exact([[a1, len(tw) - a1], [a2, len(cw) - a2]], alternative="greater")
            lines.append(f"  {label:<34}{a1 / max(len(tw), 1):10.0%}{a2 / max(len(cw), 1):11.0%}   {1 - p:.0%}")
        lines.append(f"  {'morts par round':<34}{len(tw) / max(len(thrown), 1):10.1f}"
                     f"{len(cw) / max(len(had_hand) - len(thrown), 1):11.1f}")
        a1, a2 = int(thrown["side"].eq("CT").sum()), int(had_hand["side"].eq("CT").sum())
        b1, b2 = len(thrown) - a1, len(had_hand) - a2
        _, p = fisher_exact([[a1, a2 - a1], [b1, b2 - b1]], alternative="greater")
        lines.append(f"\n  CT lâche plus que T : {a1}/{a2} contre {b1}/{b2} – confiance que l'écart est réel {1 - p:.0%}")

        dec = de[de["decisive"] & de["thrown"]]
        lines.append("\n  Mort la plus coûteuse de chaque round lâché, par joueur "
                     "(entre parenthèses : part de ce joueur dans toutes les morts après le pic, rounds convertis)")
        share_c = cw["who"].value_counts(normalize=True)
        lines.append("    " + ", ".join(f"{k} {v} ({share_c.get(k, 0):.0%})" for k, v in dec["who"].value_counts().items()))
        lines.append("  Rapport de force à ce moment : "
                     + ", ".join(f"{k} ({v})" for k, v in dec["state"].value_counts().items()))
        lines.append("  Fin des rounds lâchés : " + ", ".join(
            f"{REASONS.get(k, k)} {v}" for k, v in thrown["reason"].value_counts().items()))
    lines += ["", "DÉTAIL DES ROUNDS LÂCHÉS (du plus gros avantage au plus petit)", ""] + detail

    text = "\n".join(lines)
    print(text)
    out_dir = OUTPUT / m.removeprefix("de_")
    out_dir.mkdir(parents=True, exist_ok=True)
    base = out_dir / "rounds_laches"
    base.with_suffix(".txt").write_text(text, encoding="utf-8")
    pd.DataFrame(rows).to_csv(base.with_suffix(".csv"), index=False)
    draw(thrown, st, duels, base, a.seuil, m)
    print(f"-> {base}.txt / .csv / .png")


def draw(thrown, st, duels, base, seuil, m):
    if thrown.empty:
        return
    n = len(thrown)
    cols = min(n, 4)
    rows = -(-n // cols)
    fig, axes = plt.subplots(rows, cols, figsize=(4.5 * cols, 2.8 * rows), squeeze=False)
    for ax, (_, r) in zip(axes.flat, thrown.iterrows()):
        c = st[(st["demo"] == r["demo"]) & (st["round"] == r["round"])].sort_values("tick")
        ax.plot(c["time"], c["wp"] * 100, color="black", lw=1.2)
        ax.axhline(seuil * 100, color="gray", lw=0.5, ls="--")
        k = duels[(duels["demo"] == r["demo"]) & (duels["round"] == r["round"])]
        vit_t = r["side"] == "T"
        died = k["t_won"] != vit_t  # Vitality a perdu le duel
        for mask, color, mk in ((died, "#e03030", "v"), (~died, "#2a9d3a", "^")):
            times = k.loc[mask, "time"]
            y = np.interp(times, c["time"], c["wp"] * 100)
            ax.scatter(times, y, c=color, marker=mk, s=28, zorder=3)
        ax.set_ylim(0, 100)
        ax.set_title(f"vs {r['opponent']} r{r['round'] + 1} ({r['side']})", fontsize=9)
        ax.tick_params(labelsize=7)
    for ax in list(axes.flat)[n:]:
        ax.axis("off")
    fig.suptitle(f"{m} – rounds lâchés par {TEAM} : probabilité de victoire (%) au fil du round (s)  "
                 f"▲ kill Vitality  ▼ mort Vitality", fontsize=10)
    fig.tight_layout(rect=(0, 0, 1, 0.97))
    fig.savefig(base.with_suffix(".png"), dpi=100)
    plt.close(fig)


if __name__ == "__main__":
    main()

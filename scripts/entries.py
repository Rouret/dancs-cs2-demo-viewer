"""Entries : le premier duel de chaque round (qui le gagne, où, avec quoi).

Usage :  python scripts/entries.py --match pro-league-season-24-vitality-vs-mouz --label finale_epl_mouz
         python scripts/entries.py --map dust2
Sorties (output/<label>/) : entries_<map>.png, entries.csv (la liste complète), entries.txt (résumé)
"""
import argparse

import pandas as pd

from common import (TEAM, add_selection_args, draw_radar, in_round, is_team, load, match_title, opponent, rounds,
                    save, select_demos, share_figure, to_pixel)

WON, LOST = "#4dff6a", "#ff4d4d"


def entries_of(d) -> pd.DataFrame:
    rs = rounds(d)
    k = in_round(load(d, "kills"), rs)
    k = k[k["attacker_team_clan_name"].notna() & (k["attacker_team_clan_name"] != k["user_team_clan_name"])]
    first = k.sort_values("tick").drop_duplicates("round").merge(rs[["round", "side", "won"]], on="round")
    ours = is_team(first["attacker_team_clan_name"])
    pick = lambda a, b: first[a].where(ours, first[b])  # colonne côté Vitality / côté adversaire
    return pd.DataFrame({
        "demo": d.name, "opponent": opponent(d), "round": first["round"] + 1, "side": first["side"],
        "time": first["time"].round(1), "entry_won": ours.values,
        "player": pick("attacker_name", "user_name"), "opp_player": pick("user_name", "attacker_name"),
        "place": pick("attacker_last_place_name", "user_last_place_name"),
        "X": pick("attacker_X", "user_X"), "Y": pick("attacker_Y", "user_Y"),
        "opp_X": pick("user_X", "attacker_X"), "opp_Y": pick("user_Y", "attacker_Y"),
        "weapon": first["weapon"], "round_won": first["won"],
    })


def pct(a, b):
    return f"{a}/{b} ({a / b:.0%})" if b else "0/0"


def draw(m, e, dirs, out) -> None:
    fig, axes = share_figure(2, match_title(m, dirs))
    for ax, side in zip(axes, ["T", "CT"]):
        s = e[e["side"] == side]
        draw_radar(ax, m, side_title(s, side))
        ax.title.set_fontsize(11)
        px, py = to_pixel(m, s["X"], s["Y"])
        ox, oy = to_pixel(m, s["opp_X"], s["opp_Y"])
        for x0, y0, x1, y1, won in zip(px, py, ox, oy, s["entry_won"]):
            ax.plot([x0, x1], [y0, y1], color=WON if won else LOST, lw=1, alpha=0.45)
        ax.scatter(ox, oy, s=18, facecolors="none", edgecolors="#cccccc", linewidths=0.8)
        ax.scatter(px[s["entry_won"]], py[s["entry_won"]], s=60, c=WON, edgecolors="black", lw=0.6,
                   label="entry gagnée", zorder=3)
        ax.scatter(px[~s["entry_won"]], py[~s["entry_won"]], s=70, c=LOST, marker="X", edgecolors="black",
                   lw=0.6, label="entry perdue", zorder=3)
    save(fig, out / f"entries_{m}.png")


def side_title(s: pd.DataFrame, side: str) -> str:
    """Côté T : Vitality fait l'entry. Côté CT : c'est l'adversaire qui entre, Vitality fait la contre-entry.
    Dans les deux cas : % de rounds gagnés selon qui remporte le premier duel."""
    ws, ls = s[s["entry_won"]], s[~s["entry_won"]]
    rw = lambda x: pct(int(x["round_won"].sum()), len(x))
    if side == "T":
        return (f"Côté T · entries gagnées {pct(len(ws), len(s))}\n"
                f"rounds gagnés : {rw(ws)} si l'entry passe, {rw(ls)} si elle meurt")
    return (f"Côté CT · contre-entries gagnées {pct(len(ws), len(s))}\n"
            f"rounds gagnés : {rw(ws)} si {TEAM} tue l'entry, {rw(ls)} si l'entry tue")


def summary(e: pd.DataFrame) -> str:
    lines = ["\nConversion du premier duel"] + [
        "  " + side_title(e[e["side"] == sd], sd).replace("\n", "\n  ") for sd in ["T", "CT"]]
    for title, keys in [("Par joueur", ["player"]), ("Par côté", ["side"]), ("Par zone (position du joueur)", ["side", "place"])]:
        g = e.groupby(keys)["entry_won"].agg(["sum", "count"]).sort_values("count", ascending=False)
        lines.append(f"\n{title}")
        for k, r in g.iterrows():
            k = " / ".join(k) if isinstance(k, tuple) else k
            lines.append(f"  {k:<28} {pct(int(r['sum']), int(r['count']))}")
    lines.append("\nListe")
    for _, r in e.iterrows():
        lines.append(f"  {r['demo'][-20:]:<20} r{r['round']:<3} {r['side']:<2} {r['time']:>5.1f}s  "
                     f"{'GAGNÉE' if r['entry_won'] else 'perdue'}  {r['player']} vs {r['opp_player']} "
                     f"({r['place']}, {r['weapon']})")
    return "\n".join(lines)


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
        e = pd.concat([entries_of(d) for d in dirs], ignore_index=True)
        allx.append(e)
        draw(m, e, dirs, out)
    e = pd.concat(allx, ignore_index=True)
    e.to_csv(out / "entries.csv", index=False)
    txt = f"Entries {TEAM} – {label} – {pct(int(e['entry_won'].sum()), len(e))} gagnées\n" + summary(e)
    (out / "entries.txt").write_text(txt, encoding="utf-8")
    print(txt.split("\nListe")[0])


if __name__ == "__main__":
    main()

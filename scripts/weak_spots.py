"""Points faibles : où et à quel moment du round l'équipe perd ses duels.

Usage :  python scripts/weak_spots.py dust2
         python scripts/weak_spots.py dust2 --side CT --min 10
Sorties : output/weak_spots_<map>[_<side>].csv et opening_duels_<map>[_<side>].csv

--min = nombre minimum de duels dans une case pour l'afficher (en dessous, c'est du bruit).
"""
import argparse

import pandas as pd

from common import OUTPUT, demos_for, is_team, load, map_name, rounds, with_round

BINS = [0, 15, 30, 45, 60, 90, 1000]
LABELS = ["0-15s", "15-30s", "30-45s", "45-60s", "60-90s", "90s+"]


def all_kills(dirs):
    out = []
    for d in dirs:
        rs = rounds(d)
        k = with_round(load(d, "kills"), rs).merge(rs[["round", "side"]], on="round", how="left")
        k["demo"] = d.name
        out.append(k)
    k = pd.concat(out, ignore_index=True)
    k = k[(k["attacker_team_clan_name"] != k["user_team_clan_name"]) & (k["time"] >= 0)]
    k["bin"] = pd.cut(k["time"], BINS, labels=LABELS, right=False)
    k["we_won"] = is_team(k["attacker_team_clan_name"])
    # position de NOTRE joueur dans le duel (tueur si on gagne, victime si on perd)
    k["place"] = k["attacker_last_place_name"].where(k["we_won"], k["user_last_place_name"])
    return k[k["we_won"] | is_team(k["user_team_clan_name"])]


def table(df, keys, min_n):
    t = df.groupby(keys, observed=True)["we_won"].agg(duels="size", gagnes="sum").reset_index()
    t["perdus"] = t["duels"] - t["gagnes"]
    t["%gagnes"] = (t["gagnes"] / t["duels"] * 100).round(0)
    return t[t["duels"] >= min_n].sort_values(["%gagnes", "duels"], ascending=[True, False])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("map")
    ap.add_argument("--side", choices=["T", "CT"])
    ap.add_argument("--min", type=int, default=8)
    a = ap.parse_args()

    dirs = demos_for(a.map)
    if not dirs:
        print("Aucune démo parsée pour cette map.")
        return
    m = map_name(dirs[0])
    k = all_kills(dirs)
    if a.side:
        k = k[k["side"] == a.side]

    zones = table(k, ["place", "bin"], a.min)
    first = k.sort_values("tick").groupby(["demo", "round"]).head(1)
    opening = table(first, ["place"], max(3, a.min // 2))

    pd.set_option("display.width", 200)
    print(f"\n{m}{' côté ' + a.side if a.side else ''} – {len(dirs)} maps, {len(k)} duels")
    print(f"\nPire zones × moment du round (min {a.min} duels) :")
    print(zones.head(15).to_string(index=False))
    print("\nDuels d'ouverture (premier kill du round) par zone :")
    print(opening.head(15).to_string(index=False))

    OUTPUT.mkdir(exist_ok=True)
    side = f"_{a.side}" if a.side else ""
    zones.to_csv(OUTPUT / f"weak_spots_{m}{side}.csv", index=False)
    opening.to_csv(OUTPUT / f"opening_duels_{m}{side}.csv", index=False)


if __name__ == "__main__":
    main()

"""Le repli sur les callouts Valve (ingest_strats.valve_places) retrouve-t-il le vrai last_place_name ?

Évalué sur des démos de la map que l'index n'a pas vues (il n'en lit que 8).
Usage :  python scripts/test_valve_places.py [--map mirage]
"""
import argparse

import pandas as pd

from common import demos_for
from ingest_strats import zone_of


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--map", default="mirage")
    a = ap.parse_args()
    m = a.map if a.map.startswith("de_") else f"de_{a.map}"
    held_out = demos_for(m)[8:11]
    assert held_out, f"il faut plus de 8 démos parsées de {m}"
    t = pd.concat([pd.read_parquet(d / "ticks.parquet", columns=["X", "Y", "Z", "last_place_name", "is_alive"]).iloc[::64]
                   for d in held_out])
    t = t[t["is_alive"].fillna(False) & t["last_place_name"].fillna("").ne("")]
    pred = zone_of(None, t["X"].to_numpy(), t["Y"].to_numpy(), t["Z"].to_numpy(), m)
    ok = pred == t["last_place_name"].to_numpy()
    print(f"{m} : {ok.mean():.1%} de callouts retrouvés sur {len(t)} positions ({len(held_out)} démos non vues)")
    err = t[~ok].assign(pred=pred[~ok]).groupby(["last_place_name", "pred"]).size().sort_values(ascending=False)
    print(err.head(8).to_string())
    # plafond ~95 % même avec 30 démos : last_place_name garde le dernier callout traversé, flou aux frontières
    assert ok.mean() > 0.93


if __name__ == "__main__":
    main()

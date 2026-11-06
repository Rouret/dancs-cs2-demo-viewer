"""Crée un lot de rounds à labelliser dans data/labels.db (outil interne de dev, docs/strat-labelling.md §5).

Lot 1 : tirage aléatoire stratifié par équipe T et type d'achat T (allocation proportionnelle),
au plus --per-match rounds par match, dont --blind rounds aveugles (proposition masquée dans le viewer).
Les rounds déjà présents dans un lot sont exclus.

Usage :  python scripts/select_batch.py [--map de_mirage] [--size 150] [--blind 15] [--per-match 15] [--seed 1]
Prérequis : autolabel.py
"""
import argparse
import sqlite3
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from autolabel import DB, MODEL


def stratified(rounds: pd.DataFrame, size: int, per_match: int, rng: np.random.Generator) -> pd.DataFrame:
    """Ordre aléatoire dans chaque strate, puis entrelacement au prorata des strates, avec plafond par match."""
    r = rounds.assign(u=rng.random(len(rounds)))
    r["q"] = r.groupby(["t_team", "buy_t"])["u"].rank(method="first") / r.groupby(["t_team", "buy_t"])["u"].transform("size")
    r = r.sort_values(["q", "u"])
    taken = r.groupby("match_id").cumcount() < per_match
    return r[taken].head(size).drop(columns=["u", "q"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--map", default="de_mirage")
    ap.add_argument("--size", type=int, default=150)
    ap.add_argument("--blind", type=int, default=15)
    ap.add_argument("--per-match", type=int, default=15)
    ap.add_argument("--seed", type=int, default=1)
    a = ap.parse_args()

    con = sqlite3.connect(DB)
    rounds = pd.read_sql(
        "SELECT r.demo_id, r.freeze_end_tick, r.t_team, r.buy_t, d.match_id FROM rounds r JOIN demos d USING (demo_id) "
        "WHERE d.map = ? AND NOT EXISTS (SELECT 1 FROM batch_rounds b WHERE b.demo_id = r.demo_id "
        "AND b.freeze_end_tick = r.freeze_end_tick)", con, params=(a.map,))
    rng = np.random.default_rng(a.seed)
    pick = stratified(rounds, a.size, a.per_match, rng)
    assert pick.groupby("match_id").size().max() <= a.per_match and len(pick) == len(pick.drop_duplicates(["demo_id", "freeze_end_tick"]))
    blind = set(rng.choice(len(pick), size=min(a.blind, len(pick)), replace=False))

    tax = con.execute("SELECT MAX(version) FROM taxonomies").fetchone()[0]
    batch = (con.execute("SELECT MAX(batch_id) FROM batches").fetchone()[0] or 0) + 1
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    con.execute("INSERT INTO batches VALUES (?,?,?,?,?,?)",
                (batch, now, a.map, tax, MODEL, f"stratified-random(t_team,buy_t)+blind{a.blind},seed={a.seed}"))
    con.executemany("INSERT INTO batch_rounds VALUES (?,?,?,?,?)", [
        (batch, r.demo_id, int(r.freeze_end_tick), float(i), int(i in blind)) for i, r in enumerate(pick.itertuples())])
    con.commit()
    print(f"lot {batch} : {len(pick)} rounds ({len(blind)} aveugles), {pick['match_id'].nunique()} matchs, "
          f"{len(rounds)} rounds disponibles")
    print(pick.groupby("buy_t").size().to_dict())


if __name__ == "__main__":
    main()

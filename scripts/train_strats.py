"""Évaluation de l'apprentissage des strats T (voir docs/strat-labelling.md §5) : le modèle bat-il les règles ?

Pour chaque dimension jugée : un HistGradientBoostingClassifier sur des features par round (présence T par zone et
par fenêtre de 15 s, utilitaires, kills précoces, sorties des règles rules-v3), évalué en GroupKFold par match_id,
comparé aux règles seules sur les mêmes rounds. Ne sauvegarde aucun modèle : c'est un banc d'essai.

Usage :  python scripts/train_strats.py [--taxonomy 3]
Prérequis : autolabel.py (rules-v3) et des labels humains migrés dans la même taxonomie.
"""
import argparse
import json
import sqlite3

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import GroupKFold, cross_val_predict

from autolabel import DB, TICKRATE, Demo
from ingest_strats import load_zones
from migrate_labels import CURRENT
from parse_demos import OUT

DIMS = ["tempo", "executeType", "split", "fake", "lurk", "rotate"]
WINDOWS = [0, 15, 30, 45, 60, 75, 90, 200]  # bornes en secondes depuis la fin du freeze


def target(dim: str, value_json: str) -> str:
    v = json.loads(value_json)
    return (v["site"] if v else "none") if dim == "fake" else str(v)  # fake : on prédit le site, pas utilityHeavy


def round_features(dm: Demo, fe: int, end: int) -> dict:
    f = {}
    tr = dm.tracks[(dm.tracks["freeze_end_tick"] == fe) & dm.tracks["alive"] & (dm.tracks["side"] == "T")]
    w = pd.cut(tr["t"], WINDOWS, right=False, labels=False)
    occ = tr.groupby([w, tr["zone"]]).size() * 0.25  # T × secondes
    for (wi, z), s in occ.items():
        f[f"occ_{z}_w{int(wi)}"] = s
    f["zones_max_simult"] = tr.groupby("t")["zone"].nunique().max() if len(tr) else 0
    n = dm.nades[(dm.nades["tick"] >= fe) & (dm.nades["tick"] <= end)]
    nw = pd.cut((n["tick"] - fe) / TICKRATE, WINDOWS, right=False, labels=False)
    for (k, wi), c in n.groupby([n["kind"], nw]).size().items():
        f[f"nade_{k}_w{int(wi)}"] = c
    for (k, z), c in n.groupby(["kind", "zone"]).size().items():
        f[f"nade_{k}_{z}"] = c
    k = dm.kills[(dm.kills["tick"] >= fe) & (dm.kills["tick"] < fe + 20 * TICKRATE)]
    f["early_dead_T"] = int((k["user_team_num"] == 2).sum())
    f["early_dead_CT"] = int((k["user_team_num"] == 3).sum())
    return f


def rule_features(con, taxonomy: int) -> pd.DataFrame:
    """Sorties des règles (le modèle apprend ce qu'elles ratent) + leurs confiances."""
    a = pd.read_sql("SELECT demo_id, freeze_end_tick, dimension, value_json, auto_confidence FROM labels "
                    "WHERE source = 'auto' AND model_version = 'rules-v3' AND taxonomy_version = ?", con, params=(taxonomy,))
    rows = {}
    for r in a.itertuples():
        d = rows.setdefault((r.demo_id, r.freeze_end_tick), {})
        v = json.loads(r.value_json)
        if r.dimension == "engagement":
            d["eng_t"] = v["t"] if v["t"] is not None else np.nan
            d[f"eng_site={v['site']}"] = 1
        elif r.dimension == "mapControl":
            for z in v:
                d[f"control={z}"] = 1
        else:
            d[f"rule_{r.dimension}={target(r.dimension, r.value_json) if r.dimension in DIMS else v}"] = 1
            d[f"rule_{r.dimension}_conf"] = r.auto_confidence
    return pd.DataFrame.from_dict(rows, orient="index")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taxonomy", type=int, default=3)
    a = ap.parse_args()
    con = sqlite3.connect(DB)
    lab = pd.read_sql(CURRENT, con, params=(a.taxonomy,))
    skipped = set(lab[(lab["dimension"] == "skip") & (lab["value_json"] == "true")][["demo_id", "freeze_end_tick"]]
                  .itertuples(index=False, name=None))
    lab = lab[lab["dimension"].isin(DIMS) & ~lab[["demo_id", "freeze_end_tick"]].apply(tuple, axis=1).isin(skipped)]
    keys = lab[["demo_id", "freeze_end_tick"]].drop_duplicates()
    print(f"{len(keys)} rounds labellisés (taxonomie v{a.taxonomy}), {len(skipped)} skip")

    rounds = pd.read_parquet(OUT / "rounds.parquet").rename(columns={"demo_sha256": "demo_id"})
    rounds = rounds.merge(keys, on=["demo_id", "freeze_end_tick"])
    feats = {}
    for d, rr in rounds.groupby("demo_dir"):
        dm = Demo(OUT / d, load_zones(rr["map"].iat[0]), rr["map"].iat[0])
        for r in rr.itertuples():
            feats[(r.demo_id, r.freeze_end_tick)] = round_features(dm, r.freeze_end_tick, r.end_tick)
    X = pd.DataFrame.from_dict(feats, orient="index").join(rule_features(con, a.taxonomy)).fillna(0)
    X.loc[X["eng_t"] == 0, "eng_t"] = np.nan  # pas d'engagement : manquant, HGB le gère
    groups = rounds.set_index(["demo_id", "freeze_end_tick"]).loc[X.index, "match_id"].to_numpy()
    print(f"{X.shape[1]} features, {len(set(groups))} matchs\n")

    print(f"{'dimension':12} {'n':>4}  {'règles F1':>9} {'modèle F1':>9}  {'règles acc':>10} {'modèle acc':>10}  classes")
    for dim in DIMS:
        y = lab[lab["dimension"] == dim].set_index(["demo_id", "freeze_end_tick"])["value_json"].map(lambda v: target(dim, v))
        y = y[y.index.isin(X.index)]
        if y.nunique() < 2 or len(y) < 20:
            print(f"{dim:12} {len(y):>4}  pas assez de labels")
            continue
        Xd = X.loc[y.index]
        rule = Xd.filter(like=f"rule_{dim}=").idxmax(axis=1).str.split("=").str[1]
        g = groups[[X.index.get_loc(i) for i in y.index]]
        cv = GroupKFold(n_splits=min(5, len(set(g))))
        clf = HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, min_samples_leaf=5, random_state=0)
        pred = cross_val_predict(clf, Xd, y, groups=g, cv=cv)
        f1 = lambda p: f1_score(y, p, average="macro")
        print(f"{dim:12} {len(y):>4}  {f1(rule):9.2f} {f1(pred):9.2f}  {accuracy_score(y, rule):10.2f} "
              f"{accuracy_score(y, pred):10.2f}  {dict(y.value_counts())}")


if __name__ == "__main__":
    main()

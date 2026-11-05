"""Modèle de probabilité de victoire d'un round (win probability).

Appris sur TOUTES les démos parsées (toutes maps, toutes équipes) à partir de l'état du round seulement :
joueurs vivants, valeur d'équipement, points de vie, temps écoulé, bombe posée. Aucune information de map.
Il sert à mesurer ce que coûte une mort : probabilité de victoire juste avant - juste après.

Usage :  python scripts/wp_model.py      (ré-entraîne et affiche la qualité du modèle)
"""
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.model_selection import GroupKFold

from common import ROOT, demos_for, in_round, load, rounds

FEATURES = ["t_alive", "ct_alive", "t_equip", "ct_equip", "t_hp", "ct_hp", "time", "planted", "since_plant"]
MODEL_PATH = ROOT / "data" / "wp_model.joblib"
TICKRATE = 64


def plants(d, rs) -> pd.DataFrame:
    b = load(d, "bomb_planted")
    if b.empty:
        return pd.DataFrame(columns=["round", "plant_tick"])
    b = in_round(b, rs).sort_values("tick").groupby("round").head(1)
    return b[["round", "tick"]].rename(columns={"tick": "plant_tick"})


def team_state(alive: pd.DataFrame, keys=("round", "tick")) -> pd.DataFrame:
    """Joueurs vivants -> une ligne par instant : vivants / équipement / PV de chaque camp."""
    g = alive.groupby([*keys, "team_num"]).agg(alive=("steamid", "size"), equip=("current_equip_value", "sum"),
                                               hp=("health", "sum")).unstack("team_num", fill_value=0)
    out = pd.DataFrame(index=g.index)
    for metric in ("alive", "equip", "hp"):
        for num, side in ((2, "t"), (3, "ct")):
            out[f"{side}_{metric}"] = g[(metric, num)] if (metric, num) in g.columns else 0
    return out.reset_index()


def add_context(df: pd.DataFrame, rs: pd.DataFrame, pl: pd.DataFrame) -> pd.DataFrame:
    """Ajoute temps écoulé et état de la bombe à des lignes (round, tick)."""
    df = df.merge(rs[["round", "start_tick"]], on="round", how="left").merge(pl, on="round", how="left")
    df["time"] = (df["tick"] - df["start_tick"]) / TICKRATE
    df["planted"] = (df["tick"] >= df["plant_tick"]).fillna(False).astype(int)
    df["since_plant"] = np.where(df["planted"] == 1, (df["tick"] - df["plant_tick"]) / TICKRATE, 0)
    return df


def snapshots(d) -> pd.DataFrame:
    """Une photo de l'état du round par seconde, avec le vainqueur final du round."""
    rs = rounds(d)
    t = in_round(load(d, "ticks"), rs)
    t = t[(t["tick"] % TICKRATE == 0) & t["is_alive"].astype(bool)]
    s = add_context(team_state(t), rs, plants(d, rs))
    s = s.merge(rs[["round", "winner"]], on="round").dropna(subset=["winner"])
    s["t_won"] = (s["winner"] == "T").astype(int)
    s["demo"] = d.name
    return s


def train(verbose=True):
    data = pd.concat([snapshots(d) for d in demos_for()], ignore_index=True)
    X, y, groups = data[FEATURES], data["t_won"], data["demo"]
    # modèle volontairement simple : les photos d'un même round se ressemblent, un modèle trop libre
    # les apprend par cœur et devient trop sûr de lui
    make = lambda: HistGradientBoostingClassifier(max_iter=150, learning_rate=0.05, max_leaf_nodes=8,
                                                  min_samples_leaf=500, l2_regularization=1.0, random_state=0)
    if verbose:  # validation : on teste sur des maps jouées que le modèle n'a jamais vues
        p = np.zeros(len(y))
        for tr, te in GroupKFold(5).split(X, y, groups):
            p[te] = make().fit(X.iloc[tr], y.iloc[tr]).predict_proba(X.iloc[te])[:, 1]
        base = np.full(len(y), y.mean())
        print(f"{len(data)} instants, {groups.nunique()} maps jouées")
        print(f"AUC {roc_auc_score(y, p):.3f} | log loss {log_loss(y, p):.3f} (sans modèle : {log_loss(y, base):.3f})"
              f" | Brier {brier_score_loss(y, p):.3f} (sans modèle : {brier_score_loss(y, base):.3f})")
        bins = pd.cut(p, np.linspace(0, 1, 6))
        cal = pd.DataFrame({"prédit": p, "réel": y}).groupby(bins, observed=True).mean()
        print("Calibration (prédit vs réellement gagné) :\n" + cal.round(2).to_string())
    model = make().fit(X, y)
    joblib.dump(model, MODEL_PATH)
    return model


def load_model():
    return joblib.load(MODEL_PATH) if MODEL_PATH.exists() else train(verbose=False)


def p_t_win(model, df: pd.DataFrame) -> np.ndarray:
    return model.predict_proba(df[FEATURES])[:, 1]


if __name__ == "__main__":
    train()

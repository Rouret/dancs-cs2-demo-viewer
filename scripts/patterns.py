"""Découverte de patterns de rounds, sans aucune connaissance de la map.

Principe (purement mathématique) :
  1. Chaque round de l'équipe devient une suite de « cartes de densité » : où étaient ses joueurs vivants
     pendant 7 tranches de temps de 0 à 115 s, plus où sont tombées ses smokes et ses molotovs.
     La grille est calculée à partir des coordonnées brutes des démos (boîte englobante des données),
     sans callouts, sans sites, sans zones dessinées à la main.
  2. Ces cartes sont légèrement floutées (deux positions proches doivent compter comme proches),
     mises bout à bout en un vecteur, puis chaque bloc est mis à la même échelle pour qu'aucun ne domine.
  3. PCA : on compresse en 5 dimensions (les 5 grandes façons dont les rounds diffèrent entre eux).
  4. HDBSCAN : regroupe les rounds qui se ressemblent. Il choisit lui-même le nombre de groupes et
     laisse de côté les rounds qui ne ressemblent à rien d'autre (« hors pattern »).
  5. Sous-patterns : un groupe trop gros est re-analysé seul (nouvelle PCA sur ses seuls rounds),
     ce qui fait ressortir ce qui différencie les rounds À L'INTÉRIEUR de ce groupe.
  6. Fiabilité : on refait tout 30 fois sur 80 % des rounds tirés au hasard ; la fiabilité d'un pattern
     est la fréquence à laquelle ses rounds se retrouvent ensemble.

Seule connaissance du jeu utilisée : le type d'achat (pistol / eco / force / full), pour ne pas comparer
un eco à un full buy. Les noms de zones et le radar ne servent qu'à l'AFFICHAGE des résultats.
Plants, kills d'ouverture, victoire : mesurés APRÈS coup pour décrire chaque pattern, jamais utilisés
pour former les groupes.

Usage :  python scripts/patterns.py dust2 --side T
         python scripts/patterns.py dust2 --side T --buy all --min-size 5
Sorties : output/<map>/patterns_<side>_<buy>.txt / .csv / .png / _carte.png
"""
import argparse
import string
import warnings

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from scipy.ndimage import gaussian_filter
from sklearn.cluster import HDBSCAN
from sklearn.decomposition import PCA
from sklearn.manifold import TSNE

from common import OUTPUT, RADARS, RADARS_DIR, TEAM, demos_for, is_team, load, map_name, rounds, to_pixel, with_round

warnings.filterwarnings("ignore", category=FutureWarning)

# secondes après la fin du freeze time ; jusqu'à 115 s car les rounds lents se décident après 60 s
WINDOWS = [(0, 10), (10, 20), (20, 30), (30, 45), (45, 60), (60, 80), (80, 115)]
SAMPLES_PER_S = 4      # parse_demos garde une position tous les 16 ticks (64 ticks/s)
GRID = 24              # la map est découpée en 24 x 24 cases (taille déduite des données)
DIMS = 5               # dimensions gardées après PCA
# WINDOWS / GRID / DIMS choisis par balayage sur Dust2 T full buy (80 rounds) : meilleure fiabilité
# moyenne des patterns (68 %) quand on refait l'analyse sur 80 % des rounds tirés au hasard.
SIGMA = 1.0            # flou gaussien, en cases
GRENADES = {"smokes": "smoke", "molotovs": "molotov"}
SPLIT_SHARE = 0.25     # un pattern qui contient plus de 25 % des rounds est re-découpé
BOOTSTRAP = 30
NOISE = "-"

# Type d'achat : valeur totale de l'équipement de l'équipe 5 s après le début du round.
ECO_MAX, FULL_MIN = 6000, 18000
PISTOL_ROUNDS = {0, 12}  # MR12


def buy_type(rnd: int, value: float) -> str:
    if rnd in PISTOL_ROUNDS:
        return "pistol"
    if value < ECO_MAX:
        return "eco"
    return "full" if value >= FULL_MIN else "force"


# ---------------------------------------------------------------- données

def in_round(df, rs):
    """Rattache des événements à leur round et ne garde que ceux entre le début et la fin du round."""
    df = with_round(df, rs).merge(rs[["round", "end_tick"]], on="round", how="left")
    return df[(df["time"] >= 0) & (df["tick"] <= df["end_tick"].fillna(np.inf))]


def collect(dirs):
    """Pour chaque map jouée : table des rounds, positions de l'équipe, grenades de l'équipe."""
    infos, positions, nades = [], [], []
    for d in dirs:
        rs = rounds(d)
        t = in_round(load(d, "ticks"), rs)
        ours = is_team(t["team_clan_name"])

        eq = (t[ours & t["time"].between(4, 6)].groupby(["round", "steamid"])["current_equip_value"].max()
              .groupby("round").sum().rename("equip"))
        rs = rs.merge(eq.reset_index(), on="round", how="left")
        rs["buy"] = [buy_type(r, v) for r, v in zip(rs["round"], rs["equip"].fillna(0))]
        rs["opponent"] = t.loc[~ours, "team_clan_name"].mode().iat[0]
        rs = rs.merge(outcomes(d, rs), on="round", how="left")
        infos.append(rs)

        p = t[ours & t["is_alive"].astype(bool)][["round", "time", "X", "Y", "last_place_name"]].copy()
        p["demo"] = d.name
        positions.append(p)

        for name, kind in GRENADES.items():
            g = load(d, name)
            if g.empty:
                continue
            g = g[is_team(g["user_team_clan_name"])]  # user_ = le lanceur
            if g.empty:
                continue
            g = in_round(g, rs)
            g = g[g["time"] <= WINDOWS[-1][1]]
            nades.append(pd.DataFrame({"demo": d.name, "round": g["round"], "time": g["time"],
                                       "X": g["x"], "Y": g["y"], "kind": kind}))
    return (pd.concat(infos, ignore_index=True), pd.concat(positions, ignore_index=True),
            pd.concat(nades, ignore_index=True) if nades else pd.DataFrame(columns=["demo", "round", "X", "Y", "kind"]))


def outcomes(d, rs) -> pd.DataFrame:
    """Ce qui s'est passé dans chaque round (descriptif uniquement) : plant de l'équipe, premier kill."""
    out = rs[["round"]].copy()
    k = load(d, "kills")
    k = k[k["attacker_team_clan_name"].notna() & (k["attacker_team_clan_name"] != k["user_team_clan_name"])]
    if len(k):
        first = in_round(k, rs).sort_values("tick").groupby("round").head(1)
        out = out.merge(pd.DataFrame({"round": first["round"], "open_time": first["time"],
                                      "open_won": is_team(first["attacker_team_clan_name"])}),
                        on="round", how="left")
    b = load(d, "bomb_planted")
    b = b[is_team(b["user_team_clan_name"])] if len(b) else b
    if len(b):
        b = in_round(b, rs).groupby("round").head(1)
        out = out.merge(pd.DataFrame({"round": b["round"], "plant_time": b["time"],
                                      "plant_X": b["user_X"], "plant_Y": b["user_Y"]}), on="round", how="left")
    for c in ["open_time", "open_won", "plant_time", "plant_X", "plant_Y"]:
        if c not in out:
            out[c] = np.nan
    return out


def features(keys, pos, nades, bounds):
    """Un vecteur par round : densités de présence par fenêtre de temps + impacts de grenades."""
    (x0, x1), (y0, y1) = bounds

    def density(df, weight=1.0):
        h, _, _ = np.histogram2d(df["Y"], df["X"], bins=GRID, range=[[y0, y1], [x0, x1]])
        return gaussian_filter(h * weight, SIGMA).ravel()

    pos_g = dict(tuple(pos.groupby(["demo", "round"])))
    nade_g = dict(tuple(nades.groupby(["demo", "round", "kind"]))) if len(nades) else {}
    empty = pos.iloc[:0]
    blocks = []
    for a, b in WINDOWS:  # nombre moyen de joueurs par case pendant la fenêtre
        n = (b - a) * SAMPLES_PER_S
        rows = []
        for k in keys:
            df = pos_g.get(k, empty)
            rows.append(density(df[(df["time"] >= a) & (df["time"] < b)], 1 / n))
        blocks.append(np.array(rows))
    for kind in GRENADES.values():
        blocks.append(np.array([density(nade_g.get((*k, kind), empty)) for k in keys]))

    # chaque bloc ramené à la même variance totale : aucune fenêtre / grenade ne domine les autres
    scaled = []
    for B in blocks:
        v = B.var(axis=0).sum()
        if v > 0:
            scaled.append(B / np.sqrt(v))
    X = np.hstack(scaled)
    return X[:, X.var(axis=0) > 0]


# ---------------------------------------------------------------- regroupement

def cluster(X, min_size) -> np.ndarray:
    """PCA puis HDBSCAN. Renvoie un numéro de groupe par round (-1 = hors pattern), 0 = le plus gros."""
    if len(X) < 2 * min_size:
        return np.full(len(X), -1)
    Z = PCA(n_components=min(DIMS, len(X) - 1), random_state=0).fit_transform(X)
    lab = HDBSCAN(min_cluster_size=min_size, min_samples=1, copy=True).fit_predict(Z)
    order = pd.Series(lab[lab >= 0]).value_counts().index
    remap = {old: new for new, old in enumerate(order)} | {-1: -1}
    return np.array([remap[l] for l in lab])


def assign(X, min_size) -> np.ndarray:
    """Patterns sur deux niveaux : '1', '2'... puis '1a', '1b'... pour un gros pattern re-découpé."""
    top = cluster(X, min_size)
    labels = np.array([NOISE if l < 0 else str(l + 1) for l in top], dtype=object)
    for l in range(top.max() + 1):
        idx = np.where(top == l)[0]
        if len(idx) <= SPLIT_SHARE * len(X):
            continue
        sub = cluster(X[idx], min_size)
        if sub.max() < 1:  # moins de 2 sous-patterns : pas de découpage utile
            continue
        for i, s in zip(idx, sub):
            labels[i] = f"{l + 1}{string.ascii_lowercase[s]}" if s >= 0 else f"{l + 1}~"  # ~ = reste du groupe
    return labels


def reliability(X, labels, min_size) -> dict:
    """Pour chaque pattern : fréquence à laquelle deux de ses rounds restent ensemble quand on refait
    l'analyse sur 80 % des rounds tirés au hasard (1 = toujours, 0 = jamais)."""
    rng = np.random.default_rng(0)
    n = len(X)
    together = np.zeros((n, n))
    seen = np.zeros((n, n))
    for _ in range(BOOTSTRAP):
        idx = np.sort(rng.choice(n, int(0.8 * n), replace=False))
        lab = assign(X[idx], min_size)
        same = (lab[:, None] == lab[None, :]) & (lab[:, None] != NOISE)
        together[np.ix_(idx, idx)] += same
        seen[np.ix_(idx, idx)] += 1
    co = np.divide(together, seen, out=np.zeros_like(together), where=seen > 0)
    res = {}
    for p in set(labels) - {NOISE}:
        m = np.where(labels == p)[0]
        pairs = co[np.ix_(m, m)][~np.eye(len(m), dtype=bool)]
        res[p] = float(pairs.mean()) if len(pairs) else np.nan
    return res


def sort_key(p: str):
    if p == NOISE:
        return (10**6, "")
    digits = "".join(c for c in p if c.isdigit())
    return (int(digits), p[len(digits):].replace("~", "{"))  # '~' (reste) après les lettres


# ---------------------------------------------------------------- rapport

def describe(pos: pd.DataFrame) -> str:
    """Affichage seulement : zones les plus occupées (noms du jeu) dans chaque fenêtre."""
    lines = []
    for a, b in WINDOWS:
        w = pos[(pos["time"] >= a) & (pos["time"] < b)]
        if w.empty:
            continue
        share = w["last_place_name"].value_counts(normalize=True).head(3)
        lines.append(f"    {a:>2}-{b}s : " + ", ".join(f"{z} {s:.0%}" for z, s in share.items()))
    return "\n".join(lines)


def stats(g: pd.DataFrame, rel: float | None, side: str) -> str:
    s = f"{len(g)} rounds, victoire {g['won'].mean():.0%}"
    if rel is not None and not np.isnan(rel):
        s += f", fiabilité {rel:.0%}"
    if side == "T":
        planted = g["plant_time"].notna()
        s += f"\n    plant {planted.mean():.0%}"
        if planted.any():
            s += f" (médiane {g.loc[planted, 'plant_time'].median():.0f} s)"
    o = g["open_won"].dropna()
    if len(o):
        s += f", duel d'ouverture gagné {o.astype(bool).mean():.0%} (médiane {g['open_time'].median():.0f} s)"
    return s


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("map")
    ap.add_argument("--side", choices=["T", "CT"], required=True)
    ap.add_argument("--buy", default="full", choices=["full", "force", "eco", "pistol", "all"])
    ap.add_argument("--min-size", type=int, default=4, help="taille minimale d'un pattern (en rounds)")
    a = ap.parse_args()

    dirs = demos_for(a.map)
    if not dirs:
        print("Aucune démo parsée pour cette map.")
        return
    m = map_name(dirs[0])
    info, pos, nades = collect(dirs)

    # boîte englobante calculée sur toutes les positions observées (aucune donnée de map)
    bounds = ((pos["X"].min(), pos["X"].max()), (pos["Y"].min(), pos["Y"].max()))

    sel = info[info["side"] == a.side]
    print(f"Achats {a.side} : " + ", ".join(f"{k} {v}" for k, v in sel["buy"].value_counts().items()))
    if a.buy != "all":
        sel = sel[sel["buy"] == a.buy]
    sel = sel.reset_index(drop=True)
    if len(sel) < 2 * a.min_size:
        print(f"Seulement {len(sel)} rounds : pas assez.")
        return

    keys = list(zip(sel["demo"], sel["round"]))
    X = features(keys, pos, nades, bounds)
    sel["pattern"] = assign(X, a.min_size)
    rel = reliability(X, sel["pattern"].to_numpy(), a.min_size)
    pats = sorted(sel["pattern"].unique(), key=sort_key)

    out_dir = OUTPUT / m.removeprefix("de_")
    out_dir.mkdir(parents=True, exist_ok=True)
    base = out_dir / f"patterns_{a.side}_{a.buy}"

    key_pat = sel.set_index(["demo", "round"])["pattern"]
    pos_sel = pos.join(key_pat, on=["demo", "round"], how="inner")
    nades_sel = nades.join(key_pat, on=["demo", "round"], how="inner") if len(nades) else nades

    n_noise = (sel["pattern"] == NOISE).sum()
    report = [f"{m} – {TEAM} côté {a.side} – achat : {a.buy}",
              f"{len(sel)} rounds sur {len(dirs)} maps -> {len(pats) - (n_noise > 0)} patterns, "
              f"{n_noise} rounds hors pattern",
              "Fiabilité : à quel point les rounds d'un pattern restent groupés quand on refait l'analyse "
              "sur 80 % des rounds tirés au hasard.\n"
              "  1a, 1b... = sous-patterns du pattern 1 ; 1~ = rounds du pattern 1 sans sous-pattern.\n"]
    for p in pats:
        g = sel[sel["pattern"] == p]
        title = f"Pattern {p}" if p != NOISE else "Hors pattern"
        report.append(f"{title} : {stats(g, rel.get(p), a.side)}")
        report.append(f"    adversaires : {', '.join(sorted(g['opponent'].unique()))}")
        if p != NOISE:
            report.append(describe(pos_sel[pos_sel["pattern"] == p]))
        report.append("    rounds : " + "; ".join(f"{o} r{r + 1}" for o, r in zip(g["opponent"], g["round"])) + "\n")
    text = "\n".join(report)
    print(text)
    base.with_suffix(".txt").write_text(text, encoding="utf-8")
    sel.drop(columns=["start_tick", "end_tick"], errors="ignore").to_csv(base.with_suffix(".csv"), index=False)

    draw_patterns(m, sel, pos_sel, nades_sel, pats, rel, a, base)
    draw_embedding(X, sel, pats, base)
    print(f"-> {base}.txt / .csv / .png / _carte.png")


# ---------------------------------------------------------------- images

def draw_patterns(m, sel, pos_sel, nades_sel, pats, rel, a, base):
    cols = min(len(pats), 4)
    rows = -(-len(pats) // cols)
    fig, axes = plt.subplots(rows, cols, figsize=(5 * cols, 5.4 * rows), squeeze=False)
    radar = RADARS_DIR / f"{m}.png"
    for ax, p in zip(axes.flat, pats):
        if radar.exists():
            ax.imshow(plt.imread(radar), extent=(0, 1024, 1024, 0))
        g = pos_sel[(pos_sel["pattern"] == p) & (pos_sel["time"] < WINDOWS[-1][1])]
        r = sel[sel["pattern"] == p]
        if m in RADARS:
            px, py = to_pixel(m, g["X"], g["Y"])
            ax.scatter(px, py, c=g["time"], cmap="plasma", vmin=0, vmax=WINDOWS[-1][1], s=1.5, alpha=0.4)
            if len(nades_sel):
                for kind, style in [("smoke", dict(facecolors="none", edgecolors="white", s=70, linewidths=1.2)),
                                    ("molotov", dict(c="orange", marker="x", s=40, linewidths=1.5))]:
                    n = nades_sel[(nades_sel["pattern"] == p) & (nades_sel["kind"] == kind)]
                    nx, ny = to_pixel(m, n["X"], n["Y"])
                    ax.scatter(nx, ny, **style)
            pl = r.dropna(subset=["plant_X"])
            bx, by = to_pixel(m, pl["plant_X"], pl["plant_Y"])
            ax.scatter(bx, by, marker="*", s=180, c="red", edgecolors="white", linewidths=0.8)
        name = f"Pattern {p}" if p != NOISE else "Hors pattern"
        rl = rel.get(p)
        rl = f" – fiab. {rl:.0%}" if rl is not None and not np.isnan(rl) else ""
        ax.set_title(f"{name} – {len(r)} rounds – {r['won'].mean():.0%} gagnés{rl}", fontsize=10)
        ax.set_xlim(0, 1024)
        ax.set_ylim(1024, 0)
    for ax in axes.flat:
        ax.axis("off")
    fig.suptitle(f"{m} – {TEAM} {a.side} – {a.buy}   (couleur : début du round = violet, 115 s = jaune ; "
                 f"○ smoke, × molotov, ★ plant)")
    fig.savefig(base.with_suffix(".png"), dpi=100, bbox_inches="tight")
    plt.close(fig)


def draw_embedding(X, sel, pats, base):
    """Carte 2D de tous les rounds : deux points proches = deux rounds qui se ressemblent."""
    if len(X) < 5:
        return
    Z = PCA(n_components=min(10, len(X) - 1), random_state=0).fit_transform(X)
    E = TSNE(perplexity=min(30, len(Z) // 3), random_state=0, init="pca").fit_transform(Z)
    fig, ax = plt.subplots(figsize=(8, 7))
    cmap = plt.get_cmap("tab20")
    for i, p in enumerate(pats):
        mask = (sel["pattern"] == p).to_numpy()
        ax.scatter(E[mask, 0], E[mask, 1], s=40, c="lightgray" if p == NOISE else [cmap(i % 20)],
                   edgecolors="black", linewidths=0.3, label="Hors pattern" if p == NOISE else f"Pattern {p}")
    ax.legend(fontsize=8)
    ax.set_xticks([])
    ax.set_yticks([])
    ax.set_title("Ressemblance entre rounds (t-SNE)")
    fig.savefig(base.parent / f"{base.name}_carte.png", dpi=100, bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    main()

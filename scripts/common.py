"""Outils partagés : chemins, chargement des démos parsées, découpage en rounds, radars."""
import os
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
PARSED = ROOT / "data" / "parsed"
OUTPUT = ROOT / "output"
RADARS_DIR = ROOT / "app" / "public" / "radars"
# Archive du jeu ; la variable d'environnement CS2_VPK sert si CS2 n'est pas dans le dossier Steam par défaut.
CS2_VPK = Path(os.environ.get("CS2_VPK", r"C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk"))

TEAM = "Vitality"  # équipe analysée
TICKRATE = 64
SIDES = {2: "T", 3: "CT"}

# Calage radar du jeu (fichiers <map>.txt de CS2) : pos_x, pos_y = coin haut-gauche, scale = unités/pixel.
# Images radar 1024x1024 dans app/public/radars/<map>.png (scripts/extract_radars.py).
RADARS = {
    "de_dust2": (-2476, 3239, 4.4),
    "de_mirage": (-3230, 1713, 5.0),
    "de_inferno": (-2087, 3870, 4.9),
    "de_nuke": (-3453, 2887, 7.0),
    "de_ancient": (-2953, 2164, 5.0),
    "de_anubis": (-2796, 3328, 5.22),
    "de_train": (-2308, 2078, 4.082077),
    "de_overpass": (-4831, 1781, 5.2),
    "de_vertigo": (-3168, 1762, 4.0),
    "de_cache": (-2000, 3250, 5.5),
}


def to_pixel(map_name: str, x, y):
    pos_x, pos_y, scale = RADARS[map_name]
    return (x - pos_x) / scale, (pos_y - y) / scale


def load(d: Path, name: str) -> pd.DataFrame:
    f = d / f"{name}.parquet"
    return pd.read_parquet(f) if f.exists() else pd.DataFrame()


def map_name(d: Path) -> str:
    return str(load(d, "header")["map_name"].iloc[0])


def demos_for(map_filter: str | None = None) -> list[Path]:
    """Dossiers de démos parsées, filtrés par map ('dust2' ou 'de_dust2')."""
    dirs = sorted(p for p in PARSED.glob("*") if (p / "done").exists())
    if map_filter:
        m = map_filter if map_filter.startswith("de_") else f"de_{map_filter}"
        dirs = [d for d in dirs if map_name(d) == m]
    return dirs


def rounds(d: Path) -> pd.DataFrame:
    """Une ligne par round : numéro, tick de départ (fin du freeze time), vainqueur, côté de l'équipe."""
    rs = load(d, "round_start")[["tick", "total_rounds_played"]]
    # warmup / restarts : on garde le dernier départ de chaque numéro de round
    rs = rs.drop_duplicates("total_rounds_played", keep="last").sort_values("tick")
    rs = rs.rename(columns={"tick": "start_tick", "total_rounds_played": "round"}).astype({"start_tick": "int64"})

    re_ = load(d, "round_end")
    if not re_.empty and "winner" in re_:
        re_ = re_.sort_values("tick")[["tick", "winner"]].astype({"tick": "int64"})
        re_ = pd.merge_asof(re_, rs, left_on="tick", right_on="start_tick", direction="backward")
        re_["winner"] = re_["winner"].map(_side)
        re_ = re_.rename(columns={"tick": "end_tick"}).drop_duplicates("round", keep="last")
        rs = rs.merge(re_[["round", "winner", "end_tick"]], on="round", how="left")

    # côté de l'équipe suivie à chaque round, lu dans les positions
    # uniquement pendant le round : après la fin du dernier round d'une mi-temps, les équipes ont déjà
    # changé de côté (pause), ce qui fausserait le côté de ce round
    t = with_round(load(d, "ticks"), rs)
    if "end_tick" in rs:
        t = t.merge(rs[["round", "end_tick"]], on="round", how="left")
        t = t[t["tick"] <= t["end_tick"].fillna(float("inf"))]
    t = t[t["team_clan_name"].str.contains(TEAM, case=False, na=False)]
    side = t.groupby("round")["team_num"].agg(lambda s: s.mode().iat[0]).map(SIDES)
    rs = rs.merge(side.rename("side").reset_index(), on="round", how="left")
    rs["won"] = rs.get("winner") == rs["side"]
    rs["demo"] = d.name
    return rs


def with_round(df: pd.DataFrame, rs: pd.DataFrame) -> pd.DataFrame:
    """Ajoute à chaque ligne (avec 'tick') son round et le temps écoulé depuis le début du round."""
    if df.empty:
        return df
    df = df.astype({"tick": "int64"})
    rs = rs.astype({"start_tick": "int64"})
    df = pd.merge_asof(df.sort_values("tick"), rs[["start_tick", "round"]].sort_values("start_tick"),
                       left_on="tick", right_on="start_tick", direction="backward", suffixes=("", "_r"))
    df = df.dropna(subset=["start_tick"])
    df["time"] = (df["tick"] - df["start_tick"]) / TICKRATE
    return df


def in_round(df: pd.DataFrame, rs: pd.DataFrame) -> pd.DataFrame:
    """Comme with_round, mais ne garde que ce qui se passe entre le début et la fin réelle du round."""
    if df.empty:
        return df
    df = with_round(df, rs).merge(rs[["round", "end_tick"]], on="round", how="left")
    return df[(df["time"] >= 0) & (df["tick"] <= df["end_tick"].fillna(float("inf")))]


def _side(v):
    s = str(v).upper()
    if s in ("2", "T", "TERRORIST", "TERRORISTS"):
        return "T"
    if s in ("3", "CT"):
        return "CT"
    return None


def is_team(series: pd.Series) -> pd.Series:
    return series.str.contains(TEAM, case=False, na=False)


# ---------------------------------------------------------------------------
# Sélection des démos en ligne de commande + style des images à partager
# ---------------------------------------------------------------------------
def add_selection_args(ap) -> None:
    ap.add_argument("--map", help="ex : dust2 (toutes les démos de cette map)")
    ap.add_argument("--match", help="morceau du nom du match, ex : 'pro-league-season-24-vitality-vs-mouz'")
    ap.add_argument("--demos", nargs="+", help="noms de dossiers de data/parsed")
    ap.add_argument("--label", help="nom du dossier de sortie dans output/")


def select_demos(a) -> tuple[dict[str, list[Path]], str, Path]:
    """Démos choisies, regroupées par map -> ({map: [dossiers]}, libellé, dossier de sortie)."""
    dirs = demos_for(a.map)
    if a.match:
        dirs = [d for d in dirs if a.match.lower() in d.name.lower()]
    if a.demos:
        wanted = {Path(x).name for x in a.demos}
        dirs = [d for d in dirs if d.name in wanted]
    by_map: dict[str, list[Path]] = {}
    for d in dirs:
        by_map.setdefault(map_name(d), []).append(d)
    label = a.label or a.match or a.map or "selection"
    out = OUTPUT / label
    out.mkdir(parents=True, exist_ok=True)
    return by_map, label, out


def opponent(d: Path) -> str:
    """Nom de l'adversaire de l'équipe suivie dans cette démo."""
    names = load(d, "ticks")["team_clan_name"].dropna().unique()
    other = [n for n in names if TEAM.lower() not in n.lower() and n]
    return other[0] if other else "?"


BG = "#0f1115"
FG = "#e8e8e8"


def match_date(d: Path) -> str:
    """Date du match = date du fichier .dem (conservée depuis l'archive HLTV)."""
    import datetime
    match, stem = d.name.split("__", 1)
    dem = ROOT / "data" / "demos" / match / f"{stem}.dem"
    if not dem.exists():
        return ""
    return datetime.date.fromtimestamp(dem.stat().st_mtime).strftime("%d/%m/%Y")


def match_title(m: str, dirs: list[Path]) -> str:
    """'Vitality vs MOUZ – Inferno – 11/10/2026' (plusieurs matchs : nombre de maps à la place de la date)."""
    opps = sorted({opponent(d) for d in dirs})
    dates = sorted({x for x in (match_date(d) for d in dirs) if x})
    who = f"{TEAM} vs {' / '.join(opps)}" if len(opps) <= 2 else TEAM
    if len(dirs) == 1 and dates:
        when = dates[0]
    else:
        years = sorted({x[-4:] for x in dates})
        when = f"{len(dirs)} maps" + (f" ({'-'.join(years)})" if years else "")
    return " – ".join([who, m.removeprefix("de_").capitalize(), when])


def share_figure(ncols: int, title: str, subtitle: str = "", footer: str = ""):
    """Figure sombre, un radar par colonne, titre (+ sous-titre et pied de page facultatifs), format adapté à X."""
    import matplotlib.pyplot as plt
    fig, axes = plt.subplots(1, ncols, figsize=(6.2 * ncols, 7.4), facecolor=BG)
    axes = [axes] if ncols == 1 else list(axes)
    fig.text(0.02, 0.965, title, color=FG, fontsize=20, fontweight="bold", va="top")
    if subtitle:
        fig.text(0.02, 0.905, subtitle, color="#9aa0a6", fontsize=12, va="top")
    if footer:
        fig.text(0.98, 0.015, footer, color="#6b7075", fontsize=9, ha="right", va="bottom")
    fig.subplots_adjust(left=0.01, right=0.99, top=0.80 if subtitle else 0.85, bottom=0.03, wspace=0.03)
    return fig, axes


def draw_radar(ax, m: str, title: str = "") -> None:
    import matplotlib.pyplot as plt
    ax.set_facecolor(BG)
    radar = RADARS_DIR / f"{m}.png"
    if radar.exists():
        ax.imshow(plt.imread(radar), extent=(0, 1024, 1024, 0), alpha=0.75)
    ax.set_xlim(0, 1024)
    ax.set_ylim(1024, 0)
    ax.set_aspect("equal")
    ax.axis("off")
    if title:
        ax.set_title(title, color=FG, fontsize=13, pad=6)


def save(fig, path: Path) -> None:
    fig.savefig(path, dpi=130, facecolor=BG)
    import matplotlib.pyplot as plt
    plt.close(fig)
    print(f"-> {path}")

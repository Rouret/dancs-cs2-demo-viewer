"""Parse chaque .dem de data/demos/ vers des fichiers Parquet dans data/parsed/<match>__<map>/.

Usage :  python scripts/parse_demos.py            (ne re-parse pas ce qui est déjà fait)
         python scripts/parse_demos.py --force
         python scripts/parse_demos.py --src demos/hf (autre dossier de démos)
"""
import sys
from pathlib import Path

import pandas as pd
from demoparser2 import DemoParser

ROOT = Path(__file__).resolve().parent.parent
DEMOS = ROOT / "data" / "demos"
OUT = ROOT / "data" / "parsed"

# CS2 = 64 ticks/s. On garde 4 positions par seconde, largement assez pour des strats.
TICK_STEP = 16

# last_place_name = nom de callout du jeu (LongA, BombsiteB, TSpawn...), gratuit dans la démo.
PLAYER = ["X", "Y", "last_place_name", "team_num", "team_clan_name"]

EVENTS = {
    "kills": "player_death",
    "round_start": "round_freeze_end",
    "round_end": "round_end",
    "bomb_planted": "bomb_planted",
    "smokes": "smokegrenade_detonate",
    "molotovs": "inferno_startburn",
    "flashes": "flashbang_detonate",
    "he": "hegrenade_detonate",
    "hurt": "player_hurt",      # chaque dégât : qui, à qui, combien, avec quoi
    "shots": "weapon_fire",     # chaque tir : qui, quand, avec quoi
}


# états fins des joueurs (8 fois par seconde) : sauts, rechargements, scope, accroupi...
# CS2 n'enregistre pas d'événement « saut » ni « rechargement » : on les déduit de ces états.
EXTRA_STEP = 8
EXTRA = ["is_airborne", "m_bInReload", "active_weapon_ammo", "active_weapon_name", "is_scoped", "ducking",
         "total_cash_spent", "X", "Y"]


def parse_extra(p: DemoParser, out: Path) -> None:
    last = int(pd.read_parquet(out / "ticks.parquet", columns=["tick"])["tick"].max()) if (out / "ticks.parquet").exists() else None
    ticks = list(range(0, (last or 400000) + 1, EXTRA_STEP))
    df = p.parse_ticks(EXTRA, ticks=ticks)
    df.to_parquet(out / "extra.parquet")


def parse_events(p: DemoParser, out: Path, names) -> None:
    for name in names:
        try:
            props = [] if name in ("round_start", "round_end") else PLAYER
            df = p.parse_event(EVENTS[name], player=props, other=["total_rounds_played"])
            df.to_parquet(out / f"{name}.parquet")
        except Exception as e:  # un event absent ne doit pas bloquer la démo
            print(f"  [{name}] ignoré : {e}")


def parse_one(dem: Path, force: bool) -> None:
    out = OUT / f"{dem.parent.name}__{dem.stem}"
    if (out / "done").exists() and not force:
        missing = [n for n in EVENTS if not (out / f"{n}.parquet").exists()]
        no_extra = not (out / "extra.parquet").exists()
        if missing or no_extra:  # nouvelles données ajoutées au script : on ne parse que celles-là
            p = DemoParser(str(dem))
            parse_events(p, out, missing)
            if no_extra:
                parse_extra(p, out)
            print(f"  ajouté : {', '.join(missing + (['extra'] if no_extra else []))}")
        else:
            print("  déjà parsée")
        return
    out.mkdir(parents=True, exist_ok=True)
    p = DemoParser(str(dem))

    header = p.parse_header()
    pd.DataFrame([header]).to_parquet(out / "header.parquet")
    parse_events(p, out, EVENTS)

    ticks = p.parse_ticks(["X", "Y", "Z", "is_alive", "health", "current_equip_value", "total_rounds_played"]
                          + PLAYER[2:])
    ticks = ticks[ticks["tick"] % TICK_STEP == 0]
    ticks.to_parquet(out / "ticks.parquet")
    parse_extra(p, out)

    (out / "done").touch()
    print(f"  OK : {header.get('map_name', '?')}, {len(ticks)} lignes de positions")


def main() -> None:
    force = "--force" in sys.argv
    src = ROOT / sys.argv[sys.argv.index("--src") + 1] if "--src" in sys.argv else DEMOS
    demos = sorted(src.rglob("*.dem"))
    if not demos:
        print(f"Aucune démo dans {src} (lance d'abord extract_archives.py)")
        return
    for i, dem in enumerate(demos, 1):
        print(f"[{i}/{len(demos)}] {dem.parent.name} / {dem.name}")
        try:
            parse_one(dem, force)
        except Exception as e:
            print(f"  ERREUR : {e}")


if __name__ == "__main__":
    main()

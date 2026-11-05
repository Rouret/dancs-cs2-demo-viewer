"""La clé de round (sha256, freeze_end_tick) est la même côté Rust (viewer) et côté Python (pipeline).

Usage :  python scripts/test_round_keys.py [a.dem b.dem ...]   (par défaut : 3 démos Mirage de demos/hf, dont une part -p2)
Prérequis : ingest_strats.py déjà lancé sur ces démos (pour comparer avec data/parsed/rounds.parquet).
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

import pandas as pd
from demoparser2 import DemoParser

from ingest_strats import ROUND_KEYS
from parse_demos import OUT, ROOT

DEFAULT = [
    "iem_cologne_major_2026/2394773-b8-vs-tyloo-iem-cologne-major-2026-stage-1/b8-vs-tyloo-mirage-p2.dem",
    "iem_cologne_major_2026/2394848-nrg-vs-flyquest-iem-cologne-major-2026-stage-1/nrg-vs-flyquest-mirage.dem",
    "iem_cologne_major_2026/2394850-liquid-vs-mibr-iem-cologne-major-2026-stage-1/liquid-vs-mibr-mirage.dem",
]


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def check(dem: Path) -> None:
    rust = json.loads(subprocess.run([str(ROUND_KEYS), str(dem)], capture_output=True, text=True, check=True).stdout)
    assert rust["sha256"] == sha256(dem), "sha256 différent entre Rust et Python"

    p = DemoParser(str(dem))
    freeze_ends = set(p.parse_event("round_freeze_end")["tick"].astype(int))
    round_ends = set(p.parse_event("round_end")["tick"].astype(int))
    rust_keys = {(rust["sha256"], r["freeze_end_tick"]) for r in rust["rounds"]}
    assert len(rust_keys) == len(rust["rounds"]), "deux rounds Rust avec la même clé"
    for r in rust["rounds"]:
        assert r["freeze_end_tick"] in freeze_ends, f"freeze_end {r['freeze_end_tick']} absent de demoparser2"
        assert r["end_tick"] in round_ends, f"round_end {r['end_tick']} absent de demoparser2"

    index = pd.read_parquet(OUT / "rounds.parquet")
    py = index[index["demo_dir"] == f"{dem.parent.name}__{dem.stem}"]
    assert len(py), "démo absente de rounds.parquet : lancer ingest_strats.py"
    py_keys = set(zip(py["demo_sha256"], py["freeze_end_tick"].astype(int)))
    assert py_keys == rust_keys, f"clés différentes : {sorted(py_keys ^ rust_keys)[:5]}"

    tracks = pd.read_parquet(OUT / py["demo_dir"].iat[0] / "tracks.parquet", columns=["freeze_end_tick"])
    assert set(tracks["freeze_end_tick"].astype(int)) == {k for _, k in rust_keys}, "tracks hors des rounds Rust"
    print(f"OK  {dem.name} : {len(rust_keys)} rounds, clés identiques Rust / Python")


def test_round_keys() -> None:
    for d in DEFAULT:
        check(ROOT / "demos" / "hf" / d)


if __name__ == "__main__":
    for d in sys.argv[1:] or [ROOT / "demos" / "hf" / d for d in DEFAULT]:
        check(Path(d))

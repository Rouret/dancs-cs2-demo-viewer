"""Migre les labels humains vers une nouvelle taxonomie (docs/strat-labelling.md §4), sans modifier les anciennes lignes.

Lit le bloc "migration" de data/taxonomy/v<to>.json :
  {"from": n, "map": {dimension: {ancienne valeur: nouvelle | null}},
   "derive": {nouvelle dimension: {"from": dimension source, "map": {ancienne valeur: valeur}}}}  ("derive" optionnel).
Pour chaque label courant (dernière ligne human/migrated) de la version n :
  - dimension absente de "map" : recopiée telle quelle ;
  - valeur listée : convertie ; null = ne se convertit pas, la dimension n'est pas recopiée et le round repasse
    dans la file du mode label (il lui manque cette dimension) ;
  - valeur non listée : traitée comme null (prudence) ;
  - "derive" : la valeur source crée en plus une ligne pour la nouvelle dimension ; valeur non listée = rien
    (la dimension manque, le round repasse en file).
Les nouvelles lignes ont source='migrated' et supersedes = id de la ligne d'origine. Relancer ne duplique rien.

Usage :  python scripts/migrate_labels.py --to 2
Prérequis : autolabel.py lancé avec cette taxonomie (elle doit être dans la table taxonomies).
"""
import argparse
import json
import sqlite3
from datetime import datetime, timezone

from autolabel import DB, ROOT

CURRENT = """
SELECT * FROM labels l WHERE taxonomy_version = ? AND source IN ('human', 'migrated')
AND id = (SELECT MAX(id) FROM labels m WHERE m.demo_id = l.demo_id AND m.freeze_end_tick = l.freeze_end_tick
          AND m.dimension = l.dimension AND m.taxonomy_version = l.taxonomy_version AND m.source IN ('human', 'migrated'))
"""


def convert(mapping: dict, dimension: str, value_json: str) -> str | None:
    """Nouvelle valeur JSON, ou None si elle ne se convertit pas."""
    if dimension not in mapping:
        return value_json
    key = json.loads(value_json)
    key = key if isinstance(key, str) else json.dumps(key)
    new = mapping[dimension].get(key)
    return None if new is None else json.dumps(new)


def outputs(mig: dict, dimension: str, value_json: str) -> list[tuple[str, str]]:
    """Lignes (dimension, valeur JSON) que produit une ligne de l'ancienne version."""
    out = []
    new = convert(mig["map"], dimension, value_json)
    if new is not None:
        out.append((dimension, new))
    for dim, d in mig.get("derive", {}).items():
        key = json.loads(value_json)
        key = key if isinstance(key, str) else json.dumps(key)
        if d["from"] == dimension and key in d["map"]:
            out.append((dim, json.dumps(d["map"][key])))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--to", type=int, required=True)
    a = ap.parse_args()
    tax = json.loads((ROOT / "data" / "taxonomy" / f"v{a.to}.json").read_text(encoding="utf-8"))
    mig = tax["migration"]
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    assert con.execute("SELECT 1 FROM taxonomies WHERE version = ?", (a.to,)).fetchone(), "lancer autolabel.py d'abord"
    con.execute("UPDATE taxonomies SET migration_notes = ? WHERE version = ?", (mig["notes"], a.to))
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")

    copied = dropped = skipped = 0
    for r in con.execute(CURRENT, (mig["from"],)).fetchall():
        out = outputs(mig, r["dimension"], r["value_json"])
        if r["dimension"] not in dict(out):
            dropped += 1
        for dim, new in out:
            if con.execute("SELECT 1 FROM labels WHERE supersedes = ? AND taxonomy_version = ? AND source = 'migrated' "
                           "AND dimension = ?", (r["id"], a.to, dim)).fetchone():
                skipped += 1
                continue
            same = dim == r["dimension"]  # la proposition d'origine porte sur l'ancienne dimension, pas sur une dérivée
            con.execute(
                "INSERT INTO labels (demo_id, freeze_end_tick, dimension, value_json, taxonomy_version, source, author, "
                "model_version, auto_confidence, proposed_json, human_confidence, batch_id, created_at, supersedes) "
                "VALUES (?,?,?,?,?, 'migrated', ?,?,?,?,?,?,?,?)",
                (r["demo_id"], r["freeze_end_tick"], dim, new, a.to, r["author"],
                 r["model_version"] if same else None, r["auto_confidence"] if same else None,
                 r["proposed_json"] if same else None, r["human_confidence"], r["batch_id"], now, r["id"]))
            copied += 1
    con.commit()
    print(f"v{mig['from']} -> v{a.to} : {copied} labels migrés, {dropped} à re-labelliser, {skipped} déjà migrés")


if __name__ == "__main__":
    m = {"executeType": {"split": "split", "contact": None}}
    assert convert(m, "executeType", '"split"') == '"split"' and convert(m, "executeType", '"contact"') is None
    assert convert(m, "executeType", '"fullExec"') is None and convert(m, "lurk", "true") == "true"
    mg = {"map": {"executeType": {"split": None, "contact": "contact"}}, "derive": {"split": {"from": "executeType", "map": {"split": True, "contact": False}}}}
    assert outputs(mg, "executeType", '"split"') == [("split", "true")]
    assert outputs(mg, "executeType", '"contact"') == [("executeType", '"contact"'), ("split", "false")]
    assert outputs(mg, "executeType", '"fullExec"') == [] and outputs(mg, "lurk", "true") == [("lurk", "true")]
    main()

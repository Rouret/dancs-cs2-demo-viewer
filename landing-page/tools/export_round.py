"""Exporte un round de la démo de dev (app/public/dev-demo) en JSON léger pour le replay de la landing.

    python landing-page/tools/export_round.py [index du round, 0 = premier] [dossier exporté par probe --export]
    (défaut : 8 dans app/public/dev-demo). Le round de la landing : 7 de vitality-vs-magic-m1-mirage (StarSeries Fall 2026).

Positions en pixels du radar 1024 px, échantillonnées à 8 Hz depuis la fin du freeze time.
"""
import json
import sys
from array import array
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DEMO = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "app/public/dev-demo"
OUT = ROOT / "landing-page/assets"
CAL = {"de_mirage": (-3230, 1713, 5.0)}  # app/src/lib/maps.ts
ALIVE, CT, T = 1, 16, 32
HZ = 8

idx = int(sys.argv[1]) if len(sys.argv) > 1 else 8
info = json.loads((DEMO / "info.json").read_text(encoding="utf-8"))
rnd = info["rounds"][idx]
pos_x, pos_y, scale = CAL[info["map"]]
px = lambda x, y: (round((x - pos_x) / scale, 1), round((pos_y - y) / scale, 1))

raw = array("f")
raw.frombytes((DEMO / f"round_{idx}.bin").read_bytes())
first_tick, count, data = int(raw[0]), int(raw[1]), raw[2:]
n, fields, step = len(info["players"]), info["playerFields"], info["frameStep"]
assert len(data) == count * n * fields, "format de round inattendu"

start, end, tr = rnd["freezeEndTick"], rnd["endTick"], info["tickrate"]
sec = lambda tick: round((tick - start) / tr, 2)

frames, sides = [], [None] * n
for tick in range(start, end + 1, tr // HZ):
    f = min(count - 1, max(0, round((tick - first_tick) / step)))
    row = []
    for s in range(n):
        b = (f * n + s) * fields
        flags = int(data[b + 7])
        if flags & CT:
            sides[s] = "CT"
        elif flags & T:
            sides[s] = "T"
        x, y = px(data[b], data[b + 1])
        row += [x, y, 1 if flags & ALIVE else 0]
    frames.append(row)

# État des joueurs à 2 Hz (comme les panneaux d'équipe de l'app) : vie, argent, arme en main, utilitaires restants.
# Noms d'objets -> icônes du jeu (même table que app/src/lib/icons.ts, réduite à ce qu'un round contient).
ICON = {
    "AK-47": "ak47", "M4A4": "m4a1", "M4A1-S": "m4a1_silencer", "AWP": "awp", "SSG 08": "ssg08", "Galil AR": "galilar",
    "FAMAS": "famas", "AUG": "aug", "SG 553": "sg556", "MAC-10": "mac10", "MP9": "mp9", "MP7": "mp7", "UMP-45": "ump45",
    "P90": "p90", "Glock-18": "glock", "USP-S": "usp_silencer", "P2000": "hkp2000", "P250": "p250", "Five-SeveN": "fiveseven",
    "Tec-9": "tec9", "CZ75-Auto": "cz75a", "Desert Eagle": "deagle", "Dual Berettas": "elite", "Zeus x27": "taser",
    "Smoke Grenade": "smokegrenade", "Flashbang": "flashbang", "High Explosive Grenade": "hegrenade", "Molotov": "molotov",
    "Incendiary Grenade": "incgrenade", "Decoy Grenade": "decoy", "C4 Explosive": "c4",
}
UTIL = {"smokegrenade", "flashbang", "hegrenade", "molotov", "incgrenade", "decoy", "c4"}
items = info["items"]
icon_of = lambda name: ICON.get(name) or ("knife" if name and ("knife" in name.lower() or "bayonet" in name.lower() or "karambit" in name.lower()) else None)
ST_HZ = 2
state = []
for tick in range(start, end + 1, tr // ST_HZ):
    f = min(count - 1, max(0, round((tick - first_tick) / step)))
    row = []
    for s in range(n):
        b = (f * n + s) * fields
        inv = [icon_of(items[int(data[b + 9 + k])]) for k in range(info["invSlots"]) if int(data[b + 9 + k]) > 0]
        row.append([int(data[b + 4]), int(data[b + 6]), icon_of(items[int(data[b + 8])]) or "", [i for i in inv if i in UTIL]])
    state.append(row)
icons = sorted({r[2] for row in state for r in row if r[2]} | {u for row in state for r in row for u in r[3]})
(OUT / "icons").mkdir(exist_ok=True)
for name in icons:
    (OUT / "icons" / f"{name}.svg").write_bytes((ROOT / f"app/public/icons/equipment/{name}.svg").read_bytes())

# Résumé du match, pour l'en-tête du dossier (calculé, jamais tapé à la main)
last = info["rounds"][-1]
final = {last["ctTeam"]: last["scoreCt"], last["tTeam"]: last["scoreT"]}

out = {
    "map": info["map"],
    "match": {"score": final, "rounds": len(info["rounds"]), "grenades": len(info["nades"])},
    "stHz": ST_HZ,
    "state": state,
    "round": rnd["num"],
    "hz": HZ,
    "teams": {"CT": rnd["ctTeam"], "T": rnd["tTeam"]},
    "score": {"CT": rnd["scoreCt"], "T": rnd["scoreT"]},
    "winner": rnd["winner"],
    "players": [{"name": p["name"], "side": sides[i]} for i, p in enumerate(info["players"])],
    "frames": frames,
    "kills": [
        {"t": sec(k["tick"]), "a": k["attacker"], "v": k["victim"], "w": k["weapon"], "smoke": k["throughSmoke"], "hs": k["headshot"]}
        for k in info["kills"] if k["round"] == idx
    ],
    "nades": [
        {"k": g["kind"], "t": sec(g["detonateTick"]), "e": sec(g["endTick"] or g["detonateTick"]), "p": px(g["x"], g["y"]), "by": g["thrower"]}
        for g in info["nades"] if g["round"] == idx and g["detonateTick"] and g["kind"] in ("smoke", "molotov", "flash", "he")
    ],
}
assert out["frames"] and all(out["players"][i]["side"] for i in range(n)), "joueurs sans camp"
path = OUT / "round.json"
path.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
print(path.name, f"{path.stat().st_size / 1e3:.0f} ko", len(frames), "images", len(out["kills"]), "kills", len(out["nades"]), "grenades")

# fond de radar en webp
Image.open(ROOT / f"app/public/radars/{info['map']}.png").convert("RGB").save(OUT / f"radar-{info['map']}.webp", quality=85, method=6)
print("radar ok")

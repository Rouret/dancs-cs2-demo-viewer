"""Extrait les icônes officielles (armes, équipement, kill feed) depuis l'installation CS2 locale
vers app/public/icons/<dossier>/<nom>.svg, pour l'application CS Viewer.

Les .vsvg_c du jeu contiennent le SVG d'origine en clair : on le découpe entre <svg et </svg>.

Usage :  python scripts/extract_icons.py
"""
from pathlib import Path

import vpk

CS2_VPK = Path(r"C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk")
OUT = Path(__file__).resolve().parent.parent / "app" / "public" / "icons"

SOURCES = {
    "equipment": "panorama/images/icons/equipment/",
    "deathnotice": "panorama/images/hud/deathnotice/",
}


def main() -> None:
    pak = vpk.open(str(CS2_VPK))
    for folder, prefix in SOURCES.items():
        dest = OUT / folder
        dest.mkdir(parents=True, exist_ok=True)
        n = 0
        for path in pak:
            if not (path.startswith(prefix) and path.endswith(".vsvg_c")):
                continue
            data = pak[path].read()
            start, end = data.find(b"<svg"), data.rfind(b"</svg>")
            if start < 0 or end < 0:
                print(f"pas de SVG dans {path}")
                continue
            name = path[len(prefix):-len(".vsvg_c")]
            (dest / f"{name}.svg").write_bytes(data[start:end + len(b"</svg>")] + b"\n")
            n += 1
        print(f"{folder} : {n} icônes")


if __name__ == "__main__":
    main()

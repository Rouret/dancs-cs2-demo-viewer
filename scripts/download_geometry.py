"""Télécharge les maillages de collision des maps (awpy-data, format « AWMH ») vers app/geometry/<map>.mesh.

Utilisés par le viewer pour les cônes de vision. À relancer après une mise à jour des maps.
Les scripts d'awpy-data sont sous licence MIT ; la géométrie reste un asset Valve.

Usage :  python scripts/download_geometry.py [release]   (par défaut : la dernière release)
"""
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

from common import RADARS, ROOT

REPO = "pnxenopoulos/awpy-data"
OUT = ROOT / "app" / "geometry"


def main() -> None:
    tag = sys.argv[1] if len(sys.argv) > 1 else None
    api = f"https://api.github.com/repos/{REPO}/releases/" + (f"tags/{tag}" if tag else "latest")
    with urllib.request.urlopen(urllib.request.Request(api, headers={"User-Agent": "cs-viewer"})) as r:
        release = json.load(r)
    url = next(a["browser_download_url"] for a in release["assets"] if a["name"] == "geometry.zip")
    print(f"release {release['tag_name']} : {url}")
    with urllib.request.urlopen(url) as r:
        zf = zipfile.ZipFile(io.BytesIO(r.read()))
    OUT.mkdir(parents=True, exist_ok=True)
    wanted = {f"{m}.mesh" for m in RADARS}
    for name in zf.namelist():
        base = Path(name).name  # seulement le nom de fichier : rien n'est écrit hors de OUT
        if base in wanted:
            data = zf.read(name)
            if data[:4] != b"AWMH":
                print(f"ignoré {base} : pas au format AWMH")
                continue
            (OUT / base).write_bytes(data)
            print(f"OK {base} ({len(data) / 1e6:.1f} Mo)")
    (OUT / "VERSION").write_text(release["tag_name"])


if __name__ == "__main__":
    main()

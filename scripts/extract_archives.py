"""Décompresse les archives HLTV (.rar) de demos/ vers data/demos/<archive>/ avec 7-Zip."""
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent.parent
ARCHIVES = ROOT / "demos"
DEMOS = ROOT / "data" / "demos"
SEVEN_ZIP = r"C:\Program Files\7-Zip\7z.exe"

for arc in sorted(ARCHIVES.glob("*.rar")):
    dest = DEMOS / arc.stem
    if dest.exists() and any(dest.glob("*.dem")):
        print(f"déjà extraite : {arc.name}")
        continue
    print(f"extraction : {arc.name}")
    subprocess.run([SEVEN_ZIP, "x", str(arc), f"-o{dest}", "-y"], check=True, stdout=subprocess.DEVNULL)

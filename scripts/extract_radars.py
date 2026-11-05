"""Extrait les images radar officielles depuis l'installation CS2 locale vers assets/radars/<map>.png.

Usage :  python scripts/extract_radars.py
"""
import struct
from pathlib import Path

import lz4.block
import numpy as np
import vpk
from PIL import Image

from common import RADARS, RADARS_DIR

CS2_VPK = Path(r"C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk")
BGRA8888 = 28


def decode_vtex(d: bytes) -> Image.Image:
    """Décodeur minimal du format texture Source 2 (.vtex_c), cas BGRA8888 à 1 mip (les radars)."""
    fsize, _, _, boff, bcount = struct.unpack_from("<IHHII", d, 0)
    pos, data = 8 + boff, None
    for _ in range(bcount):
        off, _size = struct.unpack_from("<II", d, pos + 4)
        if d[pos:pos + 4] == b"DATA":
            data = pos + 4 + off
        pos += 12
    w, h, _, fmt, mips, _ = struct.unpack_from("<HHHBBI", d, data + 20)
    if fmt != BGRA8888 or mips != 1:
        raise ValueError(f"format {fmt} / {mips} mips non géré")
    raw = d[fsize:]
    size = w * h * 4
    if len(raw) != size:
        raw = lz4.block.decompress(raw, uncompressed_size=size)
    bgra = np.frombuffer(raw, np.uint8).reshape(h, w, 4)
    return Image.fromarray(bgra[:, :, [2, 1, 0, 3]], "RGBA")


def main() -> None:
    pak = vpk.open(str(CS2_VPK))
    RADARS_DIR.mkdir(parents=True, exist_ok=True)
    for m in RADARS:
        img = decode_vtex(pak[f"panorama/images/overheadmaps/{m}_radar_psd.vtex_c"].read())
        img.save(RADARS_DIR / f"{m}.png")
        print(f"OK {m}")


if __name__ == "__main__":
    main()

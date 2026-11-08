"""Zones de Mirage à partir d'une carte de callouts (image 800 px) : chaque encadré de l'image est une graine,
puis toute case où les joueurs passent rejoint la graine la plus proche *en marchant* (sans traverser les murs).
Résultat : chaque position de joueur tombe dans une zone, et une petite box (Fire Box, Ninja…) prend ses alentours.

Usage :  python scripts/zones_from_image.py      → écrit data/zones/de_mirage.json
"""
import json
from collections import deque

import numpy as np
import pandas as pd
from scipy.ndimage import distance_transform_edt

from common import RADARS, demos_for
from ingest_strats import ZONES, zone_of

MAP = "de_mirage"
# Calage de l'image sur le radar du jeu (corrélation des silhouettes : 0,89) : image = 0,94 × radar + décalage.
IMG_SCALE, IMG_DX, IMG_DY = 0.94, -95, -83
CELL = 32  # unités monde par case
GROW = 2  # cases ajoutées dans le vide autour des zones (joueurs collés aux murs)
Z_LOWER = -300  # sous cette hauteur : le tunnel sous B Short, absent de l'image

# Encadrés lus sur l'image, en pixels [x0, y0, x1, y1]. Un nom peut avoir plusieurs encadrés.
BOXES: dict[str, list[list[int]]] = {
    "Van": [[58, 85, 100, 122]],
    "B Plat": [[117, 72, 145, 112]],
    "B Apartments": [[155, 70, 288, 112]],
    "Stove": [[287, 82, 325, 170]],
    "Drop": [[163, 116, 226, 145]],
    "Arches": [[226, 133, 282, 177]],
    "T Apps": [[421, 67, 489, 140]],
    "House": [[489, 70, 538, 93]],
    "TV": [[618, 72, 642, 92]],
    "Cart": [[541, 104, 600, 130]],
    "Apps Ramp": [[600, 106, 730, 130]],
    "Side Alley": [[541, 132, 775, 212], [541, 132, 600, 240]],
    "Underpath Stairs": [[329, 144, 487, 175]],
    "B Default": [[95, 150, 115, 172]],
    "B Boost": [[140, 153, 162, 172]],
    "B Bench": [[42, 170, 56, 190]],
    "B Site": [[93, 152, 162, 222]],
    "B Empty": [[88, 232, 130, 246]],
    "B Trash": [[55, 245, 70, 262]],
    "B Doors": [[53, 268, 92, 295]],
    "B Window": [[140, 272, 162, 295]],
    "E-Box": [[203, 264, 226, 288]],
    "B Short": [[237, 178, 378, 222]],
    "Ladder": [[303, 244, 350, 262]],
    "Short": [[337, 240, 378, 300]],
    "Vent": [[283, 245, 301, 318]],
    "Catwalk": [[339, 298, 501, 333]],
    "Top Mid": [[543, 255, 612, 335]],
    "T Spawn": [[715, 210, 778, 315]],
    "Window": [[273, 320, 303, 382]],
    "Underpath": [[307, 307, 335, 390]],
    "Mid": [[339, 340, 461, 388]],
    "Ramp": [[463, 340, 553, 388]],
    "Mid Boxes": [[553, 340, 585, 388]],
    "Bench": [[340, 377, 383, 391]],
    "Chair": [[438, 390, 476, 414]],
    "Kitchen": [[62, 322, 220, 375]],
    "Hole": [[236, 410, 303, 462]],
    "Connector": [[357, 394, 408, 478]],
    # le couloir qui tourne puis descend l'escalier vers Palace est Palace Entry, pas T Roof
    "Palace Entry": [[753, 368, 782, 520], [683, 495, 782, 520], [683, 495, 707, 570]],
    "Jungle": [[267, 470, 328, 530]],
    "Cross": [[344, 482, 410, 550]],
    "Stairs": [[400, 482, 422, 522]],
    "Tetris": [[482, 502, 505, 520]],
    "Sandwich": [[441, 518, 505, 542]],
    "T Ramp": [[564, 505, 656, 565]],
    "T Roof": [[656, 465, 680, 545], [656, 463, 735, 485]],
    "CT Spawn": [[128, 530, 238, 645]],
    "Triple Box": [[368, 612, 428, 645]],
    "A Default": [[447, 622, 496, 645]],
    "A Site": [[397, 626, 463, 680]],
    "Balcony": [[506, 585, 528, 650]],
    "Dark": [[528, 595, 547, 632]],
    "Pillars": [[563, 605, 668, 642]],
    "Palace": [[565, 570, 720, 690], [513, 652, 563, 690]],
    "Fire Box": [[456, 662, 486, 695]],
    "Ninja": [[397, 680, 430, 700]],
    "A Trash": [[318, 662, 350, 680]],
    "CT": [[205, 650, 320, 712]],
    "Ticket": [[330, 693, 360, 720]],
}
SITES = {"A Site": "A", "B Site": "B"}
# Zones « macro » pour l'interface : un site entier, qui regroupe les zones fines ci-dessus.
MACROS = {
    "Site A": ["A Site", "A Default", "Triple Box", "Fire Box", "Ninja", "A Trash", "Ticket",
               "Balcony", "Tetris", "Sandwich", "Stairs", "Cross"],
    "Site B": ["B Site", "B Default", "B Boost", "B Bench", "B Empty", "B Trash", "B Doors", "B Window",
               "Van", "B Plat", "E-Box", "Arches", "Drop"],
}


def img_to_world(px: float, py: float) -> tuple[float, float]:
    pos_x, pos_y, scale = RADARS[MAP]
    rx, ry = (px - IMG_DX) / IMG_SCALE, (py - IMG_DY) / IMG_SCALE
    return pos_x + rx * scale, pos_y - ry * scale


def trace(mask: np.ndarray) -> list[np.ndarray]:
    """Contours extérieurs d'un masque, le long des bords des cases (sommets = coins de cases, en (col, ligne)).

    Deux zones voisines partagent ainsi exactement le même bord : aucun écart, et des lignes droites.
    """
    h, w = mask.shape
    m = np.pad(mask, 1)
    nxt: dict[tuple[int, int], list[tuple[int, int]]] = {}
    # Chaque case tourne dans le même sens ; on ne garde que ses côtés qui bordent une case hors masque.
    for r, c in zip(*np.nonzero(mask)):
        R, C = r + 1, c + 1
        for (dr, dc), a, b in (((-1, 0), (c, r), (c + 1, r)), ((0, 1), (c + 1, r), (c + 1, r + 1)),
                               ((1, 0), (c + 1, r + 1), (c, r + 1)), ((0, -1), (c, r + 1), (c, r))):
            if not m[R + dr, C + dc]:
                nxt.setdefault(a, []).append(b)
    rings = []
    while nxt:
        start = next(iter(nxt))
        ring, cur, d = [start], start, None
        while True:
            outs = nxt[cur]
            # Coin où deux cases se touchent en diagonale : on tourne à droite pour ne pas fusionner les deux bords.
            if d is not None and len(outs) > 1:
                right = (-d[1], d[0])
                b = next((o for o in outs if (o[0] - cur[0], o[1] - cur[1]) == right), outs[0])
            else:
                b = outs[0]
            outs.remove(b)
            if not outs:
                del nxt[cur]
            d = (b[0] - cur[0], b[1] - cur[1])
            cur = b
            if cur == start:
                break
            ring.append(cur)
        p = np.array(ring, dtype=float)
        u, v = np.roll(p, -1, 0) - p, p - np.roll(p, 1, 0)
        turn = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0] != 0  # sommets où la direction change
        rings.append(p[turn])
    signed = [np.dot(p[:, 0], np.roll(p[:, 1], 1)) - np.dot(p[:, 1], np.roll(p[:, 0], 1)) for p in rings]
    outer = np.sign(signed[int(np.argmax(np.abs(signed)))])  # le plus grand anneau est forcément extérieur
    return [p for p, a in zip(rings, signed) if np.sign(a) == outer and len(p) >= 4]


def _check_trace() -> None:
    sq = trace(np.ones((2, 2), bool))
    assert len(sq) == 1 and len(sq[0]) == 4, sq
    el = trace(np.array([[1, 0], [1, 1]], bool))
    assert len(el) == 1 and len(el[0]) == 6, el
    diag = trace(np.array([[1, 0], [0, 1]], bool))  # deux cases qui se touchent par un coin : deux contours
    assert len(diag) == 2 and all(len(p) == 4 for p in diag), diag


def area(p: np.ndarray) -> float:
    return abs(np.dot(p[:, 0], np.roll(p[:, 1], 1)) - np.dot(p[:, 1], np.roll(p[:, 0], 1))) / 2


class Grid:
    def __init__(self, x0: float, y0: float, w: int, h: int):
        self.x0, self.y0, self.w, self.h = x0, y0, w, h

    def idx(self, x, y):
        return ((np.asarray(y) - self.y0) // CELL).astype(int), ((np.asarray(x) - self.x0) // CELL).astype(int)

    def counts(self, x, y) -> np.ndarray:
        c = np.zeros((self.h, self.w), dtype=np.int32)
        r, k = self.idx(x, y)
        ok = (r >= 0) & (r < self.h) & (k >= 0) & (k < self.w)
        np.add.at(c, (r[ok], k[ok]), 1)
        return c

    def outlines(self, lab: np.ndarray, names: list[str]) -> list[tuple[str, np.ndarray]]:
        """Contours extérieurs de chaque zone (les trous sont couverts par les zones plus petites, listées avant)."""
        return [(name, np.column_stack([self.x0 + p[:, 0] * CELL, self.y0 + p[:, 1] * CELL]))
                for i, name in enumerate(names) if (lab == i).any() for p in trace(lab == i)]


def label(grid: Grid, walk: np.ndarray, seeds: list[tuple[str, list[list[int]]]]) -> np.ndarray:
    """Chaque case marchable prend la graine la plus proche en marchant ; le reste par distance à vol d'oiseau."""
    lab = np.full(walk.shape, -1)
    passable = walk.copy()
    q = deque()
    # Petites graines d'abord : un encadré posé dans un plus grand (Bench dans Mid) garde ses cases.
    order = sorted(range(len(seeds)), key=lambda i: sum((b[2] - b[0]) * (b[3] - b[1]) for b in seeds[i][1]))
    for i in order:
        for x0, y0, x1, y1 in seeds[i][1]:
            (wx0, wy0), (wx1, wy1) = img_to_world(x0, y0), img_to_world(x1, y1)
            (r0, c0), (r1, c1) = grid.idx(min(wx0, wx1), min(wy0, wy1)), grid.idx(max(wx0, wx1), max(wy0, wy1))
            for r in range(max(r0, 0), min(r1 + 1, grid.h)):
                for c in range(max(c0, 0), min(c1 + 1, grid.w)):
                    if lab[r, c] < 0:
                        lab[r, c] = i
                        passable[r, c] = True
                        q.append((r, c))
    while q:
        r, c = q.popleft()
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                rr, cc = r + dr, c + dc
                if 0 <= rr < grid.h and 0 <= cc < grid.w and passable[rr, cc] and lab[rr, cc] < 0:
                    lab[rr, cc] = lab[r, c]
                    q.append((rr, cc))
    # Cases isolées (aucun chemin vers une graine) et marge autour des murs : zone la plus proche à vol d'oiseau.
    dist, (ir, ic) = distance_transform_edt(lab < 0, return_indices=True)
    fill = (lab < 0) & (walk | (dist <= GROW))
    lab[fill] = lab[ir[fill], ic[fill]]
    return lab


def main() -> None:
    _check_trace()
    dirs = demos_for(MAP)
    load = lambda ds: pd.concat([pd.read_parquet(d / "ticks.parquet", columns=["X", "Y", "Z", "is_alive"]).iloc[::16] for d in ds])
    t = load(dirs[:-3])
    t = t[t["is_alive"].fillna(False)]
    grid = Grid(t["X"].min() - 4 * CELL, t["Y"].min() - 4 * CELL,
                int((t["X"].max() - t["X"].min()) // CELL) + 9, int((t["Y"].max() - t["Y"].min()) // CELL) + 9)
    low = t["Z"] < Z_LOWER
    seeds = list(BOXES.items())
    zones = []
    # Tunnel d'abord : avec zMax, il passe avant les zones du dessus (la première zone qui contient le point gagne).
    walk_low = grid.counts(t.loc[low, "X"], t.loc[low, "Y"]) >= 2
    lab_low = np.where(walk_low, 0, -1)
    dist, (ir, ic) = distance_transform_edt(~walk_low, return_indices=True)
    lab_low[(dist <= GROW)] = 0
    tunnel = [p for _, p in grid.outlines(lab_low, ["Underpass"])]
    big = max(map(area, tunnel))
    # les petits morceaux bas ailleurs sur la map sont du bruit (chute, position mal lue) : seul le tunnel compte
    zones += [{"name": "Underpass", "site": None, "polygon": p.round().astype(int).tolist(), "zMax": Z_LOWER}
              for p in tunnel if area(p) >= 0.2 * big]

    walk = grid.counts(t.loc[~low, "X"], t.loc[~low, "Y"]) >= 2
    lab = label(grid, walk, seeds)
    up = [(n, p) for n, p in grid.outlines(lab, [n for n, _ in seeds])]
    up.sort(key=lambda np_: area(np_[1]))  # petites zones d'abord : elles couvrent les trous des grandes
    zones += [{"name": n, "site": SITES.get(n), "polygon": p.round().astype(int).tolist()} for n, p in up]

    # Contrôle sur des démos que la grille n'a pas vues : chaque joueur doit tomber dans une zone.
    v = load(dirs[-3:])
    v = v[v["is_alive"].fillna(False)]
    pred = zone_of(zones, v["X"].to_numpy(), v["Y"].to_numpy(), v["Z"].to_numpy())
    covered = (pred != None).mean()  # noqa: E711 (tableau numpy d'objets)
    missing = set(BOXES) - {z["name"] for z in zones}
    print(f"{MAP} : {len(zones)} polygones, {len({z['name'] for z in zones})} zones, {covered:.1%} des positions dans une zone")
    assert not missing, f"encadrés sans zone : {missing}"
    unknown = {n for names in MACROS.values() for n in names} - set(BOXES)
    assert not unknown, f"macros : zones inconnues {unknown}"
    assert covered > 0.97

    path = ZONES / f"{MAP}.json"
    # On garde ce qui n'est pas généré ici (les chemins des strats, saisis à la main).
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    path.write_text(json.dumps({**old, "map": MAP, "coords": "world", "zones": zones, "macros": MACROS}, indent=2), encoding="utf-8")
    print(f"écrit {path}")


if __name__ == "__main__":
    main()

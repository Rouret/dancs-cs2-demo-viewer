// Calage des radars CS2 (fichiers <map>.txt du jeu) : pos_x / pos_y = coin haut-gauche
// en unités du jeu, scale = unités du jeu par pixel du radar (images 1024 x 1024).
export interface MapCalibration {
  posX: number;
  posY: number;
  scale: number;
  /** Altitude sous laquelle un joueur est au niveau inférieur (Nuke, Vertigo). */
  lowerZ?: number;
}

export const RADAR_SIZE = 1024;

export const MAPS: Record<string, MapCalibration> = {
  de_dust2: { posX: -2476, posY: 3239, scale: 4.4 },
  de_mirage: { posX: -3230, posY: 1713, scale: 5.0 },
  de_inferno: { posX: -2087, posY: 3870, scale: 4.9 },
  de_nuke: { posX: -3453, posY: 2887, scale: 7.0, lowerZ: -495 },
  de_ancient: { posX: -2953, posY: 2164, scale: 5.0 },
  de_anubis: { posX: -2796, posY: 3328, scale: 5.22 },
  de_train: { posX: -2308, posY: 2078, scale: 4.082077 },
  de_overpass: { posX: -4831, posY: 1781, scale: 5.2 },
  de_vertigo: { posX: -3168, posY: 1762, scale: 4.0, lowerZ: 11700 },
  de_cache: { posX: -2000, posY: 3250, scale: 5.5 },
};

const FALLBACK: MapCalibration = { posX: -4096, posY: 4096, scale: 8 };

export function calibration(map: string): MapCalibration {
  return MAPS[map] ?? FALLBACK;
}

/** Coordonnées du jeu -> pixels du radar (0..1024). */
export function toRadar(cal: MapCalibration, x: number, y: number): [number, number] {
  return [(x - cal.posX) / cal.scale, (cal.posY - y) / cal.scale];
}

export function radarUrl(map: string): string {
  return `/radars/${map}.png`;
}

/** « de_mirage » devient « Mirage ». */
export const mapName = (map: string) => {
  const s = map.replace(/^[a-z]+_/, "");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

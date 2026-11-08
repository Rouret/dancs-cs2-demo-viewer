import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";

/**
 * Zones de contrôle T d'une map (data/zones/<map>.json), en coordonnées du jeu.
 * Zones qui se chevauchent : la première de la liste gagne (même règle que scripts/ingest_strats.py).
 */
export interface Zone {
  name: string;
  /** Site de bombe ("A" / "B") : sert à détecter l'engagement T. */
  site: "A" | "B" | null;
  polygon: [number, number][];
  /** Bornes d'altitude, pour les zones superposées (Underpass sous Mid). */
  zMin?: number;
  zMax?: number;
}

/** Chemin type vers un site, suite de zones ou de macros (données de la map, jamais en dur). */
export interface Route {
  name: string;
  /** Macro ou zone d'arrivée. */
  target: string;
  path: string[];
}

export interface ZoneFile {
  map: string;
  coords: "world";
  zones: Zone[];
  /** Zones « macro » pour l'interface (ex. Site A = A Site + Ninja + Fire Box…) : nom → noms des zones qu'elle regroupe. */
  macros?: Record<string, string[]>;
  routes?: Route[];
}

export function inPolygon(poly: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Index de la zone qui contient ce point (-1 si aucune). */
export function zoneOf(zones: Zone[], x: number, y: number, z: number): number {
  return zones.findIndex(
    (zn) => (zn.zMin == null || z >= zn.zMin) && (zn.zMax == null || z <= zn.zMax) && inPolygon(zn.polygon, x, y),
  );
}

interface ZoneState {
  map: string | null;
  zones: Zone[];
  macros: Record<string, string[]>;
  routes: Route[];
  /** F4 : flèches des chemins sur la carte. */
  showRoutes: boolean;
  /** Chemin mis en avant dans la liste F4. */
  route: number | null;
  visible: boolean;
  editing: boolean;
  selected: number | null;
  /** Polygone en cours de dessin. */
  drawing: [number, number][] | null;
  dirty: boolean;
  status: string | null;

  load: (map: string) => Promise<void>;
  save: () => Promise<void>;
  set: (zones: Zone[], selected?: number | null) => void;
  finishDrawing: () => void;
}

export const useZones = create<ZoneState>((set, get) => ({
  map: null,
  zones: [],
  macros: {},
  routes: [],
  showRoutes: false,
  route: null,
  visible: false,
  editing: false,
  selected: null,
  drawing: null,
  dirty: false,
  status: null,

  load: async (map) => {
    set({ map, zones: [], macros: {}, routes: [], route: null, selected: null, drawing: null, dirty: false, status: null });
    try {
      const raw = await invoke<string | null>("zones_load", { map });
      const f: ZoneFile | null = raw ? JSON.parse(raw) : null;
      if (f && f.coords !== "world") throw new Error(`coords inconnues : ${f.coords}`);
      if (get().map === map) set({ zones: f?.zones ?? [], macros: f?.macros ?? {}, routes: f?.routes ?? [], status: f ? null : "Aucune zone pour cette map" });
    } catch (e) {
      set({ status: `Lecture impossible : ${e}` });
    }
  },

  save: async () => {
    const { map, zones, macros, routes } = get();
    if (!map) return;
    const file: ZoneFile = { map, coords: "world", zones, macros, routes };
    try {
      await invoke("zones_save", { map, json: JSON.stringify(file, null, 2) + "\n" });
      set({ dirty: false, status: `Enregistré : data/zones/${map}.json` });
    } catch (e) {
      set({ status: `Échec de l'enregistrement : ${e}` });
    }
  },

  set: (zones, selected) =>
    set((s) => ({ zones, dirty: true, selected: selected === undefined ? s.selected : selected })),

  finishDrawing: () => {
    const { drawing, zones } = get();
    if (!drawing || drawing.length < 3) return set({ drawing: null });
    const name = `Zone ${zones.length + 1}`;
    get().set([...zones, { name, site: null, polygon: drawing }], zones.length);
    set({ drawing: null });
  },
}));

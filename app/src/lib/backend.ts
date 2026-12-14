// Seul point de contact avec Tauri. Pour brancher l'interface sur une autre source de démos,
// c'est le seul fichier à remplacer. La version navigateur (WEB) passe par web.ts ;
// dans un navigateur en développement, les données viennent
// de l'export placé dans /dev-demo (format : docs/demo-export.md).
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import type { ScoutDemo } from "./scouting";
import type { LibraryDemo, MatchInfo } from "./types";
import * as web from "./web";

export const IN_TAURI = "__TAURI_INTERNALS__" in window;
/** Version navigateur publique (`npm run build:web`) : replay 2D et vue Match, sans le reste de l'app. */
export const WEB = import.meta.env.MODE === "web";

/** Étape d'analyse d'une démo. */
export interface ParseStage {
  /** Clé d'étape envoyée par Rust (voir stageText). */
  stage: string;
  done: number;
  next: number;
  sizeMb: number;
}

export interface LibraryProgress {
  done: number;
  total: number;
  failed: number;
}

/** Racine des images de CS2 : servies par Rust dans l'app, public/ dans un navigateur. */
export const CS2_IMAGES = IN_TAURI ? convertFileSrc("", "cs2") : import.meta.env.BASE_URL;
/** Dans la version navigateur, le fond dessiné pour la démo ouverte. */
export const radarUrl = (map: string) => WEB ? web.floorUrl : `${CS2_IMAGES}radars/${map}.png`;

/** Fichiers de CS2 déjà présents sur ce PC (voir assets.rs). */
export interface AssetsStatus {
  images: boolean;
  geometry: boolean;
}

export const assetsStatus = (): Promise<AssetsStatus> => invoke("assets_status");
/** Extrait radars et icônes du CS2 installé, ou de celui du dossier donné. */
export const importCs2 = (folder?: string): Promise<void> => invoke("import_cs2", { folder });
export const downloadGeometry = (): Promise<void> => invoke("download_geometry");

async function devFile(name: string): Promise<Response> {
  const r = await fetch(`/dev-demo/${name}`);
  // Vite renvoie index.html (200) pour un fichier absent
  if (!r.ok || r.headers.get("content-type")?.includes("html")) throw new Error(`/dev-demo/${name} not found (probe --export)`);
  return r;
}
const devBuffer = async (name: string) => (await devFile(name)).arrayBuffer();

/** Ouvre une démo ; les images et la vision des rounds demandées ensuite sont celles de cette démo. */
export const openDemo = async (path: string): Promise<MatchInfo> =>
  WEB ? web.openDemo() : IN_TAURI ? invoke("open_demo", { path }) : (await devFile("info.json")).json();

/** Images d'un round, à lire avec RoundFrames. */
export const roundFrames = (round: number): Promise<ArrayBuffer> =>
  WEB ? web.roundFrames(round) : IN_TAURI ? invoke("round_frames", { round }) : devBuffer(`round_${round}.bin`);

/** Vision d'un round, à lire avec RoundVision. */
export const roundVision = (round: number): Promise<ArrayBuffer> =>
  IN_TAURI ? invoke("round_vision", { round }) : devBuffer(`vision_${round}.bin`);

/** `.mesh` brut de la map de la démo ouverte (AWMH, voir vision.rs). */
export const mapMesh = (map: string): Promise<ArrayBuffer> =>
  IN_TAURI ? invoke("map_mesh") : devBuffer(`${map}.mesh`);

/** Démos de la bibliothèque ; dans un navigateur, celles exportées par `cargo run --bin scout_export`. */
export const loadLibrary = async (): Promise<LibraryDemo[]> =>
  IN_TAURI ? invoke("library") : devFile("library.json").then((r) => r.json(), () => []);

export const addFolder = (folder: string): Promise<LibraryProgress> => invoke("library_add_folder", { folder });

/** En-têtes des démos demandées, pour le scouting. */
export const loadScouting = async (paths: string[]): Promise<ScoutDemo[]> =>
  IN_TAURI ? invoke("scouting", { paths }) : (await devFile("scouting.json")).json();

export const clearCache = (): Promise<void> => invoke("clear_cache");

export const loadZones = (map: string): Promise<string | null> => invoke("zones_load", { map });
export const saveZones = (map: string, json: string): Promise<void> => invoke("zones_save", { map, json });

/** Choix d'une démo sur le disque ; null si annulé. */
export const pickDemo = async (filterName: string): Promise<string | null> =>
  WEB ? web.pickDemo() : IN_TAURI ? open({ multiple: false, filters: [{ name: filterName, extensions: ["dem", "zip"] }] }) : "dev-demo";

/** Choix d'un dossier sur le disque ; null si annulé. */
export const pickFolder = (title: string): Promise<string | null> => open({ directory: true, multiple: false, title });

/** Abonnements : chacun renvoie sa fonction d'arrêt, et ne fait rien dans un navigateur. */
const subscribe = (start: () => Promise<() => void>) => {
  if (!IN_TAURI) return () => {};
  const un = start();
  return () => void un.then((f) => f());
};

export const onParseProgress = (cb: (p: ParseStage) => void) =>
  WEB ? web.onParseProgress(cb) : subscribe(() => listen<ParseStage>("parse-progress", (e) => cb(e.payload)));

export const onLibraryProgress = (cb: (p: LibraryProgress) => void) =>
  subscribe(() => listen<LibraryProgress>("library-progress", (e) => cb(e.payload)));

export const onGeometryProgress = (cb: (done: number) => void) =>
  subscribe(() => listen<number>("geometry-progress", (e) => cb(e.payload)));

/** Fichiers glissés sur la fenêtre : `hover` au survol (puis false à la sortie ou au dépôt), `drop` au dépôt. */
export const onFileDrop = (hover: (over: boolean) => void, drop: (paths: string[]) => void) =>
  WEB ? web.onFileDrop(hover, drop) : subscribe(() =>
    getCurrentWebview().onDragDropEvent((e) => {
      hover(e.payload.type === "over" || e.payload.type === "enter");
      if (e.payload.type === "drop") drop(e.payload.paths);
    }),
  );

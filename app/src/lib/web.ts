// Version navigateur : la démo choisie est analysée sur place par un Worker, sans rien envoyer.
import type { ParseStage } from "./backend";
import { drawFloor } from "./floor";
import type { MatchInfo } from "./types";
import type { WebMessage } from "./web.worker";

let file: File | null = null;
let rounds: ArrayBuffer[] = [];
/** Fond de carte de la démo ouverte (voir floor.ts). */
export let floorUrl = "";
let worker: Worker | null = null;
let onProgress: (p: ParseStage) => void = () => {};

/** Retient le fichier pour openDemo et renvoie son nom, qui tient lieu de chemin. */
function keep(f: File | undefined): string | null {
  if (!f) return null;
  file = f;
  return f.name;
}

export function pickDemo(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".dem";
    input.onchange = () => resolve(keep(input.files?.[0]));
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Un Worker par démo : l'arrêter rend d'un coup les 2 à 3 Go du moteur. */
export async function openDemo(): Promise<MatchInfo> {
  worker?.terminate();
  const demo = file;
  if (!demo || !/\.dem$/i.test(demo.name)) throw new Error("webNotDemo");
  const w = (worker = new Worker(new URL("./web.worker.ts", import.meta.url), { type: "module" }));
  rounds = [];
  const info = await new Promise<MatchInfo>((resolve, reject) => {
    let info: MatchInfo;
    w.onmessage = ({ data: m }: MessageEvent<WebMessage>) => {
      if (m.kind === "progress") onProgress(JSON.parse(m.json));
      else if (m.kind === "info") info = JSON.parse(m.json);
      else if (m.kind === "round") rounds.push(m.frames);
      else if (m.kind === "error") reject(new Error(m.error));
      else resolve({ ...info, id: demo.name, fileName: demo.name });
    };
    w.onerror = (e) => reject(new Error(e.message || "webMemory"));
    w.postMessage(demo);
  }).finally(() => w.terminate());
  URL.revokeObjectURL(floorUrl);
  floorUrl = await drawFloor(info, rounds);
  return info;
}

export async function roundFrames(round: number): Promise<ArrayBuffer> {
  const frames = rounds[round];
  if (!frames) throw new Error("noDemoOpen");
  return frames;
}

export function onParseProgress(cb: (p: ParseStage) => void) {
  onProgress = cb;
  return () => void (onProgress = () => {});
}

/** Fichiers glissés sur la page (même contrat que la version Tauri). */
export function onFileDrop(hover: (over: boolean) => void, drop: (paths: string[]) => void) {
  const stop = new AbortController();
  const on = (type: "dragover" | "dragleave" | "drop", f: (e: DragEvent) => void) =>
    window.addEventListener(type, f, { signal: stop.signal });
  on("dragover", (e) => {
    e.preventDefault(); // sans quoi le navigateur ouvre le fichier
    hover(true);
  });
  on("dragleave", (e) => e.relatedTarget === null && hover(false));
  on("drop", (e) => {
    e.preventDefault();
    hover(false);
    const name = keep(e.dataTransfer?.files[0]);
    if (name) drop([name]);
  });
  return () => stop.abort();
}

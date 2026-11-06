import { invoke } from "@tauri-apps/api/core";
import { IN_TAURI } from "./store";
import { MatchInfo } from "./types";

/**
 * Cônes de vision d'un round, tels qu'envoyés par Rust (vision.rs) :
 * [1er tick, nb d'images, ticks par image, rayons, champ de vision, puis images * joueurs * rayons].
 * Rayon i à l'angle yaw - fov/2 + i * fov / (rayons - 1) ; 0 = joueur mort ou absent.
 */
export class RoundVision {
  readonly firstTick: number;
  readonly count: number;
  readonly step: number;
  readonly rays: number;
  readonly fov: number;
  private readonly data: Float32Array;

  constructor(buf: ArrayBuffer, private readonly players: number) {
    const all = new Float32Array(buf);
    [this.firstTick, this.count, this.step, this.rays, this.fov] = all;
    this.data = all.subarray(5);
  }

  /** Distances (unités du jeu) interpolées au tick, écrites dans out. false si aucune donnée. */
  at(slot: number, tick: number, out: Float32Array): boolean {
    const f = (tick - this.firstTick) / this.step;
    if (f < 0 || f > this.count - 1) return false;
    const i0 = Math.floor(f);
    const i1 = Math.min(this.count - 1, i0 + 1);
    const t = f - i0;
    const n = this.rays;
    const b0 = (i0 * this.players + slot) * n;
    const b1 = (i1 * this.players + slot) * n;
    const d = this.data;
    if (d[b0] === 0 && d[b1] === 0) return false;
    // pas d'interpolation depuis / vers un joueur mort (distances à 0)
    const a = d[b1] === 0 ? 0 : d[b0] === 0 ? 1 : t;
    for (let k = 0; k < n; k++) out[k] = d[b0 + k] + (d[b1 + k] - d[b0 + k]) * a;
    return true;
  }
}

const cache = new Map<string, Promise<RoundVision>>();

/** Vision d'un round, calculée par Rust en tâche de fond (mise en cache, échecs non gardés). */
export function loadVision(info: MatchInfo, round: number): Promise<RoundVision> {
  const key = `${info.id}:${round}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const buf = IN_TAURI
        ? await invoke<ArrayBuffer>("round_vision", { round })
        : await fetch(`/dev-demo/vision_${round}.bin`).then((r) => {
            // Vite renvoie index.html (200) pour un fichier absent
            if (!r.ok || r.headers.get("content-type")?.includes("html"))
              throw new Error("Vision non exportée pour ce round (probe --export)");
            return r.arrayBuffer();
          });
      return new RoundVision(buf, info.players.length);
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    // ~7 Mo par round : on ne garde que les derniers
    if (cache.size > 4) cache.delete(cache.keys().next().value!);
  }
  return p;
}

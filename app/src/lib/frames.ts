import { FLAG, MatchInfo, PlayerState } from "./types";

/**
 * Images de positions d'un round, telles qu'envoyées par Rust :
 * [tick de la 1re image, nombre d'images, puis images * joueurs * champs].
 */
export class RoundFrames {
  readonly firstTick: number;
  readonly count: number;
  private readonly data: Float32Array;
  private readonly stride: number;

  constructor(buf: ArrayBuffer, private readonly info: MatchInfo) {
    const all = new Float32Array(buf);
    this.firstTick = all[0];
    this.count = all[1];
    this.data = all.subarray(2);
    this.stride = info.players.length * info.playerFields;
  }

  get lastTick(): number {
    return this.firstTick + (this.count - 1) * this.info.frameStep;
  }

  private base(frame: number, slot: number): number {
    return frame * this.stride + slot * this.info.playerFields;
  }

  /** Position seule, interpolée (utilisée en boucle par le rendu, sans allocation d'objet). */
  position(slot: number, tick: number, out: Float32Array): boolean {
    const f = (tick - this.firstTick) / this.info.frameStep;
    const i0 = Math.max(0, Math.min(this.count - 1, Math.floor(f)));
    const i1 = Math.min(this.count - 1, i0 + 1);
    const a = Math.max(0, Math.min(1, f - i0));
    const d = this.data;
    const b0 = this.base(i0, slot);
    const b1 = this.base(i1, slot);
    const fl0 = d[b0 + 7];
    if (fl0 === 0) return false;
    // Pas d'interpolation à travers une mort / réapparition (téléportation).
    const alive0 = (fl0 & FLAG.ALIVE) !== 0;
    const alive1 = (d[b1 + 7] & FLAG.ALIVE) !== 0;
    const t = alive0 === alive1 ? a : 0;
    out[0] = d[b0] + (d[b1] - d[b0]) * t;
    out[1] = d[b0 + 1] + (d[b1 + 1] - d[b0 + 1]) * t;
    out[2] = d[b0 + 2] + (d[b1 + 2] - d[b0 + 2]) * t;
    out[3] = lerpAngle(d[b0 + 3], d[b1 + 3], t);
    out[4] = fl0;
    out[5] = d[b0 + 4];
    return true;
  }

  /** Nom de l'arme en main à ce tick. */
  weaponAt(slot: number, tick: number): string {
    const f = Math.round((tick - this.firstTick) / this.info.frameStep);
    const b = this.base(Math.max(0, Math.min(this.count - 1, f)), slot);
    return this.info.items[this.data[b + 8]] ?? "";
  }

  /** Le joueur a-t-il cet objet (index dans info.items) dans son inventaire à ce tick ? */
  hasItem(slot: number, tick: number, item: number): boolean {
    const f = Math.round((tick - this.firstTick) / this.info.frameStep);
    const b = this.base(Math.max(0, Math.min(this.count - 1, f)), slot);
    for (let k = 0; k < this.info.invSlots; k++) if (this.data[b + 9 + k] === item) return true;
    return false;
  }

  /** État complet d'un joueur à un tick. */
  state(slot: number, tick: number): PlayerState {
    const p = new Float32Array(6);
    const present = this.position(slot, tick, p);
    const f = Math.round((tick - this.firstTick) / this.info.frameStep);
    const b = this.base(Math.max(0, Math.min(this.count - 1, f)), slot);
    const d = this.data;
    const flags = d[b + 7];
    const items = this.info.items;
    const inventory: string[] = [];
    for (let k = 0; k < this.info.invSlots; k++) {
      const it = d[b + 9 + k];
      if (it > 0) inventory.push(items[it]);
    }
    return {
      present,
      x: p[0],
      y: p[1],
      z: p[2],
      yaw: p[3],
      hp: d[b + 4],
      armor: d[b + 5],
      money: d[b + 6],
      flags,
      alive: (flags & FLAG.ALIVE) !== 0 && d[b + 4] > 0,
      side: flags & FLAG.CT ? "CT" : flags & FLAG.T ? "T" : null,
      weapon: items[d[b + 8]] ?? "",
      inventory,
    };
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + 540) % 360) - 180;
  return a + diff * t;
}

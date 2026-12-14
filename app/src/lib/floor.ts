// Fond de carte de la version navigateur, qui n'a pas les radars de CS2 : le sol est dessiné là où
// les joueurs de la démo sont passés. Une zone où personne n'est allé reste donc vide.
import { RoundFrames } from "./frames";
import { calibration, RADAR_SIZE, toRadar } from "./maps";
import { FLAG, type MatchInfo } from "./types";

/** Largeur du trait, en unités du jeu : deux joueurs de front. */
const WIDTH = 72;
/** Une position toutes les 8 ticks ; au-delà de MAX_STEP unités, ce n'est pas une course mais une téléportation. */
const STEP = 8;
const MAX_STEP = 120;

/** URL d'une image calée comme le radar de la map (RADAR_SIZE de côté). À libérer avec URL.revokeObjectURL. */
export async function drawFloor(info: MatchInfo, rounds: ArrayBuffer[]): Promise<string> {
  const cal = calibration(info.map);
  const tracks = new Path2D();
  const p = new Float32Array(6);
  for (const buf of rounds) {
    const f = new RoundFrames(buf, info);
    for (let slot = 0; slot < info.players.length; slot++) {
      let last: [number, number] | null = null;
      for (let t = f.firstTick; t <= f.lastTick; t += STEP) {
        if (!f.position(slot, t, p) || !(p[4] & FLAG.ALIVE)) {
          last = null;
          continue;
        }
        const at = toRadar(cal, p[0], p[1]);
        const gap = last ? Math.hypot(at[0] - last[0], at[1] - last[1]) * cal.scale : Infinity;
        if (gap < 8) continue; // immobile : rien de neuf à tracer
        if (gap > MAX_STEP) tracks.moveTo(...at);
        tracks.lineTo(...at);
        last = at;
      }
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = RADAR_SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.lineCap = ctx.lineJoin = "round";
  const token = getComputedStyle(document.documentElement);
  // bord puis sol : le second trait, plus fin, laisse un liseré autour des zones de jeu
  for (const [color, extra] of [["--faint", 3], ["--raised", 0]] as const) {
    ctx.strokeStyle = token.getPropertyValue(color);
    ctx.lineWidth = WIDTH / cal.scale + extra;
    ctx.stroke(tracks);
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
  return blob ? URL.createObjectURL(blob) : "";
}

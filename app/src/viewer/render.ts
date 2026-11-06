import { RoundFrames } from "../lib/frames";
import { MapCalibration } from "../lib/maps";
import { canvasIcon } from "../lib/icons";
import { RoundVision } from "../lib/vision";
import { BombEvent, FLAG, Kill, MatchInfo, Nade, NadeKind } from "../lib/types";

export const COLORS = {
  ct: "#5aa9ff",
  t: "#f2a93b",
  ctDim: "rgba(90,169,255,0.55)",
  tDim: "rgba(242,169,59,0.55)",
  outline: "#0b0f14",
  text: "#f4f6f8",
  bomb: "#ff4d4d",
  nade: {
    smoke: "#d5dbe3",
    flash: "#ffffff",
    he: "#ff6161",
    molotov: "#ff8a2a",
    decoy: "#b48cff",
  } as Record<NadeKind, string>,
};

/** Rayons d'effet en unités du jeu. */
export const SMOKE_RADIUS = 144;
export const FIRE_RADIUS = 120;

export interface Camera {
  /** Pixels écran par pixel radar. */
  scale: number;
  /** Point du radar (en pixels radar) au centre de l'écran. */
  cx: number;
  cy: number;
}

export interface Layers {
  names: boolean;
  trails: boolean;
  deaths: boolean;
  /** Arme en main sous chaque joueur. */
  weapons: boolean;
  /** Stuff disponible sous chaque joueur : armes et grenades hors arme en main. */
  inventory: boolean;
  /** Portée réelle des sons émis : pas, sauts, armes. */
  sounds: boolean;
  /** Cône de vision coupé par les murs et les smokes. */
  vision: boolean;
  /** Cône du joueur sélectionné seulement. */
  visionSelectedOnly: boolean;
  /** Vue 3D (MapView3D) à la place de la carte 2D. */
  view3d: boolean;
  /** En 3D, suivi d'un joueur en caméra derrière l'épaule (sinon vue de dessus). */
  tps: boolean;
}

/** Données d'un round préparées une fois (et non à chaque image). */
export interface RoundScene {
  kills: (Kill & { vx: number; vy: number; vz: number; ax: number; ay: number; az: number; aSide: number; vSide: number })[];
  nades: Nade[];
  bomb: BombEvent[];
  c4Item: number;
  /** C4 au sol avant la pose : de `from` à `to`, à la position du dernier porteur. */
  drops: { from: number; to: number; x: number; y: number; z: number }[];
  /** Flashs subis : joueur aveuglé de `from` à `to`. */
  blinds: { from: number; to: number; player: number }[];
  /** Sons du round, position déjà résolue. */
  sounds: { tick: number; x: number; y: number; z: number; radius: number; step: boolean; side: number }[];
  /** Balles tirées à travers une smoke, origine du tireur déjà résolue. */
  smokeShots: { tick: number; player: number; smoke: Nade; x: number; y: number; z: number; yaw: number; side: number }[];
}

export function prepareScene(info: MatchInfo, round: number, frames: RoundFrames): RoundScene {
  const tmp = new Float32Array(6);
  const kills = info.kills
    .filter((k) => k.round === round)
    .map((k) => {
      let vx = NaN, vy = NaN, vz = NaN, ax = NaN, ay = NaN, az = NaN, aSide = 0, vSide = 0;
      // Position juste avant la mort (au tick du kill le joueur est déjà marqué mort).
      if (k.victim !== null && frames.position(k.victim, k.tick - 2, tmp)) {
        vx = tmp[0]; vy = tmp[1]; vz = tmp[2]; vSide = tmp[4];
      }
      if (k.attacker !== null && frames.position(k.attacker, k.tick, tmp)) {
        ax = tmp[0]; ay = tmp[1]; az = tmp[2]; aSide = tmp[4];
      }
      return { ...k, vx, vy, vz, ax, ay, az, aSide, vSide };
    });
  const r = info.rounds[round];
  const sounds: RoundScene["sounds"] = [];
  const sd = info.sounds ?? [];
  for (let i = 0; i < sd.length; i += 4) {
    const t = sd[i];
    if (t < r.startTick || t > r.officialEndTick) continue;
    if (!frames.position(sd[i + 1], t, tmp)) continue;
    sounds.push({ tick: t, x: tmp[0], y: tmp[1], z: tmp[2], radius: sd[i + 2], step: sd[i + 3] === 1, side: tmp[4] });
  }
  const smokeShots: RoundScene["smokeShots"] = [];
  const ss = info.smokeShots ?? [];
  for (let i = 0; i < ss.length; i += 4) {
    const smoke = info.nades[ss[i + 2]];
    if (smoke?.round !== round || !frames.position(ss[i + 1], ss[i], tmp)) continue;
    smokeShots.push({ tick: ss[i], player: ss[i + 1], smoke, x: tmp[0], y: tmp[1], z: tmp[2], yaw: ss[i + 3], side: tmp[4] });
  }
  const blinds: RoundScene["blinds"] = [];
  const bl = info.blinds ?? [];
  for (let i = 0; i < bl.length; i += 4) {
    if (bl[i] < r.startTick || bl[i] > r.officialEndTick || bl[i + 3] <= 0) continue;
    blinds.push({ from: bl[i], to: bl[i] + bl[i + 3] * info.tickrate, player: bl[i + 1] });
  }
  const bomb = info.bomb.filter((b) => b.tick >= r.startTick && b.tick <= r.officialEndTick);
  const c4Item = info.items.indexOf("C4 Explosive");
  return {
    sounds,
    smokeShots,
    blinds,
    drops: c4Drops(frames, c4Item, bomb.find((b) => b.kind === "plant")?.tick ?? frames.lastTick, info),
    kills,
    nades: info.nades.filter((n) => n.round === round),
    bomb,
    c4Item,
  };
}

/**
 * Périodes où la C4 n'est dans aucun inventaire avant la pose.
 * shortcut: position = dernier porteur au moment où il la perd (une C4 lancée atterrit un peu
 * plus loin) ; parser l'entité C4 côté Rust si la précision devient gênante.
 */
function c4Drops(frames: RoundFrames, c4: number, until: number, info: MatchInfo): RoundScene["drops"] {
  const drops: RoundScene["drops"] = [];
  if (c4 <= 0) return drops;
  const tmp = new Float32Array(6);
  const n = info.players.length;
  let holder = -1;
  let open: RoundScene["drops"][number] | null = null;
  for (let t = frames.firstTick; t < until; t += info.frameStep) {
    let h = -1;
    for (let s = 0; s < n && h < 0; s++) if (frames.hasItem(s, t, c4)) h = s;
    if (h < 0 && holder >= 0 && frames.position(holder, t - info.frameStep, tmp)) {
      open = { from: t, to: until, x: tmp[0], y: tmp[1], z: tmp[2] };
      drops.push(open);
    } else if (h >= 0 && open) {
      open.to = t;
      open = null;
    }
    holder = h;
  }
  return drops;
}

export interface DrawArgs {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  cam: Camera;
  fitScale: number;
  cal: MapCalibration;
  radar: HTMLImageElement | null;
  info: MatchInfo;
  frames: RoundFrames;
  scene: RoundScene;
  /** Cônes de vision du round (null tant qu'ils ne sont pas calculés). */
  vision: RoundVision | null;
  tick: number;
  selected: number | null;
  hovered: number | null;
  layers: Layers;
  /** Positions écran des joueurs dessinés (pour le clic). */
  hits: { slot: number; x: number; y: number; r: number }[];
}

export const sideColor = (flags: number, dim = false) =>
  flags & FLAG.CT ? (dim ? COLORS.ctDim : COLORS.ct) : flags & FLAG.T ? (dim ? COLORS.tDim : COLORS.t) : "#9aa4b1";

// Smokes cassées : miroir des constantes de vision.rs. Tirer dans une smoke ne la casse
// pas (les balles y font des trous trop petits pour voir) : seules les traçantes sont dessinées.
const HE_HOLE_RADIUS = 130;
const HE_HOLE_TICKS = 192;

/** Trous des HE (unités du jeu) dans une smoke, comme le calcul de vision Rust. */
export function heHoles(n: Nade, tick: number, scene: RoundScene) {
  const holes: { x: number; y: number; r: number }[] = [];
  for (const g of scene.nades) {
    if (g.kind !== "he" || g.detonateTick === null || g.detonateTick < n.detonateTick!) continue;
    const age = tick - g.detonateTick;
    if (age < 0 || age >= HE_HOLE_TICKS) continue;
    if (Math.hypot(g.x - n.x, g.y - n.y) >= SMOKE_RADIUS + HE_HOLE_RADIUS || Math.abs(g.z - n.z) >= 200) continue;
    holes.push({ x: g.x, y: g.y, r: HE_HOLE_RADIUS * Math.min(1, 2 * (1 - age / HE_HOLE_TICKS)) });
  }
  return holes;
}

export function throwerFlags(frames: RoundFrames, slot: number, tick: number): number {
  const t = new Float32Array(6);
  return frames.position(slot, tick, t) ? t[4] : 0;
}

export function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  size = 11,
  bold = false,
) {
  ctx.font = `${bold ? 700 : 600} ${size}px Inter, "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(8,10,14,0.9)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function timerLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  seconds: number,
  radius: number,
  alpha: number,
  color = "#fff",
) {
  if (radius < 18 || seconds <= 0) return;
  ctx.globalAlpha = alpha;
  ctx.font = `700 ${Math.min(14, radius / 2.4)}px Inter, "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(Math.ceil(seconds).toString(), x, y);
  ctx.globalAlpha = 1;
}

export function bombIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, alpha: number, dpr = 1) {
  const s = Math.max(4, size);
  const icon = canvasIcon("c4", color, s * 1.9 * dpr);
  if (icon) {
    const w = icon.width / dpr, h = icon.height / dpr;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "rgba(8,10,14,0.8)";
    ctx.beginPath();
    ctx.arc(x, y, Math.max(w, h) * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(icon, x - w / 2, y - h / 2, w, h);
    ctx.globalAlpha = 1;
    return;
  }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.strokeStyle = COLORS.outline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x - s * 0.8, y - s * 0.55, s * 1.6, s * 1.1, 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#1a0d0d";
  ctx.fillRect(x - s * 0.45, y - s * 0.2, s * 0.9, s * 0.4);
  ctx.globalAlpha = 1;
}

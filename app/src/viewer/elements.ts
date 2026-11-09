/**
 * Ce qui est dessiné sur la carte. Chaque élément (smokes, grenades, joueurs…) est écrit UNE fois,
 * contre l'interface Painter (painter.ts), et s'affiche donc à l'identique en 2D et en 3D :
 *  - la lecture des événements (« la smoke est-elle active à ce tick, à quelle taille ? ») est
 *    dans les fonctions `…At` ;
 *  - le dessin passe par les primitives du Painter (formes du monde et overlays écran).
 * Pour ajouter quelque chose sur la carte : un élément dans ELEMENTS. S'il faut une forme que le
 * Painter n'a pas, on l'ajoute à l'interface, et les deux rendus doivent l'implémenter.
 */
import { RoundFrames } from "../lib/frames";
import { canvasIcon, itemIcon, NADE_ICONS } from "../lib/icons";
import { RADAR_SIZE } from "../lib/maps";
import { m } from "../i18n/viewer";
import { RoundVision } from "../lib/vision";
import { FLAG, flashLevel, flashLevelLabel, MatchInfo, Nade } from "../lib/types";
import { Canvas2DPainter, Painter } from "./painter";
import {
  bombIcon, COLORS, DrawArgs, FIRE_RADIUS, heHoles, label, Layers, RoundScene, sideColor, SMOKE_RADIUS,
  throwerFlags, timerLabel,
} from "./render";

/** Ce que les éléments lisent, identique en 2D et en 3D. */
export interface DrawContext {
  info: MatchInfo;
  frames: RoundFrames;
  scene: RoundScene;
  vision: RoundVision | null;
  tick: number;
  /** Ticks par seconde. */
  tr: number;
  selected: number | null;
  hovered: number | null;
  layers: Layers;
  /** Positions écran des joueurs dessinés, remplies par l'élément joueurs (pour le clic). */
  hits: Hit[];
}

export interface Hit {
  slot: number;
  x: number;
  y: number;
  r: number;
}

export interface MapElement {
  name: string;
  /** Option d'affichage qui l'active (toujours affiché sinon). */
  layer?: keyof Layers;
  draw(p: Painter, c: DrawContext): void;
}

/** Hauteurs au-dessus des pieds (ignorées en 2D). */
const EYE = 64;
const CHEST = 48;
const SMOKE_CENTER = 40;

// ---------------------------------------------------------------- lecture des événements

function smokeAt(n: Nade, tick: number, tr: number) {
  if (n.kind !== "smoke" || n.detonateTick === null) return null;
  const end = n.endTick ?? n.detonateTick + 18 * tr;
  if (tick < n.detonateTick || tick > end) return null;
  return { end, grow: Math.min(1, (tick - n.detonateTick) / 40), fade: Math.min(1, (end - tick) / 64) };
}

function fireAt(n: Nade, tick: number, tr: number) {
  if (n.kind !== "molotov" || n.detonateTick === null) return null;
  const end = n.endTick ?? n.detonateTick + 7 * tr;
  if (tick < n.detonateTick || tick > end) return null;
  return { end, fade: Math.min(1, (tick - n.detonateTick) / 16, (end - tick) / 32) };
}

/** Onde d'explosion flash / HE (0,4 s) : rayon en unités du jeu et avancement f (0 à 1). */
function burstAt(n: Nade, tick: number) {
  if ((n.kind !== "flash" && n.kind !== "he") || n.detonateTick === null) return null;
  const age = tick - n.detonateTick;
  if (age < 0 || age > 26) return null;
  const f = age / 26;
  return { f, r: (n.kind === "he" ? 220 : 160) * (0.25 + 0.75 * f) };
}

/** Grenade en vol : dernier point passé (index dans path) et position interpolée. */
function flightAt(n: Nade, tick: number) {
  const p = n.path;
  if (p.length < 4 || tick < p[0] || tick > p[p.length - 4]) return null;
  let i = 0;
  while (i + 4 < p.length && p[i + 4] <= tick) i += 4;
  let x = p[i + 1], y = p[i + 2], z = p[i + 3];
  if (i + 4 < p.length) {
    const f = (tick - p[i]) / Math.max(1, p[i + 4] - p[i]);
    x += (p[i + 5] - x) * f;
    y += (p[i + 6] - y) * f;
    z += (p[i + 7] - z) * f;
  }
  return { i, x, y, z };
}

/** Opacité d'une ligne de kill récente (1,5 s), ou null. */
function killLineAt(kl: RoundScene["kills"][number], tick: number, tr: number) {
  const age = tick - kl.tick;
  if (age < 0 || age > 1.5 * tr || Number.isNaN(kl.ax) || Number.isNaN(kl.vx)) return null;
  return 1 - age / (1.5 * tr);
}

/** Traçante d'une balle à travers une smoke (0,2 s) : direction, longueur, opacité. */
function smokeShotAt(s: RoundScene["smokeShots"][number], n: Nade, tick: number) {
  const age = tick - s.tick;
  if (s.smoke !== n || age < 0 || age > 12) return null;
  const yaw = (s.yaw * Math.PI) / 180;
  const dx = Math.cos(yaw), dy = Math.sin(yaw);
  const lx = n.x - s.x, ly = n.y - s.y;
  const b = lx * dx + ly * dy;
  const len = b + Math.sqrt(Math.max(0, b * b - (lx * lx + ly * ly - SMOKE_RADIUS ** 2))) + 60;
  return { dx, dy, len, alpha: 0.8 * (1 - age / 12) };
}

/** Son : avancement (0 à 1) de son cercle, qui s'estompe en 0,5 s. */
function soundAt(snd: RoundScene["sounds"][number], tick: number, tr: number) {
  const life = 0.5 * tr;
  const age = tick - snd.tick;
  return age < 0 || age > life ? null : age / life;
}

type BombState =
  | { kind: "ticking"; x: number; y: number; z: number; remaining: number; pulse: number }
  | { kind: "exploding"; x: number; y: number; z: number; f: number }
  | { kind: "done"; x: number; y: number; z: number; defused: boolean }
  | { kind: "dropped"; x: number; y: number; z: number }
  | null;

function bombAt(scene: RoundScene, tick: number, tr: number): BombState {
  const plant = scene.bomb.find((b) => b.kind === "plant" && b.tick <= tick);
  if (!plant) {
    const drop = scene.drops.find((d) => tick >= d.from && tick < d.to);
    return drop ? { kind: "dropped", x: drop.x, y: drop.y, z: drop.z } : null;
  }
  const { x, y, z } = plant;
  const after = scene.bomb.find((b) => (b.kind === "defuse" || b.kind === "explode") && b.tick >= plant.tick);
  if (after && tick >= after.tick) {
    const age = tick - after.tick;
    if (after.kind === "explode" && age < 1.2 * tr) return { kind: "exploding", x, y, z, f: age / (1.2 * tr) };
    return { kind: "done", x, y, z, defused: after.kind === "defuse" };
  }
  const remaining = 40 - (tick - plant.tick) / tr;
  return { kind: "ticking", x, y, z, remaining, pulse: 0.5 + 0.5 * Math.sin((tick / tr) * Math.PI * (remaining < 10 ? 6 : 2)) };
}

function blindAt(scene: RoundScene, slot: number, tick: number, tr: number) {
  const b = scene.blinds.find((b) => b.player === slot && tick >= b.from && tick < b.to);
  if (!b) return null;
  const lvl = flashLevel((b.to - b.from) / tr);
  return { lvl, force: lvl === "blanc" ? 1 : lvl === "flashé" ? 0.6 : 0.3, left: Math.min(1, (b.to - tick) / (2 * tr)) };
}

const pos = new Float32Array(6);
const trailPos = new Float32Array(6);
const TRAIL_S = 4; // s : longueur de la traînée derrière chaque joueur (calque Trajectoires)
/** Joueurs vivants à ce tick, le sélectionné en dernier (par-dessus). `p` est réécrit à chaque appel. */
function forEachAlive(c: DrawContext, fn: (slot: number, p: Float32Array) => void) {
  const n = c.info.players.length;
  const order: number[] = [];
  for (let s = 0; s < n; s++) if (s !== c.selected) order.push(s);
  if (c.selected !== null) order.push(c.selected);
  for (const s of order) {
    if (!c.frames.position(s, c.tick, pos) || !(pos[4] & FLAG.ALIVE) || pos[5] <= 0) continue;
    fn(s, pos);
  }
}

/** Icônes du stuff hors arme en main (et hors C4, couteau). */
function stuffIcons(frames: RoundFrames, slot: number, tick: number, ih: number, dpr: number) {
  const inHand = frames.weaponAt(slot, tick);
  return frames
    .state(slot, tick)
    .inventory.filter((it) => it !== inHand && it !== "C4 Explosive")
    .map(itemIcon)
    .filter((n): n is string => n !== null && !n.startsWith("knife") && n !== "bayonet")
    .map((n) => canvasIcon(n, "#cfd6de", ih * dpr))
    .filter((ic) => ic !== null);
}

/** Pastille sombre derrière une icône ou un groupe d'icônes, pour rester lisible partout. */
function backdrop(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = "rgba(8,10,14,0.62)";
  ctx.beginPath();
  ctx.roundRect(x - w / 2 - 3, y - h / 2 - 2, w + 6, h + 4, 3);
  ctx.fill();
}

// ---------------------------------------------------------------- éléments

export const ELEMENTS: MapElement[] = [
  {
    name: "vision",
    layer: "vision",
    draw(p, c) {
      const v = c.vision;
      if (!v) return;
      const buf = new Float32Array(v.rays);
      forEachAlive(c, (s, pp) => {
        if (!v.at(s, c.tick, buf)) return;
        const [x, y, z0, yaw] = pp;
        const z = z0 + EYE;
        const pts = [x, y, z];
        for (let i = 0; i < v.rays; i++) {
          const a = ((yaw - v.fov / 2 + (v.fov * i) / (v.rays - 1)) * Math.PI) / 180;
          pts.push(x + Math.cos(a) * buf[i], y + Math.sin(a) * buf[i], z);
        }
        const color = sideColor(pp[4]);
        const isSel = s === c.selected;
        p.polygon(pts, { fill: color, fillAlpha: isSel ? 0.26 : 0.11, ...(isSel && { stroke: color, strokeAlpha: 0.7, width: 1.2 }) });
      });
    },
  },
  {
    name: "molotovs",
    draw(p, c) {
      for (const n of c.scene.nades) {
        const s = fireAt(n, c.tick, c.tr);
        if (!s) continue;
        p.circle(n.x, n.y, n.z, FIRE_RADIUS, {
          fill: "#ff7a24", fillAlpha: 0.4 * s.fade, stroke: "#ff6e28", strokeAlpha: 0.8 * s.fade, width: 1.2,
        });
        const secs = (s.end - c.tick) / c.tr;
        p.overlay(n.x, n.y, n.z, (ctx, x, y, k) => timerLabel(ctx, x, y, secs, FIRE_RADIUS * k, s.fade));
      }
    },
  },
  {
    name: "smokes",
    draw(p, c) {
      const { tick, tr, scene } = c;
      for (const n of scene.nades) {
        const s = smokeAt(n, tick, tr);
        if (!s) continue;
        const r = SMOKE_RADIUS * (0.55 + 0.45 * s.grow);
        const holes = heHoles(n, tick, scene);
        const broken = holes.length > 0;
        const thrower = n.thrower !== null ? throwerFlags(c.frames, n.thrower, n.detonateTick!) : 0;
        p.sphere(n.x, n.y, n.z + SMOKE_CENTER, r, {
          fill: "#c8cfd8", fillAlpha: (broken ? 0.4 : 0.62) * s.fade,
          stroke: sideColor(thrower), strokeAlpha: 0.85 * s.fade, width: 1.5, dash: broken ? [4, 3] : undefined,
        }, holes);
        const secs = (s.end - tick) / tr;
        p.overlay(n.x, n.y, n.z + SMOKE_CENTER, (ctx, x, y, k) => {
          timerLabel(ctx, x, y, secs, r * k, s.fade, "#1b2129");
          if (broken && r * k >= 18) label(ctx, m("smokeBroken"), x, y + Math.min(r * k * 0.55, 18), "#ffd36b", 10, true);
        });
        // balles qui traversent la smoke : traçantes de 0,2 s
        for (const sh of scene.smokeShots) {
          const t = smokeShotAt(sh, n, tick);
          if (!t) continue;
          const z = sh.z + EYE;
          p.line([sh.x, sh.y, z, sh.x + t.dx * t.len, sh.y + t.dy * t.len, z], { stroke: sideColor(sh.side), strokeAlpha: t.alpha, width: 1.2 });
        }
      }
    },
  },
  {
    name: "sons",
    layer: "sounds",
    draw(p, c) {
      for (const snd of c.scene.sounds) {
        const f = soundAt(snd, c.tick, c.tr);
        if (f === null) continue;
        const color = sideColor(snd.side);
        p.circle(snd.x, snd.y, snd.z, snd.radius * (0.92 + 0.08 * f), {
          stroke: color, strokeAlpha: (snd.step ? 0.42 : 0.55) * (1 - f), width: snd.step ? 1.2 : 1.6,
          dash: snd.step ? undefined : [5, 4],
          ...(snd.step && { fill: color, fillAlpha: 0.05 * (1 - f) }),
        });
      }
    },
  },
  {
    name: "morts",
    layer: "deaths",
    draw(p, c) {
      for (const kl of c.scene.kills) {
        if (c.tick < kl.tick || Number.isNaN(kl.vx)) continue;
        const color = sideColor(kl.vSide, true);
        const s = p.pr * 0.62;
        p.overlay(kl.vx, kl.vy, kl.vz, (ctx, x, y) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(x - s, y - s);
          ctx.lineTo(x + s, y + s);
          ctx.moveTo(x + s, y - s);
          ctx.lineTo(x - s, y + s);
          ctx.stroke();
        });
      }
    },
  },
  {
    name: "lignes de kill",
    draw(p, c) {
      for (const kl of c.scene.kills) {
        const alpha = killLineAt(kl, c.tick, c.tr);
        if (alpha === null) continue;
        p.line([kl.ax, kl.ay, kl.az + EYE, kl.vx, kl.vy, kl.vz + CHEST], { stroke: sideColor(kl.aSide), strokeAlpha: alpha, width: 2, dash: [6, 4] });
      }
    },
  },
  {
    name: "grenades en vol",
    draw(p, c) {
      for (const n of c.scene.nades) {
        const f = flightAt(n, c.tick);
        if (!f) continue;
        const color = COLORS.nade[n.kind];
        if (c.layers.trails) {
          const pts: number[] = [];
          for (let j = 0; j <= f.i; j += 4) pts.push(n.path[j + 1], n.path[j + 2], n.path[j + 3]);
          pts.push(f.x, f.y, f.z);
          p.line(pts, { stroke: color, strokeAlpha: 0.7, width: 1.4, dash: [3, 3] });
        }
        // tête de la grenade : son icône, pour voir tout de suite ce qui est lancé
        const ih = Math.max(13, p.pr * 2.1);
        const icon = canvasIcon(NADE_ICONS[n.kind], color, ih * p.dpr);
        p.overlay(f.x, f.y, f.z, (ctx, x, y) => {
          ctx.fillStyle = "rgba(8,10,14,0.78)";
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(x, y, ih * 0.62, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (icon) {
            const w = icon.width / p.dpr, h = icon.height / p.dpr;
            const fit = Math.min(1, (ih * 0.95) / Math.max(w, h));
            ctx.drawImage(icon, x - (w * fit) / 2, y - (h * fit) / 2, w * fit, h * fit);
          } else {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x, y, 3, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    },
  },
  {
    name: "explosions",
    draw(p, c) {
      for (const n of c.scene.nades) {
        const b = burstAt(n, c.tick);
        if (!b) continue;
        p.sphere(n.x, n.y, n.z, b.r, {
          fill: n.kind === "he" ? "#ff6161" : "#ffffff", fillAlpha: (n.kind === "he" ? 0.25 : 0.35) * (1 - b.f),
          stroke: COLORS.nade[n.kind], strokeAlpha: 1 - b.f, width: 2.5,
        });
      }
    },
  },
  {
    name: "bombe",
    draw(p, c) {
      const b = bombAt(c.scene, c.tick, c.tr);
      if (!b) return;
      const { pr, dpr } = p;
      if (b.kind === "exploding") p.sphere(b.x, b.y, b.z, 500 * (0.3 + 0.7 * b.f), { fill: COLORS.bomb, fillAlpha: 0.45 * (1 - b.f) });
      p.overlay(b.x, b.y, b.z, (ctx, x, y) => {
        if (b.kind === "dropped") return bombIcon(ctx, x, y, pr, COLORS.bomb, 0.85, dpr);
        if (b.kind !== "ticking") return bombIcon(ctx, x, y, pr, b.kind === "done" && b.defused ? COLORS.ct : "#9a3a3a", 1, dpr);
        ctx.strokeStyle = COLORS.bomb;
        ctx.globalAlpha = 0.35 + 0.5 * b.pulse;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, pr * 1.9 + b.pulse * 3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        bombIcon(ctx, x, y, pr, COLORS.bomb, 1, dpr);
        label(ctx, `${Math.max(0, b.remaining).toFixed(1)} s`, x, y + pr * 1.9 + 12, COLORS.bomb, 11);
      });
    },
  },
  {
    name: "trajets des joueurs",
    layer: "trails",
    draw(p, c) {
      const { frames, tick, info } = c;
      const step = info.frameStep * 2;
      const from = Math.max(frames.firstTick, tick - TRAIL_S * info.tickrate);
      forEachAlive(c, (s, pp) => {
        const color = sideColor(pp[4]);
        const pts: number[] = [];
        for (let t = from; t < tick; t += step) {
          if (frames.position(s, t, trailPos) && trailPos[4] & FLAG.ALIVE) pts.push(trailPos[0], trailPos[1], trailPos[2]);
        }
        pts.push(pp[0], pp[1], pp[2]);
        if (pts.length >= 6) p.line(pts, { stroke: color, strokeAlpha: 0.45, width: 1.6 });
      });
    },
  },
  {
    name: "joueurs",
    draw(p, c) {
      const { frames, tick, info, scene, layers } = c;
      const { pr, dpr } = p;
      c.hits.length = 0;
      forEachAlive(c, (s, pp) => {
        const [x, y, z, yaw, fl, hp] = pp; // copie : pp est réécrit au joueur suivant
        const isSel = s === c.selected;
        const isHov = s === c.hovered;
        const r = isSel ? pr * 1.2 : pr;
        const alpha = p.levelAlpha(z);
        const at = p.player(x, y, z, yaw, {
          color: sideColor(fl), r, alpha, ducking: (fl & FLAG.DUCKING) !== 0,
          outline: isSel || isHov ? "#ffffff" : COLORS.outline, outlineWidth: isSel ? 2.5 : isHov ? 2 : 1.5,
        });
        if (!at) return;
        c.hits.push({ slot: s, x: at[0], y: at[1], r: r + 4 });

        // tout ce qui est autour du repère, en pixels : lu maintenant, dessiné par l'overlay
        const blind = blindAt(scene, s, tick, c.tr);
        const hasC4 = scene.c4Item > 0 && frames.hasItem(s, tick, scene.c4Item);
        const name = layers.names || isSel || isHov ? info.players[s].name : null;
        const wIcon = layers.weapons || isSel ? itemIcon(frames.weaponAt(s, tick)) : null;
        const wih = Math.min(16, Math.max(10, pr * 1.45));
        const weapon = wIcon ? canvasIcon(wIcon, "#eef2f6", wih * dpr) : null;
        const sih = Math.min(13, Math.max(8, pr * 1.1));
        const stuff = layers.inventory ? stuffIcons(frames, s, tick, sih, dpr) : [];
        p.overlay(x, y, z + p.markerHeight, (ctx, ox, oy) => {
          ctx.globalAlpha = alpha;
          // vie : arc sombre sur la part perdue
          if (hp < 100) {
            ctx.beginPath();
            ctx.moveTo(ox, oy);
            ctx.arc(ox, oy, r - 1, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * (100 - hp)) / 100);
            ctx.closePath();
            ctx.fillStyle = "rgba(10,12,16,0.55)";
            ctx.fill();
          }
          // flashé : halo blanc dont la force dépend du niveau, et qui s'éteint avec la durée restante
          if (blind) {
            ctx.save();
            ctx.shadowColor = "#ffffff";
            ctx.shadowBlur = 20 * blind.force * blind.left;
            ctx.strokeStyle = `rgba(255,255,255,${(0.35 + 0.65 * blind.left) * blind.force})`;
            ctx.lineWidth = 1.5 + 3 * blind.force;
            ctx.beginPath();
            ctx.arc(ox, oy, r + 3, 0, Math.PI * 2);
            ctx.stroke();
            if (blind.lvl === "blanc") {
              ctx.fillStyle = `rgba(255,255,255,${0.55 * blind.left})`;
              ctx.fill();
            }
            ctx.restore();
            if (blind.lvl === "blanc" && blind.left > 0.3) label(ctx, flashLevelLabel("blanc").toUpperCase(), ox, oy - r - 11, "#ffffff", 10, true);
          }
          if (fl & FLAG.DEFUSING) {
            const pulse = 0.5 + 0.5 * Math.sin(tick / 6);
            ctx.strokeStyle = COLORS.ct;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(ox, oy, r + 4 + pulse * 3, 0, Math.PI * 2);
            ctx.stroke();
          }
          if (hasC4) bombIcon(ctx, ox + r * 0.95, oy - r * 0.95, pr * 0.5, COLORS.bomb, 1, dpr);

          let ly = oy + r + 12;
          if (name) {
            label(ctx, name, ox, ly, COLORS.text, isSel ? 12 : 11, isSel);
            ly += 13;
          }
          if (weapon) {
            const w = weapon.width / dpr, h = weapon.height / dpr;
            backdrop(ctx, ox, ly, w, h);
            ctx.drawImage(weapon, ox - w / 2, ly - h / 2, w, h);
            ly += h + 6;
          }
          if (stuff.length) {
            const gap = 4;
            const total = stuff.reduce((w, ic) => w + ic.width / dpr, 0) + gap * (stuff.length - 1);
            backdrop(ctx, ox, ly, total, sih);
            let ix = ox - total / 2;
            for (const ic of stuff) {
              const w = ic.width / dpr;
              ctx.drawImage(ic, ix, ly - ic.height / dpr / 2, w, ic.height / dpr);
              ix += w + gap;
            }
            ly += sih + 6;
          }
          if (isSel) label(ctx, `${hp} HP`, ox, ly, "rgba(244,246,248,0.8)", 10);
          ctx.globalAlpha = 1;
        });
      });
    },
  },
];

/** Dessine une image avec le Painter donné (2D ou 3D), dans l'ordre de ELEMENTS. */
export function drawElements(p: Painter, c: DrawContext) {
  for (const el of ELEMENTS) if (!el.layer || c.layers[el.layer]) el.draw(p, c);
}

/** Joueur sous le pointeur (positions écran de la dernière image), ou null. */
export function hitTest(hits: Hit[], x: number, y: number): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  for (const h of hits) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d <= h.r && d < bestD) {
      best = h.slot;
      bestD = d;
    }
  }
  return best;
}

/** Rendu 2D d'une image : radar, puis les éléments via le Canvas2DPainter. */
export function draw(a: DrawArgs) {
  const { ctx, width: w, height: h, dpr, cam, cal } = a;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Jeu -> écran
  const k = cam.scale / cal.scale;
  const ox = w / 2 - cam.cx * cam.scale + (-cal.posX / cal.scale) * cam.scale;
  const oy = h / 2 - cam.cy * cam.scale + (cal.posY / cal.scale) * cam.scale;

  // --- radar (fond propre à la 2D, comme le maillage l'est à la 3D)
  const rx = w / 2 - cam.cx * cam.scale;
  const ry = h / 2 - cam.cy * cam.scale;
  if (a.radar && a.radar.complete && a.radar.naturalWidth > 0) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.globalAlpha = 0.92;
    ctx.drawImage(a.radar, rx, ry, RADAR_SIZE * cam.scale, RADAR_SIZE * cam.scale);
    ctx.globalAlpha = 1;
  } else {
    ctx.strokeStyle = "#2a323d";
    ctx.strokeRect(rx, ry, RADAR_SIZE * cam.scale, RADAR_SIZE * cam.scale);
  }

  const pr = Math.min(15, 6.5 * Math.sqrt(Math.max(0.6, cam.scale / a.fitScale)));
  const painter = new Canvas2DPainter(ctx, (x) => ox + x * k, (y) => oy - y * k, k, pr, dpr, { w, h }, cal.lowerZ);
  drawElements(painter, { ...a, tr: a.info.tickrate });
}

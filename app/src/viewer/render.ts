import { RoundFrames } from "../lib/frames";
import { MapCalibration, RADAR_SIZE } from "../lib/maps";
import { canvasIcon, itemIcon, NADE_ICONS } from "../lib/icons";
import { RoundVision } from "../lib/vision";
import { BombEvent, FLAG, flashLevel, Kill, MatchInfo, Nade, NadeKind } from "../lib/types";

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
const SMOKE_RADIUS = 144;
const FIRE_RADIUS = 120;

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
}

/** Données d'un round préparées une fois (et non à chaque image). */
export interface RoundScene {
  kills: (Kill & { vx: number; vy: number; ax: number; ay: number; aSide: number; vSide: number })[];
  nades: Nade[];
  bomb: BombEvent[];
  c4Item: number;
  /** C4 au sol avant la pose : de `from` à `to`, à la position du dernier porteur. */
  drops: { from: number; to: number; x: number; y: number }[];
  /** Flashs subis : joueur aveuglé de `from` à `to`. */
  blinds: { from: number; to: number; player: number }[];
  /** Sons du round, position déjà résolue. */
  sounds: { tick: number; x: number; y: number; radius: number; step: boolean; side: number }[];
  /** Balles tirées à travers une smoke, origine du tireur déjà résolue. */
  smokeShots: { tick: number; player: number; smoke: Nade; x: number; y: number; yaw: number; side: number }[];
}

export function prepareScene(info: MatchInfo, round: number, frames: RoundFrames): RoundScene {
  const tmp = new Float32Array(6);
  const kills = info.kills
    .filter((k) => k.round === round)
    .map((k) => {
      let vx = NaN, vy = NaN, ax = NaN, ay = NaN, aSide = 0, vSide = 0;
      // Position juste avant la mort (au tick du kill le joueur est déjà marqué mort).
      if (k.victim !== null && frames.position(k.victim, k.tick - 2, tmp)) {
        vx = tmp[0]; vy = tmp[1]; vSide = tmp[4];
      }
      if (k.attacker !== null && frames.position(k.attacker, k.tick, tmp)) {
        ax = tmp[0]; ay = tmp[1]; aSide = tmp[4];
      }
      return { ...k, vx, vy, ax, ay, aSide, vSide };
    });
  const r = info.rounds[round];
  const sounds: RoundScene["sounds"] = [];
  const sd = info.sounds ?? [];
  for (let i = 0; i < sd.length; i += 4) {
    const t = sd[i];
    if (t < r.startTick || t > r.officialEndTick) continue;
    if (!frames.position(sd[i + 1], t, tmp)) continue;
    sounds.push({ tick: t, x: tmp[0], y: tmp[1], radius: sd[i + 2], step: sd[i + 3] === 1, side: tmp[4] });
  }
  const smokeShots: RoundScene["smokeShots"] = [];
  const ss = info.smokeShots ?? [];
  for (let i = 0; i < ss.length; i += 4) {
    const smoke = info.nades[ss[i + 2]];
    if (smoke?.round !== round || !frames.position(ss[i + 1], ss[i], tmp)) continue;
    smokeShots.push({ tick: ss[i], player: ss[i + 1], smoke, x: tmp[0], y: tmp[1], yaw: ss[i + 3], side: tmp[4] });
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
      open = { from: t, to: until, x: tmp[0], y: tmp[1] };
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

const sideColor = (flags: number, dim = false) =>
  flags & FLAG.CT ? (dim ? COLORS.ctDim : COLORS.ct) : flags & FLAG.T ? (dim ? COLORS.tDim : COLORS.t) : "#9aa4b1";

export function draw(a: DrawArgs) {
  const { ctx, width: w, height: h, dpr, cam, cal, tick, info, frames, scene } = a;
  const tr = a.info.tickrate;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Jeu -> écran
  const k = cam.scale / cal.scale; // pixels écran par unité du jeu
  const ox = w / 2 - cam.cx * cam.scale + (-cal.posX / cal.scale) * cam.scale;
  const oy = h / 2 - cam.cy * cam.scale + (cal.posY / cal.scale) * cam.scale;
  const sx = (x: number) => ox + x * k;
  const sy = (y: number) => oy - y * k;

  // --- radar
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

  const zoomRel = cam.scale / a.fitScale;
  const pr = Math.min(15, 6.5 * Math.sqrt(Math.max(0.6, zoomRel))); // rayon joueur (px écran)

  // --- cônes de vision
  if (a.layers.vision && a.vision) drawVision(a, sx, sy);

  // --- molotovs
  for (const n of scene.nades) {
    if (n.kind !== "molotov" || n.detonateTick === null) continue;
    const end = n.endTick ?? n.detonateTick + 7 * tr;
    if (tick < n.detonateTick || tick > end) continue;
    const fade = Math.min(1, (tick - n.detonateTick) / 16, (end - tick) / 32);
    const r = FIRE_RADIUS * k;
    const g = ctx.createRadialGradient(sx(n.x), sy(n.y), r * 0.15, sx(n.x), sy(n.y), r);
    g.addColorStop(0, `rgba(255,120,30,${0.55 * fade})`);
    g.addColorStop(1, `rgba(255,60,20,${0.18 * fade})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx(n.x), sy(n.y), r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,110,40,${0.8 * fade})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    timerLabel(ctx, sx(n.x), sy(n.y), (end - tick) / tr, r, fade);
  }

  // --- smokes
  for (const n of scene.nades) {
    if (n.kind !== "smoke" || n.detonateTick === null) continue;
    const end = n.endTick ?? n.detonateTick + 18 * tr;
    if (tick < n.detonateTick || tick > end) continue;
    const grow = Math.min(1, (tick - n.detonateTick) / 40);
    const fade = Math.min(1, (end - tick) / 64);
    const r = SMOKE_RADIUS * k * (0.55 + 0.45 * grow);
    const holes = heHoles(n, tick, scene);
    const broken = holes.length > 0;
    // trous des HE découpés dans la smoke
    ctx.save();
    for (const hole of holes) {
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.arc(sx(hole.x), sy(hole.y), hole.r * k, 0, Math.PI * 2);
      ctx.clip("evenodd");
    }
    ctx.fillStyle = `rgba(200,207,216,${(broken ? 0.4 : 0.62) * fade})`;
    ctx.beginPath();
    ctx.arc(sx(n.x), sy(n.y), r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const thrower = n.thrower !== null ? throwerFlags(frames, n.thrower, n.detonateTick) : 0;
    ctx.strokeStyle = sideColor(thrower);
    ctx.globalAlpha = 0.85 * fade;
    ctx.lineWidth = 1.5;
    if (broken) ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    timerLabel(ctx, sx(n.x), sy(n.y), (end - tick) / tr, r, fade, "#1b2129");
    if (broken && r >= 18) label(ctx, "cassée", sx(n.x), sy(n.y) + Math.min(r * 0.55, 18), "#ffd36b", 10, true);

    // balles qui traversent la smoke : traçantes de 0,2 s
    for (const s of scene.smokeShots) {
      const age = tick - s.tick;
      if (s.smoke !== n || age < 0 || age > 12) continue;
      const yaw = (s.yaw * Math.PI) / 180;
      const dx = Math.cos(yaw), dy = Math.sin(yaw);
      const lx = n.x - s.x, ly = n.y - s.y;
      const b = lx * dx + ly * dy;
      const exit = b + Math.sqrt(Math.max(0, b * b - (lx * lx + ly * ly - SMOKE_RADIUS ** 2))) + 60;
      ctx.strokeStyle = sideColor(s.side);
      ctx.globalAlpha = 0.8 * (1 - age / 12);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(sx(s.x), sy(s.y));
      ctx.lineTo(sx(s.x + dx * exit), sy(s.y + dy * exit));
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  // --- sons : cercle du rayon réel d'écoute, qui s'estompe en 0,5 s
  if (a.layers.sounds) {
    const life = 0.5 * tr;
    for (const snd of scene.sounds) {
      const age = tick - snd.tick;
      if (age < 0 || age > life) continue;
      const f = age / life;
      const r = snd.radius * k;
      if (r < 2) continue;
      ctx.globalAlpha = (snd.step ? 0.42 : 0.55) * (1 - f);
      ctx.strokeStyle = sideColor(snd.side);
      ctx.lineWidth = snd.step ? 1.2 : 1.6;
      if (!snd.step) ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(sx(snd.x), sy(snd.y), r * (0.92 + 0.08 * f), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      if (snd.step) {
        ctx.fillStyle = sideColor(snd.side);
        ctx.globalAlpha = 0.05 * (1 - f);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // --- morts
  if (a.layers.deaths) {
    for (const kl of scene.kills) {
      if (tick < kl.tick || Number.isNaN(kl.vx)) continue;
      const x = sx(kl.vx), y = sy(kl.vy);
      const s = pr * 0.62;
      ctx.strokeStyle = sideColor(kl.vSide, true);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x - s, y - s);
      ctx.lineTo(x + s, y + s);
      ctx.moveTo(x + s, y - s);
      ctx.lineTo(x - s, y + s);
      ctx.stroke();
    }
  }

  // --- lignes de kill récentes (1,5 s)
  for (const kl of scene.kills) {
    const age = tick - kl.tick;
    if (age < 0 || age > 1.5 * tr || Number.isNaN(kl.ax) || Number.isNaN(kl.vx)) continue;
    const alpha = 1 - age / (1.5 * tr);
    ctx.strokeStyle = sideColor(kl.aSide);
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(sx(kl.ax), sy(kl.ay));
    ctx.lineTo(sx(kl.vx), sy(kl.vy));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // --- grenades en vol (+ trajectoire)
  for (const n of scene.nades) {
    const p = n.path;
    if (p.length < 4) continue;
    const t0 = p[0], t1 = p[p.length - 4];
    if (tick < t0 || tick > t1) continue;
    const color = COLORS.nade[n.kind];
    // index du dernier point passé
    let i = 0;
    while (i + 4 < p.length && p[i + 4] <= tick) i += 4;
    let hx = p[i + 1], hy = p[i + 2];
    if (i + 4 < p.length) {
      const f = (tick - p[i]) / Math.max(1, p[i + 4] - p[i]);
      hx += (p[i + 5] - hx) * f;
      hy += (p[i + 6] - hy) * f;
    }
    if (a.layers.trails) {
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx(p[1]), sy(p[2]));
      for (let j = 4; j <= i; j += 4) ctx.lineTo(sx(p[j + 1]), sy(p[j + 2]));
      ctx.lineTo(sx(hx), sy(hy));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    // tête de la grenade : son icône, pour voir tout de suite ce qui est lancé
    const ih = Math.max(13, pr * 2.1);
    const icon = canvasIcon(NADE_ICONS[n.kind], color, ih * a.dpr);
    const x = sx(hx), y = sy(hy);
    ctx.fillStyle = "rgba(8,10,14,0.78)";
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x, y, ih * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (icon) {
      const w = icon.width / a.dpr, h = icon.height / a.dpr;
      const fit = Math.min(1, (ih * 0.95) / Math.max(w, h));
      ctx.drawImage(icon, x - (w * fit) / 2, y - (h * fit) / 2, w * fit, h * fit);
    } else {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // --- explosions flash / HE (onde de 0,4 s)
  for (const n of scene.nades) {
    if ((n.kind !== "flash" && n.kind !== "he") || n.detonateTick === null) continue;
    const age = tick - n.detonateTick;
    if (age < 0 || age > 26) continue;
    const f = age / 26;
    const r = (n.kind === "he" ? 220 : 160) * k * (0.25 + 0.75 * f);
    ctx.strokeStyle = COLORS.nade[n.kind];
    ctx.globalAlpha = 1 - f;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(sx(n.x), sy(n.y), r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = n.kind === "he" ? "rgba(255,97,97,0.25)" : "rgba(255,255,255,0.35)";
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // --- bombe posée
  const plant = scene.bomb.find((b) => b.kind === "plant" && b.tick <= tick);
  if (plant) {
    const after = scene.bomb.find((b) => (b.kind === "defuse" || b.kind === "explode") && b.tick >= plant.tick);
    const x = sx(plant.x), y = sy(plant.y);
    if (after && tick >= after.tick) {
      const age = tick - after.tick;
      if (after.kind === "explode" && age < 1.2 * tr) {
        const f = age / (1.2 * tr);
        ctx.fillStyle = `rgba(255,77,77,${0.45 * (1 - f)})`;
        ctx.beginPath();
        ctx.arc(x, y, 500 * k * (0.3 + 0.7 * f), 0, Math.PI * 2);
        ctx.fill();
      }
      bombIcon(ctx, x, y, pr, after.kind === "defuse" ? COLORS.ct : "#9a3a3a", 1, a.dpr);
    } else {
      const remaining = 40 - (tick - plant.tick) / tr;
      const pulse = 0.5 + 0.5 * Math.sin((tick / tr) * Math.PI * (remaining < 10 ? 6 : 2));
      ctx.strokeStyle = COLORS.bomb;
      ctx.globalAlpha = 0.35 + 0.5 * pulse;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, pr * 1.9 + pulse * 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      bombIcon(ctx, x, y, pr, COLORS.bomb, 1, a.dpr);
      label(ctx, `${Math.max(0, remaining).toFixed(1)} s`, x, y + pr * 1.9 + 12, COLORS.bomb, 11);
    }
  } else {
    const drop = scene.drops.find((d) => tick >= d.from && tick < d.to);
    if (drop) bombIcon(ctx, sx(drop.x), sy(drop.y), pr, COLORS.bomb, 0.85, a.dpr);
  }

  // --- joueurs
  a.hits.length = 0;
  const tmp = new Float32Array(6);
  const n = info.players.length;
  const order: number[] = [];
  for (let s = 0; s < n; s++) if (s !== a.selected) order.push(s);
  if (a.selected !== null) order.push(a.selected); // le joueur sélectionné par-dessus
  for (const s of order) {
    if (!frames.position(s, tick, tmp)) continue;
    const fl = tmp[4];
    if (!(fl & FLAG.ALIVE) || tmp[5] <= 0) continue;
    const x = sx(tmp[0]), y = sy(tmp[1]);
    const lower = cal.lowerZ !== undefined && tmp[2] < cal.lowerZ;
    const isSel = s === a.selected;
    const isHov = s === a.hovered;
    const r = isSel ? pr * 1.2 : pr;
    const color = sideColor(fl);
    ctx.globalAlpha = lower ? 0.5 : 1;

    // direction du regard
    const yaw = (tmp[3] * Math.PI) / 180;
    const dx = Math.cos(yaw), dy = -Math.sin(yaw);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + dx * (r + 7), y + dy * (r + 7));
    ctx.lineTo(x + -dy * r * 0.75 + dx * r * 0.4, y + dx * r * 0.75 + dy * r * 0.4);
    ctx.lineTo(x + dy * r * 0.75 + dx * r * 0.4, y - dx * r * 0.75 + dy * r * 0.4);
    ctx.closePath();
    ctx.fill();

    // corps
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = isSel ? 2.5 : isHov ? 2 : 1.5;
    ctx.strokeStyle = isSel || isHov ? "#ffffff" : COLORS.outline;
    ctx.stroke();

    // vie : arc sombre sur la part perdue
    const hp = tmp[5];
    if (hp < 100) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, r - 1, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * (100 - hp)) / 100);
      ctx.closePath();
      ctx.fillStyle = "rgba(10,12,16,0.55)";
      ctx.fill();
    }

    // flashé : halo blanc dont la force dépend du niveau, et qui s'éteint avec la durée restante
    const blind = scene.blinds.find((b) => b.player === s && tick >= b.from && tick < b.to);
    if (blind) {
      const lvl = flashLevel((blind.to - blind.from) / tr);
      const force = lvl === "blanc" ? 1 : lvl === "flashé" ? 0.6 : 0.3;
      const left = Math.min(1, (blind.to - tick) / (2 * tr));
      ctx.save();
      ctx.shadowColor = "#ffffff";
      ctx.shadowBlur = 20 * force * left;
      ctx.strokeStyle = `rgba(255,255,255,${(0.35 + 0.65 * left) * force})`;
      ctx.lineWidth = 1.5 + 3 * force;
      ctx.beginPath();
      ctx.arc(x, y, r + 3, 0, Math.PI * 2);
      ctx.stroke();
      if (lvl === "blanc") {
        ctx.fillStyle = `rgba(255,255,255,${0.55 * left})`;
        ctx.fill();
      }
      ctx.restore();
      if (lvl === "blanc" && left > 0.3) label(ctx, "BLANC", x, y - r - 11, "#ffffff", 10, true);
    }

    if (fl & FLAG.DEFUSING) {
      const pulse = 0.5 + 0.5 * Math.sin(tick / 6);
      ctx.strokeStyle = COLORS.ct;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r + 4 + pulse * 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (scene.c4Item > 0 && frames.hasItem(s, tick, scene.c4Item)) {
      bombIcon(ctx, x + r * 0.95, y - r * 0.95, pr * 0.5, COLORS.bomb, 1, a.dpr);
    }

    let ly = y + r + 12;
    if (a.layers.names || isSel || isHov) {
      label(ctx, info.players[s].name, x, ly, COLORS.text, isSel ? 12 : 11, isSel);
      ly += 13;
    }
    if (a.layers.weapons || isSel) {
      const wIcon = itemIcon(frames.weaponAt(s, tick));
      const ih = Math.min(16, Math.max(10, pr * 1.45));
      const icon = wIcon ? canvasIcon(wIcon, "#eef2f6", ih * a.dpr) : null;
      if (icon) {
        const w = icon.width / a.dpr, h = icon.height / a.dpr;
        // fond sombre pour rester lisible sur toutes les zones du radar
        ctx.fillStyle = "rgba(8,10,14,0.62)";
        ctx.beginPath();
        ctx.roundRect(x - w / 2 - 3, ly - h / 2 - 2, w + 6, h + 4, 3);
        ctx.fill();
        ctx.drawImage(icon, x - w / 2, ly - h / 2, w, h);
        ly += h + 6;
      }
    }
    if (a.layers.inventory) {
      const inHand = frames.weaponAt(s, tick);
      const ih = Math.min(13, Math.max(8, pr * 1.1));
      const icons = frames
        .state(s, tick)
        .inventory.filter((it) => it !== inHand && it !== "C4 Explosive")
        .map(itemIcon)
        .filter((n): n is string => n !== null && !n.startsWith("knife") && n !== "bayonet")
        .map((n) => canvasIcon(n, "#cfd6de", ih * a.dpr))
        .filter((c) => c !== null);
      if (icons.length) {
        const gap = 4;
        const total = icons.reduce((w, c) => w + c.width / a.dpr, 0) + gap * (icons.length - 1);
        ctx.fillStyle = "rgba(8,10,14,0.62)";
        ctx.beginPath();
        ctx.roundRect(x - total / 2 - 3, ly - ih / 2 - 2, total + 6, ih + 4, 3);
        ctx.fill();
        let ix = x - total / 2;
        for (const c of icons) {
          const w = c.width / a.dpr;
          ctx.drawImage(c, ix, ly - c.height / a.dpr / 2, w, c.height / a.dpr);
          ix += w + gap;
        }
        ly += ih + 6;
      }
    }
    if (isSel) label(ctx, `${hp} HP`, x, ly, "rgba(244,246,248,0.8)", 10);
    ctx.globalAlpha = 1;
    a.hits.push({ slot: s, x, y, r: r + 4 });
  }
}

// Smokes cassées : miroir des constantes de vision.rs. Tirer dans une smoke ne la casse
// pas (les balles y font des trous trop petits pour voir) : seules les traçantes sont dessinées.
const HE_HOLE_RADIUS = 130;
const HE_HOLE_TICKS = 192;

/** Trous des HE (unités du jeu) dans une smoke, comme le calcul de vision Rust. */
function heHoles(n: Nade, tick: number, scene: RoundScene) {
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

const visionBuf = new Float32Array(256);
const visionPos = new Float32Array(6);

function drawVision(a: DrawArgs, sx: (x: number) => number, sy: (y: number) => number) {
  const { ctx, frames, tick } = a;
  const v = a.vision!;
  for (let s = 0; s < a.info.players.length; s++) {
    const isSel = s === a.selected;
    if (a.layers.visionSelectedOnly && !isSel) continue;
    if (!frames.position(s, tick, visionPos) || !(visionPos[4] & FLAG.ALIVE) || visionPos[5] <= 0) continue;
    if (!v.at(s, tick, visionBuf)) continue;
    const [x, y, , yaw] = visionPos;
    ctx.beginPath();
    ctx.moveTo(sx(x), sy(y));
    for (let i = 0; i < v.rays; i++) {
      const ang = ((yaw - v.fov / 2 + (v.fov * i) / (v.rays - 1)) * Math.PI) / 180;
      ctx.lineTo(sx(x + Math.cos(ang) * visionBuf[i]), sy(y + Math.sin(ang) * visionBuf[i]));
    }
    ctx.closePath();
    ctx.fillStyle = sideColor(visionPos[4]);
    ctx.globalAlpha = isSel ? 0.26 : 0.11;
    ctx.fill();
    if (isSel) {
      ctx.strokeStyle = sideColor(visionPos[4]);
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function throwerFlags(frames: RoundFrames, slot: number, tick: number): number {
  const t = new Float32Array(6);
  return frames.position(slot, tick, t) ? t[4] : 0;
}

function label(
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

function timerLabel(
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

function bombIcon(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, alpha: number, dpr = 1) {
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

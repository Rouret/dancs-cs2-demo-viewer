import { FLAG } from "../lib/types";
import { useViewer } from "../lib/store";
import { COLORS } from "../viewer/render";
import type { MapOverlay } from "../viewer/extensions";
import { current, engagementTick, useLabels } from "./labeling";

/** Instant (tick) du premier contact du round : premier kill ou premier utilitaire qui éclate. */
function firstContact(): number | null {
  const { info, round } = useViewer.getState();
  if (!info) return null;
  const r = info.rounds[round];
  const ticks = [
    ...info.kills.filter((k) => k.round === round).map((k) => k.tick),
    ...info.nades.filter((n) => n.round === round && n.detonateTick !== null).map((n) => n.detonateTick!),
  ].filter((t) => t >= r.freezeEndTick);
  return ticks.length ? Math.min(...ticks) : null;
}

/** Engagement visible : masqué sur un round aveugle. */
function visibleEngagement(): number | null {
  return current()?.item?.blind ? null : engagementTick();
}

let stoppedFor: string | null = null;

/**
 * Lecture intelligente en mode label (§3) : ×8 jusqu'au premier contact, ×4 ensuite,
 * ×2 de engagement − 10 s à engagement + 5 s, puis arrêt (le post-plant ne sert pas au label).
 */
export function startSmartPlayback(): () => void {
  return useViewer.subscribe((s, prev) => {
    const l = useLabels.getState();
    if (!l.active || !l.smart || !s.playing || !s.info || s.tick === prev.tick) return;
    const r = s.info.rounds[s.round];
    const tr = s.info.tickrate;
    const eng = visibleEngagement();
    const stopAt = eng !== null ? eng + 5 * tr : r.endTick;
    const key = `${s.info.id}:${s.round}`;
    // on s'arrête quand la lecture franchit stopAt, pas quand on clique sur la timeline au-delà
    const crossed = prev.tick < stopAt && s.tick - prev.tick < tr;
    if (s.tick >= stopAt && crossed && stoppedFor !== key) {
      stoppedFor = key; // une seule fois : relancer la lecture continue au-delà
      return s.setPlaying(false);
    }
    const contact = firstContact();
    const speed =
      eng !== null && s.tick >= eng - 10 * tr && s.tick < stopAt ? 2 : contact === null || s.tick < contact ? 8 : 4;
    if (s.speed !== speed && s.tick < stopAt) s.setSpeed(speed);
  });
}

let cache: { key: string; trails: [number, number][][]; nades: { x: number; y: number; kind: string }[] } | null = null;

/** Image résumé (§3) : traces des T de 0 à engagement + 5 s et utilitaires T, par-dessus la carte. */
export const summaryOverlay: MapOverlay = {
  draw(v) {
    const l = useLabels.getState();
    if (!l.active || !l.summary) return;
    const { round } = useViewer.getState();
    const r = v.info.rounds[round];
    const eng = visibleEngagement();
    const until = Math.min(eng !== null ? eng + 5 * v.info.tickrate : r.endTick, v.frames.lastTick);
    const key = `${v.info.id}:${round}:${until}`;
    if (cache?.key !== key) {
      const pos = new Float32Array(6);
      const trails: [number, number][][] = [];
      for (let slot = 0; slot < v.info.players.length; slot++) {
        const pts: [number, number][] = [];
        for (let t = r.freezeEndTick; t <= until; t += 16) {
          if (!v.frames.position(slot, t, pos) || !(pos[4] & FLAG.T) || !(pos[4] & FLAG.ALIVE)) continue;
          pts.push([pos[0], pos[1]]);
        }
        if (pts.length) trails.push(pts);
      }
      const nades = v.info.nades
        .filter((n) => n.round === round && n.detonateTick !== null && n.detonateTick <= until && n.thrower !== null)
        .filter((n) => v.frames.position(n.thrower!, n.throwTick, pos) && pos[4] & FLAG.T)
        .map((n) => ({ x: n.x, y: n.y, kind: n.kind }));
      cache = { key, trails, nades };
    }
    const { ctx, toScreen } = v;
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(242,169,59,0.55)";
    for (const pts of cache.trails) {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(...toScreen(x, y)) : ctx.moveTo(...toScreen(x, y))));
      ctx.stroke();
    }
    for (const n of cache.nades) {
      const [sx, sy] = toScreen(n.x, n.y);
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.nade[n.kind as keyof typeof COLORS.nade];
      ctx.globalAlpha = 0.8;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#0b0f14";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = "rgba(242,169,59,0.55)";
      ctx.lineWidth = 2;
    }
  },
};

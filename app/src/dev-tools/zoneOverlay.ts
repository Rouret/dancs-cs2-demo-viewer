import { FLAG } from "../lib/types";
import type { MapOverlay, MapPointer, MapView } from "../viewer/extensions";
import { useZones, zoneOf } from "./zones";

const HANDLE_PX = 7;
const pos = new Float32Array(6);
let dragging: { zone: number; vertex: number } | null = null;
let lastToScreen: MapView["toScreen"] | null = null;

/** Nombre de T vivants dans chaque zone à ce tick. */
function tCounts(v: MapView, n: number): number[] {
  const { zones } = useZones.getState();
  const counts = new Array(n).fill(0);
  for (let slot = 0; slot < v.info.players.length; slot++) {
    if (!v.frames.position(slot, v.tick, pos)) continue;
    const flags = pos[4];
    if (!(flags & FLAG.T) || !(flags & FLAG.ALIVE) || pos[5] <= 0) continue;
    const z = zoneOf(zones, pos[0], pos[1], pos[2]);
    if (z >= 0) counts[z]++;
  }
  return counts;
}

function path(ctx: CanvasRenderingContext2D, pts: [number, number][], toScreen: MapView["toScreen"], close: boolean) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => {
    const [sx, sy] = toScreen(x, y);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  });
  if (close) ctx.closePath();
}

function dot(ctx: CanvasRenderingContext2D, sx: number, sy: number, r: number, fill: string) {
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = "#0b0f14";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

/** Couleurs des macros (Site A, Site B…), dans l'ordre du fichier. */
export const MACRO_RGB = ["255,93,93", "90,169,255", "62,207,142", "190,120,255"];

const midpoint = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

const SNAP_PX = 10;

/**
 * Aimant : colle le point au sommet le plus proche des autres zones, sinon à leur bord le plus proche
 * (à SNAP_PX pixels écran près), pour que deux zones voisines partagent exactement leur frontière.
 * Alt enfoncé = pas d'aimant.
 */
function snap(p: MapPointer, skipZone: number | null): [number, number] {
  const raw: [number, number] = [Math.round(p.x), Math.round(p.y)];
  if (p.alt || !lastToScreen) return raw;
  const toScreen = lastToScreen;
  const dist = ([x, y]: [number, number]) => {
    const [sx, sy] = toScreen(x, y);
    return Math.hypot(sx - p.sx, sy - p.sy);
  };
  const polys = useZones.getState().zones.filter((_, i) => i !== skipZone).map((z) => z.polygon);

  let best: [number, number] | null = null, bestD = SNAP_PX;
  for (const poly of polys)
    for (const v of poly) {
      const d = dist(v);
      if (d <= bestD) [best, bestD] = [v, d];
    }
  if (best) return [...best];

  for (const poly of polys)
    poly.forEach(([ax, ay], i) => {
      const [bx, by] = poly[(i + 1) % poly.length];
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
      if (!len2) return;
      // projection orthogonale du point sur le segment (en coordonnées du jeu : l'écran est une similitude)
      const t = Math.max(0, Math.min(1, ((p.x - ax) * (bx - ax) + (p.y - ay) * (by - ay)) / len2));
      const q: [number, number] = [ax + t * (bx - ax), ay + t * (by - ay)];
      const d = dist(q);
      if (d <= bestD) [best, bestD] = [q, d];
    });
  // shortcut: arrondi à l'unité, le point reste à < 1 unité du bord voisin ; insérer un sommet chez le voisin si ça gêne
  return best ? [Math.round(best[0]), Math.round(best[1])] : raw;
}

export const zoneOverlay: MapOverlay = {
  draw(v) {
    lastToScreen = v.toScreen;
    const st = useZones.getState();
    if (st.map !== v.info.map || (!st.visible && !st.editing)) return;
    const { ctx, toScreen } = v;
    const counts = tCounts(v, st.zones.length);
    const macros = Object.entries(st.macros);
    const macroOf = new Map(macros.flatMap(([, names], m) => names.map((n) => [n, m] as const)));
    const centers: [number, number][] = [];

    st.zones.forEach((zn, i) => {
      if (zn.polygon.length < 3) return;
      const n = counts[i];
      path(ctx, zn.polygon, toScreen, true);
      const m = macroOf.get(zn.name);
      ctx.fillStyle = n
        ? `rgba(242,169,59,${Math.min(0.6, 0.12 + 0.1 * n)})`
        : m !== undefined
          ? `rgba(${MACRO_RGB[m % MACRO_RGB.length]},0.16)`
          : "rgba(255,255,255,0.04)";
      ctx.fill();
      const sel = st.editing && st.selected === i;
      ctx.setLineDash(zn.site ? [] : [5, 4]);
      ctx.strokeStyle = sel
        ? "#4dd2ff"
        : m !== undefined
          ? `rgba(${MACRO_RGB[m % MACRO_RGB.length]},0.8)`
          : zn.site
            ? "rgba(255,93,93,0.9)"
            : "rgba(255,255,255,0.45)";
      ctx.lineWidth = sel ? 2.5 : 1.5;
      ctx.stroke();
      ctx.setLineDash([]);

      let cx = 0, cy = 0;
      for (const [x, y] of zn.polygon) {
        const [sx, sy] = toScreen(x, y);
        cx += sx / zn.polygon.length;
        cy += sy / zn.polygon.length;
      }
      centers[i] = [cx, cy];
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label = n ? `${zn.name} – ${n} T` : zn.name;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(11,15,20,0.85)";
      ctx.strokeText(label, cx, cy);
      ctx.fillStyle = n ? "#ffd27a" : "rgba(244,246,248,0.8)";
      ctx.fillText(label, cx, cy);
    });

    // Nom de chaque macro, en grand, au milieu des zones qu'elle regroupe.
    macros.forEach(([name, members], m) => {
      const pts = st.zones.flatMap((zn, i) => (members.includes(zn.name) && centers[i] ? [centers[i]] : []));
      if (!pts.length) return;
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
      const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      ctx.font = "800 22px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(11,15,20,0.9)";
      ctx.strokeText(name, cx, cy - 18);
      ctx.fillStyle = `rgb(${MACRO_RGB[m % MACRO_RGB.length]})`;
      ctx.fillText(name, cx, cy - 18);
    });

    if (st.editing && st.selected !== null && st.zones[st.selected]) {
      const poly = st.zones[st.selected].polygon;
      poly.forEach((p, i) => {
        const [mx, my] = toScreen(...midpoint(p, poly[(i + 1) % poly.length]));
        dot(ctx, mx, my, 3, "rgba(77,210,255,0.5)");
      });
      for (const [x, y] of poly) dot(ctx, ...toScreen(x, y), 4.5, "#4dd2ff");
    }

    if (st.drawing?.length) {
      path(ctx, st.drawing, toScreen, false);
      ctx.strokeStyle = "#4dff9a";
      ctx.lineWidth = 2;
      ctx.stroke();
      st.drawing.forEach(([x, y], i) => dot(ctx, ...toScreen(x, y), i === 0 ? 6 : 4, "#4dff9a"));
    }
  },

  onPointerDown(p: MapPointer) {
    const st = useZones.getState();
    if (!st.editing || !lastToScreen) return false;
    const near = (x: number, y: number) => {
      const [sx, sy] = lastToScreen!(x, y);
      return Math.hypot(sx - p.sx, sy - p.sy) <= HANDLE_PX;
    };
    const pt = snap(p, st.drawing ? null : st.selected);

    if (st.drawing) {
      const first = st.drawing[0];
      if (st.drawing.length >= 3 && near(...first)) st.finishDrawing();
      else useZones.setState({ drawing: [...st.drawing, pt] });
      return true;
    }

    if (st.selected === null || !st.zones[st.selected]) return false;
    const zi = st.selected;
    const poly = st.zones[zi].polygon;
    const vi = poly.findIndex(([x, y]) => near(x, y));
    if (vi >= 0) {
      if (p.alt) {
        if (poly.length > 3) replace(zi, poly.filter((_, i) => i !== vi));
      } else dragging = { zone: zi, vertex: vi };
      return true;
    }
    const ei = poly.findIndex((a, i) => near(...midpoint(a, poly[(i + 1) % poly.length])));
    if (ei >= 0) {
      replace(zi, [...poly.slice(0, ei + 1), pt, ...poly.slice(ei + 1)]);
      dragging = { zone: zi, vertex: ei + 1 };
      return true;
    }
    return false;
  },

  onPointerMove(p) {
    if (!dragging) return;
    const poly = [...useZones.getState().zones[dragging.zone].polygon];
    poly[dragging.vertex] = snap(p, dragging.zone);
    replace(dragging.zone, poly);
  },

  onPointerUp() {
    dragging = null;
  },
};

function replace(zone: number, polygon: [number, number][]) {
  const st = useZones.getState();
  st.set(st.zones.map((z, i) => (i === zone ? { ...z, polygon } : z)));
}

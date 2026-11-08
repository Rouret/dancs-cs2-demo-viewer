import { useEffect } from "react";
import type { MapOverlay } from "../viewer/extensions";
import { MACRO_RGB } from "./zoneOverlay";
import { Zone, useZones } from "./zones";

/** Centre (barycentre des surfaces) d'un nom de zone ou de macro, en coordonnées du jeu. */
function centers(zones: Zone[], macros: Record<string, string[]>): Map<string, [number, number]> {
  const acc = new Map<string, [number, number, number]>();
  const add = (name: string, x: number, y: number, a: number) => {
    const c = acc.get(name) ?? [0, 0, 0];
    acc.set(name, [c[0] + x * a, c[1] + y * a, c[2] + a]);
  };
  for (const z of zones) {
    let a = 0, cx = 0, cy = 0;
    z.polygon.forEach(([x0, y0], i) => {
      const [x1, y1] = z.polygon[(i + 1) % z.polygon.length];
      const k = x0 * y1 - x1 * y0;
      a += k;
      cx += (x0 + x1) * k;
      cy += (y0 + y1) * k;
    });
    if (!a) continue;
    const [x, y, w] = [cx / (3 * a), cy / (3 * a), Math.abs(a / 2)];
    add(z.name, x, y, w);
    for (const [m, names] of Object.entries(macros)) if (names.includes(z.name)) add(m, x, y, w);
  }
  return new Map([...acc].map(([n, [x, y, w]]) => [n, [x / w, y / w]]));
}

function arrowHead(ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, size: number) {
  const t = Math.atan2(by - ay, bx - ax);
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx - size * Math.cos(t - 0.45), by - size * Math.sin(t - 0.45));
  ctx.lineTo(bx - size * Math.cos(t + 0.45), by - size * Math.sin(t + 0.45));
  ctx.closePath();
  ctx.fill();
}

/** F4 : les chemins de strats en flèches, colorés comme la macro d'arrivée. */
export const routeOverlay: MapOverlay = {
  draw({ ctx, toScreen, info }) {
    const st = useZones.getState();
    if (st.map !== info.map || !st.showRoutes) return;
    const at = centers(st.zones, st.macros);
    const macroNames = Object.keys(st.macros);
    st.routes.forEach((r, i) => {
      const on = st.route === i;
      if (st.route !== null && !on) return; // un chemin choisi : on n'affiche que lui
      const pts = r.path.flatMap((n) => (at.has(n) ? [toScreen(...at.get(n)!)] : []));
      if (pts.length < 2) return;
      const m = macroNames.indexOf(r.target);
      const rgb = MACRO_RGB[(m < 0 ? 0 : m) % MACRO_RGB.length];
      ctx.strokeStyle = ctx.fillStyle = `rgba(${rgb},${on ? 0.95 : 0.6})`;
      ctx.lineWidth = on ? 4 : 2.5;
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.beginPath();
      pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      // une petite flèche au milieu de chaque tronçon, une grande à l'arrivée
      for (let k = 1; k < pts.length; k++) {
        const [[ax, ay], [bx, by]] = [pts[k - 1], pts[k]];
        if (k < pts.length - 1) arrowHead(ctx, ax, ay, (ax + bx) / 2, (ay + by) / 2, on ? 10 : 7);
        else arrowHead(ctx, ax, ay, bx, by, on ? 16 : 12);
      }
      if (!on) return;
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      r.path.forEach((n) => {
        if (!at.has(n)) return;
        const [x, y] = toScreen(...at.get(n)!);
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(11,15,20,0.9)";
        ctx.strokeText(n, x, y - 6);
        ctx.fillStyle = "#fff";
        ctx.fillText(n, x, y - 6);
      });
    });
  },
};

/** Liste des chemins (F4) : un clic en isole un sur la carte. */
export function RoutePanel() {
  const st = useZones();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F4") return;
      e.preventDefault();
      useZones.setState((z) => ({ showRoutes: !z.showRoutes }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!st.showRoutes) return null;
  const known = new Set([...st.zones.map((z) => z.name), ...Object.keys(st.macros)]);
  const targets = [...new Set(st.routes.map((r) => r.target))];
  return (
    <div className="dt-zones dt-routes">
      <strong>Chemins (F4)</strong>
      {!st.routes.length && <p className="dt-muted">Aucun chemin pour cette map.</p>}
      {targets.map((t) => (
        <div key={t}>
          <p className="dt-muted">Vers {t}</p>
          <ul className="dt-list">
            {st.routes.map((r, i) =>
              r.target !== t ? null : (
                <li
                  key={i}
                  className={st.route === i ? "on" : ""}
                  onClick={() => useZones.setState({ route: st.route === i ? null : i })}
                  title={r.path.join(" → ")}
                >
                  {r.name}
                  {r.path.some((n) => !known.has(n)) && (
                    <span className="dt-site"> zone inconnue : {r.path.filter((n) => !known.has(n)).join(", ")}</span>
                  )}
                </li>
              ),
            )}
          </ul>
        </div>
      ))}
    </div>
  );
}

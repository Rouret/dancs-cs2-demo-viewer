// Viewer de map : une map en grand, sur toutes les démos choisies d'une équipe,
// avec ses utilitaires, ses plants et ses premiers duels en calques.
import { useEffect, useRef, useState } from "react";
import { calibration, RADAR_SIZE, radarUrl, toRadar } from "./lib/maps";
import { Point, ScoutDemo, SideReport, sideReport, SMOKE_RADIUS, Spot, UTILITY, UtilityKind } from "./lib/scouting";
import { NADE_ICONS } from "./lib/icons";
import type { Side } from "./lib/types";
import { COLORS } from "./viewer/render";
import { Glyph, Icon } from "./viewer/Icon";
import { mapName } from "./Library";
import { m } from "./i18n/scouting";
import { m as mv } from "./i18n/viewer";

type SideFilter = Side | "both";
type Layer = UtilityKind | "plants" | "openings";
const LAYERS: { key: Layer; icon: string; folder?: "equipment" | "deathnotice" }[] = [
  ...UTILITY.map((k) => ({ key: k as Layer, icon: NADE_ICONS[k] })),
  { key: "plants", icon: "c4" },
  { key: "openings", icon: "icon_headshot", folder: "deathnotice" },
];

const MIN_ZOOM = 0.6; // comme le viewer 2D, relatif à « carte entière »
const MAX_ZOOM = 14;

/**
 * Caméra d'un SVG de RADAR_SIZE de côté : molette centrée sur le curseur, glisser pour déplacer,
 * double-clic pour revoir toute la carte. Même comportement que MapCanvas, dont le moteur est lié à la lecture d'un round.
 */
function useCamera() {
  const ref = useRef<SVGSVGElement>(null);
  const [view, setView] = useState({ x: 0, y: 0, w: RADAR_SIZE });
  const drag = useRef<{ px: number; py: number } | null>(null);

  /** Point de l'écran en unités du SVG (tient compte de la carte centrée dans un cadre non carré). */
  const toSvg = (cx: number, cy: number) => {
    const svg = ref.current!;
    const p = new DOMPoint(cx, cy).matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };

  /** Zoom de `factor` autour du point (px, py) du SVG, qui reste sous le curseur ; centre de la vue par défaut. */
  const zoomAt = (factor: number, px?: number, py?: number) =>
    setView((v) => {
      const w = Math.max(RADAR_SIZE / MAX_ZOOM, Math.min(RADAR_SIZE / MIN_ZOOM, v.w / factor));
      const [ax, ay] = [px ?? v.x + v.w / 2, py ?? v.y + v.w / 2];
      return { x: ax - (ax - v.x) * (w / v.w), y: ay - (ay - v.y) * (w / v.w), w };
    });

  useEffect(() => {
    const svg = ref.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      zoomAt(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015)), ...toSvg(e.clientX, e.clientY));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      drag.current = { px: e.clientX, py: e.clientY };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!drag.current) return;
      const unit = 1 / ref.current!.getScreenCTM()!.a; // unités du SVG par pixel
      const dx = e.clientX - drag.current.px, dy = e.clientY - drag.current.py;
      drag.current = { px: e.clientX, py: e.clientY };
      setView((v) => ({ ...v, x: v.x - dx * unit, y: v.y - dy * unit }));
    },
    onPointerUp: () => (drag.current = null),
    onDoubleClick: () => setView({ x: 0, y: 0, w: RADAR_SIZE }),
  };
  return { ref, view, zoomAt, handlers, fit: () => setView({ x: 0, y: 0, w: RADAR_SIZE }) };
}

export function MapAnalysis({ map, team: team0, demos, onBack }: { map: string; team: string; demos: ScoutDemo[]; onBack: () => void }) {
  const teams = [...new Set(demos.flatMap((d) => d.rounds.flatMap((r) => [r.ctTeam, r.tTeam])))].sort((a, b) =>
    a === team0 ? -1 : b === team0 ? 1 : a.localeCompare(b),
  );
  const [team, setTeam] = useState(team0);
  const [side, setSide] = useState<SideFilter>("T");
  const [off, setOff] = useState<Set<string>>(new Set()); // démos décochées
  const [on, setOn] = useState<Record<Layer, boolean>>({ smoke: true, flash: false, he: false, molotov: true, plants: true, openings: true });
  const cam = useCamera();

  const ours = demos.filter((d) => d.rounds.some((r) => r.ctTeam === team || r.tTeam === team));
  const picked = ours.filter((d) => !off.has(d.id));
  const sides: Side[] = side === "both" ? ["T", "CT"] : [side];
  const reports = sides.map((s) => sideReport(picked, team, s));
  const rounds = reports.reduce((n, r) => n + r.rounds, 0);

  const cal = calibration(map);
  const xy = (p: Point) => toRadar(cal, p.x, p.y);
  const k = cam.view.w / RADAR_SIZE; // taille à l'écran constante, quel que soit le zoom
  const r = SMOKE_RADIUS / cal.scale;

  /** Adversaire et score de chaque démo, vus par l'équipe choisie. */
  const label = (d: ScoutDemo) => {
    const last = d.rounds[d.rounds.length - 1];
    const usCt = last.ctTeam === team;
    return { opp: usCt ? last.tTeam : last.ctTeam, us: usCt ? last.scoreCt : last.scoreT, them: usCt ? last.scoreT : last.scoreCt };
  };

  const spotLabels = (spots: Spot[], color: string) =>
    spots.map((s, i) => {
      const [x, y] = xy(s);
      return (
        <g key={i} className="mapview-spot" style={{ color }}>
          <title>{m("spotTitle", { pct: Math.round(s.pct * 100) })}</title>
          <circle cx={x} cy={y} r={r} />
          <rect x={x - 22 * k} y={y - 11 * k} width={44 * k} height={22 * k} rx={5 * k} strokeWidth={1.5 * k} />
          <text x={x} y={y + 5 * k} fontSize={14 * k}>{`${Math.round(s.pct * 100)} %`}</text>
        </g>
      );
    });

  const draw = (rep: SideReport, s: Side) => (
    <g key={s}>
      {UTILITY.filter((u) => on[u]).map((u) => (
        <g key={u} fill={COLORS.nade[u]} opacity={Math.min(0.25, Math.max(0.04, 4 / Math.max(1, rep.rounds)))}>
          {rep.utility[u].points.map((p, i) => {
            const [x, y] = xy(p);
            return <circle key={i} cx={x} cy={y} r={u === "smoke" ? r : r * 0.6} />;
          })}
        </g>
      ))}
      {on.plants &&
        rep.plants.map((p, i) => {
          const [x, y] = xy(p);
          return <circle key={i} className="sc-plant" cx={x} cy={y} r={5 * k} />;
        })}
      {on.openings && (
        <>
          {rep.openingKills.map((p, i) => {
            const [x, y] = xy(p);
            return <circle key={`k${i}`} className="sc-kill" cx={x} cy={y} r={5 * k} />;
          })}
          {rep.openingDeaths.map((p, i) => {
            const [x, y] = xy(p);
            return <circle key={`d${i}`} className="sc-death" cx={x} cy={y} r={5 * k} />;
          })}
        </>
      )}
      {UTILITY.filter((u) => on[u]).map((u) => (
        <g key={`s${u}`}>{spotLabels(rep.utility[u].spots, COLORS.nade[u])}</g>
      ))}
    </g>
  );

  return (
    <div className="mapview">
      <header className="mapview-head">
        <button className="btn btn-sm btn-line" onClick={onBack}>
          <Glyph name="left" /> {m("title")}
        </button>
        <div>
          <h1>{mapName(map)}</h1>
          <span className="muted small">{m("mapMeta", { demos: picked.length, rounds })}</span>
        </div>
      </header>

      <aside className="card mapview-filters">
        <label className="mapview-group">
          <h3>{m("team")}</h3>
          <select className="field" value={team} onChange={(e) => (setTeam(e.target.value), setOff(new Set()))}>
            {teams.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <div className="mapview-group">
          <h3>{m("sideLabel")}</h3>
          <div className="seg fill">
            {(["T", "CT", "both"] as SideFilter[]).map((s) => (
              <button key={s} className={`${side === s ? "on" : ""} ${s === "CT" ? "ct" : s === "T" ? "t" : ""}`} onClick={() => setSide(s)}>
                {s === "both" ? m("bothSides") : s}
              </button>
            ))}
          </div>
        </div>
        <div className="mapview-group">
          <h3>{m("demosLabel")}</h3>
          {ours.map((d) => {
            const l = label(d);
            return (
              <label key={d.id} className="mapview-demo" title={d.id}>
                <input
                  type="checkbox"
                  checked={!off.has(d.id)}
                  onChange={() =>
                    setOff((o) => {
                      const n = new Set(o);
                      if (n.has(d.id)) n.delete(d.id);
                      else n.add(d.id);
                      return n;
                    })
                  }
                />
                <span className="mapview-demo-opp">{m("versus", { team: l.opp })}</span>
                <span className="muted">
                  <span className={l.us > l.them ? "strong" : ""}>{l.us}</span> {l.them}
                </span>
              </label>
            );
          })}
        </div>
      </aside>

      <section className="card mapview-map">
        <div className="mapview-toolbar toolbar">
          {LAYERS.filter((l) => l.key !== "plants" || side !== "CT").map((l) => (
            <button
              key={l.key}
              className={`btn btn-icon${on[l.key] ? " on" : ""}`}
              onClick={() => setOn((o) => ({ ...o, [l.key]: !o[l.key] }))}
              title={m(l.key)}
              aria-label={m(l.key)}
              aria-pressed={on[l.key]}
            >
              <Icon name={l.icon} folder={l.folder} size={16} />
            </button>
          ))}
          <span className="mapview-zoom">
            <button className="btn btn-icon" title={mv("zoomOutTitle")} aria-label={mv("zoomOut")} onClick={() => cam.zoomAt(1 / 1.3)}>
              <Glyph name="minus" />
            </button>
            <button className="btn btn-icon zoom-pct" title={mv("fitMapTitle")} onClick={cam.fit}>
              {Math.round((RADAR_SIZE / cam.view.w) * 100)}%
            </button>
            <button className="btn btn-icon" title={mv("zoomInTitle")} aria-label={mv("zoomIn")} onClick={() => cam.zoomAt(1.3)}>
              <Glyph name="plus" />
            </button>
          </span>
        </div>
        <svg
          ref={cam.ref}
          className="mapview-radar"
          viewBox={`${cam.view.x} ${cam.view.y} ${cam.view.w} ${cam.view.w}`}
          preserveAspectRatio="xMidYMid meet"
          {...cam.handlers}
        >
          <image href={radarUrl(map)} width={RADAR_SIZE} height={RADAR_SIZE} opacity={0.5} />
          {reports.map((rep, i) => draw(rep, sides[i]))}
        </svg>
        <div className="mapview-legend">
          {on.openings && (
            <>
              <span><i className="sc-kill" /> {m("openingKill")}</span>
              <span><i className="sc-death" /> {m("openingDeath")}</span>
            </>
          )}
          {on.plants && side !== "CT" && <span><i className="sc-plant" /> {m("plants")}</span>}
        </div>
      </section>
    </div>
  );
}

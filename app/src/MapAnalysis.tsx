// Viewer de map : une map en grand, sur toutes les démos choisies d'une équipe,
// avec ses utilitaires, ses plants et ses premiers duels en calques.
import { useEffect, useRef, useState } from "react";
import { calibration, RADAR_SIZE, radarUrl, toRadar } from "./lib/maps";
import { Ev, Mark, Point, ScoutDemo, SideReport, sideReport, SMOKE_RADIUS, Spot, UTILITY, UtilityKind } from "./lib/scouting";
import { errorText, useViewer } from "./lib/store";
import { NADE_ICONS } from "./lib/icons";
import type { Side } from "./lib/types";
import type { BuyType } from "./lib/buy";
import { BuyFilter } from "./viewer/BuyFilter";
import { m as mm } from "./i18n/match";
import { COLORS } from "./viewer/render";
import { Glyph, Icon } from "./viewer/Icon";
import { mapName } from "./Library";
import { mapMeta } from "./Scouting";
import { m } from "./i18n/scouting";
import { m as mv } from "./i18n/viewer";

type SideFilter = Side | "both";
type Layer = UtilityKind | "plants" | "openings";
const LAYERS: { key: Layer; icon: string; folder?: "equipment" | "deathnotice" }[] = [
  ...UTILITY.map((k) => ({ key: k as Layer, icon: NADE_ICONS[k] })),
  { key: "plants", icon: "c4" },
  { key: "openings", icon: "icon_headshot", folder: "deathnotice" },
];

type View = { x: number; y: number; w: number };

/** Ce qui est sélectionné sur la carte (spot, plant ou premier duel) et les rounds derrière. */
interface Selection {
  id: string;
  title: string;
  icon: string;
  folder?: "equipment" | "deathnotice";
  color: string;
  side: Side;
  x: number;
  y: number;
  /** Part des rounds, pour un spot de grenade. */
  pct?: number;
  events: Ev[];
}

/** Réglages de l'écran, gardés le temps d'aller revoir un round puis de revenir. */
let saved: {
  map: string;
  team: string;
  side: SideFilter;
  off: Set<string>;
  on: Record<Layer, boolean>;
  view: View;
  sel: Selection | null;
  range: [number, number] | null;
  buy: "all" | BuyType;
} | null = null;

const BIN = 5; // secondes par barre de l'histogramme

const MIN_ZOOM = 0.6; // comme le viewer 2D, relatif à « carte entière »
const MAX_ZOOM = 14;

/**
 * Caméra d'un SVG de RADAR_SIZE de côté : molette centrée sur le curseur, glisser pour déplacer,
 * double-clic pour revoir toute la carte. Même comportement que MapCanvas, dont le moteur est lié à la lecture d'un round.
 */
function useCamera(initial: View) {
  const ref = useRef<SVGSVGElement>(null);
  const [view, setView] = useState(initial);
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
  const keep = saved?.map === map ? saved : null;
  const [team, setTeam] = useState(keep?.team ?? team0);
  const [side, setSide] = useState<SideFilter>(keep?.side ?? "T");
  const [buy, setBuyState] = useState<"all" | BuyType>(keep?.buy ?? "all");
  const hasBuy = demos.some((d) => d.rounds.some((r) => r.equipCt || r.equipT));
  const [off, setOff] = useState<Set<string>>(keep?.off ?? new Set()); // démos décochées
  const [on, setOn] = useState<Record<Layer, boolean>>(
    keep?.on ?? { smoke: true, flash: false, he: false, molotov: true, plants: true, openings: true },
  );
  const [sel, setSel] = useState<Selection | null>(keep?.sel ?? null);
  const [range, setRangeState] = useState<[number, number] | null>(keep?.range ?? null); // null : tout le round
  // la sélection listait les rounds de l'ancienne plage
  const setRange = (r: [number, number] | null) => (setRangeState(r), setSel(null));
  const cam = useCamera(keep?.view ?? { x: 0, y: 0, w: RADAR_SIZE });
  useEffect(() => {
    saved = { map, team, side, off, on, view: cam.view, sel, range, buy };
  });

  const ours = demos.filter((d) => d.rounds.some((r) => r.ctTeam === team || r.tTeam === team));
  const picked = ours.filter((d) => !off.has(d.id));
  const sides: Side[] = side === "both" ? ["T", "CT"] : [side];
  const buyKey = buy === "all" ? undefined : buy;
  const reports = sides.map((s) => sideReport(picked, team, s, range ?? undefined, buyKey));
  const rounds = reports.reduce((n, r) => n + r.rounds, 0);

  // Moment du round : toutes les actions des calques affichés, sur tout le round.
  const full = range ? sides.map((s) => sideReport(picked, team, s, undefined, buyKey)) : reports;
  const times = full.flatMap((rep, i) => [
    ...UTILITY.filter((u) => on[u]).flatMap((u) => rep.utility[u].points.map((p) => p.t)),
    ...(on.plants && sides[i] === "T" ? rep.plants.map((p) => p.t) : []),
    ...(on.openings ? [...rep.openingKills, ...rep.openingDeaths].map((p) => p.t) : []),
  ]).filter((t) => t >= 0);
  const maxT = Math.ceil(Math.max(115, ...times) / BIN) * BIN;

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

  const spotLabels = (spots: Spot[], u: UtilityKind, side: Side) =>
    spots.map((s, i) => {
      const [x, y] = xy(s);
      const id = `${side}-${u}-${i}`;
      const pick = () =>
        setSel({ id, title: m(u), icon: NADE_ICONS[u], color: COLORS.nade[u], side, x: s.x, y: s.y, pct: s.pct, events: s.events });
      return (
        <g key={i} className="mapview-spot mapview-pick" style={{ color: COLORS.nade[u] }} onClick={pick}>
          <title>{m("spotTitle", { pct: Math.round(s.pct * 100) })}</title>
          <circle cx={x} cy={y} r={r} />
          <rect x={x - 22 * k} y={y - 11 * k} width={44 * k} height={22 * k} rx={5 * k} strokeWidth={1.5 * k} />
          <text x={x} y={y + 5 * k} fontSize={14 * k}>{`${Math.round(s.pct * 100)} %`}</text>
        </g>
      );
    });

  /** Point cliquable (plant, premier duel) : un seul round derrière. */
  const dot = (p: Mark, i: number, cls: string, side: Side, title: string, icon: string, folder?: "equipment" | "deathnotice") => {
    const [x, y] = xy(p);
    const id = `${side}-${cls}-${i}`;
    const color = cls === "sc-plant" ? "var(--warn)" : cls === "sc-kill" ? "var(--ok)" : "var(--red)";
    return (
      <circle
        key={id}
        className={`${cls} mapview-pick`}
        cx={x}
        cy={y}
        r={5 * k}
        onClick={() => setSel({ id, title, icon, folder, color, side, x: p.x, y: p.y, events: [p.ev] })}
      />
    );
  };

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
      {on.plants && rep.plants.map((p, i) => dot(p, i, "sc-plant", s, m("plants"), "c4"))}
      {on.openings && rep.openingKills.map((p, i) => dot(p, i, "sc-kill", s, m("openingKill"), "icon_headshot", "deathnotice"))}
      {on.openings && rep.openingDeaths.map((p, i) => dot(p, i, "sc-death", s, m("openingDeath"), "icon_headshot", "deathnotice"))}
      {UTILITY.filter((u) => on[u]).map((u) => (
        <g key={`s${u}`}>{spotLabels(rep.utility[u].spots, u, s)}</g>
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
          <span className="muted small">{mapMeta(picked.length, rounds)}</span>
        </div>
      </header>

      <aside className="card mapview-filters">
        <label className="mapview-group">
          <h3>{m("team")}</h3>
          <select className="field" value={team} onChange={(e) => (setTeam(e.target.value), setOff(new Set()), setSel(null))}>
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
        {hasBuy && (
          <div className="mapview-group">
            <h3>{mm("buyLabel")}</h3>
            {/* la sélection listait des rounds d'un autre type d'achat */}
            <BuyFilter value={buy} onChange={(b) => (setBuyState(b), setSel(null))} fill />
          </div>
        )}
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
          {sel && (
            <circle
              className="mapview-selected"
              cx={xy(sel)[0]}
              cy={xy(sel)[1]}
              r={sel.pct !== undefined ? r + 6 * k : 10 * k}
              strokeWidth={2 * k}
            />
          )}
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

      <RoundsPanel sel={sel} demos={demos} team={team} />

      <Timing times={times} max={maxT} range={range} setRange={setRange} cls={side === "CT" ? "ct" : side === "T" ? "t" : ""} />
    </div>
  );
}

/** Histogramme des actions par tranche de 5 s et plage à deux poignées qui filtre la carte. */
function Timing({ times, max, range, setRange, cls }: {
  times: number[];
  max: number;
  range: [number, number] | null;
  setRange: (r: [number, number] | null) => void;
  cls: string;
}) {
  const bins = Array.from({ length: max / BIN }, () => 0);
  for (const t of times) bins[Math.min(bins.length - 1, Math.floor(t / BIN))]++;
  const top = Math.max(1, ...bins);
  const [lo, hi] = range ?? [0, max];
  const set = (a: number, b: number) => setRange(a <= 0 && b >= max ? null : [a, b]);
  return (
    <section className="card mapview-timing" aria-label={m("timing")}>
      <header>
        <h3>{m("timing")}</h3>
        <strong>{range ? m("timeRange", { from: clock(lo), to: clock(hi) }) : m("wholeRound")}</strong>
        {range && (
          <button className="btn btn-sm btn-line" onClick={() => setRange(null)}>
            {m("wholeRound")}
          </button>
        )}
      </header>
      <div className="mapview-hist">
        <div className="mapview-bars">
          {bins.map((n, i) => (
            <span
              key={i}
              className={i * BIN >= lo && (i + 1) * BIN <= hi ? `in ${cls}` : ""}
              style={{ height: `${n ? Math.max(4, (n / top) * 100) : 0}%` }}
              title={m("binTitle", { from: clock(i * BIN), to: clock((i + 1) * BIN), n })}
            />
          ))}
        </div>
        <div className="mapview-shade" style={{ left: 0, width: `${(lo / max) * 100}%` }} />
        <div className="mapview-shade" style={{ left: `${(hi / max) * 100}%`, right: 0 }} />
        <input
          type="range" min={0} max={max} step={BIN} value={lo} aria-label={m("rangeFrom")}
          onChange={(e) => set(Math.min(Number(e.target.value), hi - BIN), hi)}
        />
        <input
          type="range" min={0} max={max} step={BIN} value={hi} aria-label={m("rangeTo")}
          onChange={(e) => set(lo, Math.max(Number(e.target.value), lo + BIN))}
        />
      </div>
      <div className="mapview-axis muted small">
        {Array.from({ length: Math.floor(max / 30) + 1 }, (_, i) => (
          <span key={i} style={{ left: `${((i * 30) / max) * 100}%` }}>{clock(i * 30)}</span>
        ))}
      </div>
    </section>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Rounds derrière la sélection ; un clic rouvre la démo au round, 3 s avant l'action, caméra sur le joueur. */
function RoundsPanel({ sel, demos, team }: { sel: Selection | null; demos: ScoutDemo[]; team: string }) {
  const status = useViewer((s) => s.status);
  const error = useViewer((s) => s.error);
  const [opening, setOpening] = useState<string | null>(null);
  const byId = new Map(demos.map((d) => [d.id, d]));
  const order = new Map(demos.map((d, i) => [d.id, i]));

  const rows = (sel?.events ?? [])
    .filter((ev) => byId.get(ev.demo)?.rounds[ev.round])
    .sort((a, b) => order.get(a.demo)! - order.get(b.demo)! || a.round - b.round)
    .map((ev) => {
      const d = byId.get(ev.demo)!;
      const r = d.rounds[ev.round];
      const pl = ev.player === null ? null : ev.player;
      return {
        ev,
        key: `${ev.demo}:${ev.round}:${ev.tick}`,
        opp: r.ctTeam === team ? r.tTeam : r.ctTeam,
        player: pl === null ? "" : (d.players[pl]?.name ?? ""),
        cls: pl === null ? "" : d.clans[pl] === r.ctTeam ? "ct" : "t",
        t: Math.max(0, (ev.tick - r.freezeEndTick) / (d.tickrate || 64)),
      };
    });
  const times = rows.map((r) => r.t).sort((a, b) => a - b);
  const median = times.length ? times[Math.floor(times.length / 2)] : 0;

  const play = async (ev: Ev, key: string) => {
    setOpening(key);
    await useViewer.getState().openDemo(ev.demo);
    const v = useViewer.getState();
    if (v.status !== "ready" || !v.info?.rounds[ev.round]) return setOpening(null);
    useViewer.setState({ playing: false });
    // 3 s avant l'action, ou 1 s avant le lancer d'une grenade pour voir le lineup
    const from = ev.start !== undefined ? ev.start - v.info.tickrate : ev.tick - 3 * v.info.tickrate;
    await v.setRound(ev.round, Math.max(v.info.rounds[ev.round].freezeEndTick, from));
    useViewer.setState({ selected: ev.player, follow: ev.player !== null, playing: true });
  };

  return (
    <aside className="card mapview-rounds" aria-label={m("roundsAria")}>
      {!sel ? (
        <p className="muted small mapview-rounds-empty">{m("roundsEmpty")}</p>
      ) : (
        <>
          <header className="mapview-rounds-head">
            <h2>
              <Icon name={sel.icon} folder={sel.folder} size={16} />
              {sel.title}
            </h2>
            <p className="muted small">
              {sel.pct !== undefined && <span>{m("spotShare", { pct: Math.round(sel.pct * 100), side: sel.side })}</span>}
              <span>{rows.length === 1 ? m("oneRound") : m("nRounds", { n: rows.length })}</span>
              <span>{m("around", { t: clock(median) })}</span>
            </p>
          </header>
          {status === "error" && opening && <p className="error small mapview-rounds-empty">{errorText(error)}</p>}
          <ul>
            {rows.map((row) => (
              <li key={row.key}>
                <button className="mapview-round" onClick={() => void play(row.ev, row.key)} disabled={status === "loading"} title={m("playRound")}>
                  <span className="muted">R{row.ev.round + 1}</span>
                  <span className="mapview-round-opp">{m("versus", { team: row.opp })}</span>
                  <span className={row.cls}>{row.player}</span>
                  <span className="muted">{clock(row.t)}</span>
                  {opening === row.key && status === "loading" ? <span className="muted">…</span> : <Glyph name="play" size={14} />}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

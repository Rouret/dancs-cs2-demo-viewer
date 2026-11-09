// Rapport de scouting d'un adversaire : veto, puis par map et par côté, ses smokes, molotovs,
// sites de bombe et premiers duels, sur les démos choisies dans la bibliothèque.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IN_TAURI } from "./lib/store";
import { calibration, RADAR_SIZE, radarUrl, toRadar } from "./lib/maps";
import { Point, ScoutDemo, SideReport, sideReport, SMOKE_RADIUS, Spot, veto, VetoRow } from "./lib/scouting";
import type { Side } from "./lib/types";
import type { BuyType } from "./lib/buy";
import { BuyFilter } from "./viewer/BuyFilter";
import { Glyph, Icon } from "./viewer/Icon";
import { LibraryDemo, loadLibrary, mapName, TeamEntry, teamsOf } from "./Library";
import { m } from "./i18n/scouting";

type Layer = "smokes" | "molotovs" | "plants" | "openings";
const LAYERS: { key: Layer; icon: string; folder?: "equipment" | "deathnotice" }[] = [
  { key: "smokes", icon: "smokegrenade" },
  { key: "molotovs", icon: "molotov" },
  { key: "plants", icon: "c4" },
  { key: "openings", icon: "icon_headshot", folder: "deathnotice" },
];

/** « 2 démos 21 rounds », au singulier quand il n'y en a qu'un. */
export const mapMeta = (demos: number, rounds: number) =>
  m("mapMeta", {
    demos: demos === 1 ? m("oneDemoShort") : m("demosN", { n: demos }),
    rounds: rounds === 1 ? m("oneRound") : m("nRounds", { n: rounds }),
  });

const pct = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)} %` : "");

/**
 * Scouting : sans équipe, on choisit d'abord l'équipe parmi celles de la bibliothèque ;
 * avec une équipe (bouton de la bibliothèque), on part de ses démos filtrées.
 */
export function Scouting({ team, paths, onClose, onAnalyse }: {
  team: string;
  paths: string[];
  onClose: () => void;
  /** Ouvre le viewer de map sur ces démos de l'équipe. */
  onAnalyse: (map: string, team: string, paths: string[], demos: ScoutDemo[]) => void;
}) {
  const [lib, setLib] = useState<LibraryDemo[] | null>(null);
  const [sel, setSel] = useState({ team, paths });
  useEffect(() => {
    void loadLibrary().then(setLib);
  }, []);
  const teams = lib ? teamsOf(lib) : [];
  const pick = (t: string) =>
    setSel({ team: t, paths: (lib ?? []).filter((d) => d.teamA === t || d.teamB === t).map((d) => d.path) });

  if (!sel.team) return <TeamPicker teams={lib && teams} onPick={pick} onClose={onClose} />;
  return <Report key={sel.team + sel.paths.join()} team={sel.team} paths={sel.paths} teams={teams} onPick={pick} onClose={onClose}
      onAnalyse={(map, demos) => onAnalyse(map, sel.team, sel.paths, demos)} />;
}

function TeamPicker({ teams, onPick, onClose }: { teams: TeamEntry[] | null; onPick: (t: string) => void; onClose: () => void }) {
  return (
    <div className="scouting">
      <header className="scouting-head">
        <button className="btn btn-icon" onClick={onClose} title={m("back")} aria-label={m("back")}>
          <Glyph name="left" />
        </button>
        <h1>{m("pickTitle")}</h1>
        {teams && <span className="muted small">{m("pickMeta", { n: teams.length })}</span>}
      </header>
      {teams && teams.length === 0 && <p className="muted">{m("pickEmpty")}</p>}
      <div className="scouting-teams">
        {teams?.map((t) => (
          <button key={t.team} className="scouting-team-card" onClick={() => onPick(t.team)}>
            <span className="scouting-team-top">
              <strong>{t.team}</strong>
              <span className="muted small">{t.n === 1 ? m("oneDemo") : m("demos", { n: t.n })}</span>
            </span>
            <span className="scouting-team-maps">
              {t.maps.map((k) => (
                <span key={k}>{mapName(k)}</span>
              ))}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Report({ team, paths, teams, onPick, onClose, onAnalyse }: {
  team: string;
  paths: string[];
  teams: TeamEntry[];
  onPick: (t: string) => void;
  onClose: () => void;
  onAnalyse: (map: string, demos: ScoutDemo[]) => void;
}) {
  const [demos, setDemos] = useState<ScoutDemo[] | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const all: ScoutDemo[] = IN_TAURI
        ? await invoke<ScoutDemo[]>("scouting", { paths })
        : await fetch("/dev-demo/scouting.json").then((r) => r.json());
      if (live) setDemos(all.filter((d) => paths.includes(d.id)));
    })();
    return () => {
      live = false;
    };
  }, [paths]);

  const rows = demos ? veto(demos, team) : [];

  return (
    <div className="scouting">
      <header className="scouting-head">
        <button className="btn btn-icon" onClick={onClose} title={m("back")} aria-label={m("back")}>
          <Glyph name="left" />
        </button>
        <h1>{m("title")}</h1>
        <select className="field scouting-team" value={team} onChange={(e) => onPick(e.target.value)} aria-label={m("team")}>
          {!teams.some((t) => t.team === team) && <option value={team}>{team}</option>}
          {teams.map((t) => (
            <option key={t.team} value={t.team}>
              {t.team}
            </option>
          ))}
        </select>
        <span className="muted small">{m("demos", { n: demos?.length ?? paths.length })}</span>
        <button className="btn btn-sm btn-line scouting-print" onClick={() => window.print()} disabled={!demos?.length}>
          {m("print")}
        </button>
      </header>
      {!demos ? (
        <p className="muted">{m("loading")}</p>
      ) : demos.length === 0 ? (
        <p className="muted">{m("empty")}</p>
      ) : (
        <>
          <VetoTable rows={rows} />
          {rows.map((r) => (
            <MapReport key={r.map} map={r.map} team={team} demos={demos.filter((d) => d.map === r.map)} onAnalyse={onAnalyse} />
          ))}
        </>
      )}
    </div>
  );
}

function VetoTable({ rows }: { rows: VetoRow[] }) {
  return (
    <section className="card scouting-card">
      <header className="panel-head">
        <h2>{m("veto")}</h2>
        <span className="count">{m("vetoHint")}</span>
      </header>
      <table className="scouting-veto">
        <thead>
          <tr>
            <th>{m("map")}</th>
            <th>{m("matches")}</th>
            <th>{m("wins")}</th>
            <th>{m("winPct")}</th>
            <th>{m("ctRounds")}</th>
            <th>{m("tRounds")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.map}>
              <td>{mapName(r.map)}</td>
              <td>{r.matches}</td>
              <td>{r.wins}</td>
              <td className="strong">{pct(r.wins, r.matches)}</td>
              <td>{pct(r.ctWon, r.ctPlayed)}</td>
              <td>{pct(r.tWon, r.tPlayed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function MapReport({ map, team, demos, onAnalyse }: {
  map: string;
  team: string;
  demos: ScoutDemo[];
  onAnalyse: (map: string, demos: ScoutDemo[]) => void;
}) {
  const [side, setSide] = useState<Side>("T");
  const [buy, setBuy] = useState<"all" | BuyType>("all");
  // filtre caché si les démos viennent d'un ancien cache sans valeur d'équipement
  const hasBuy = demos.some((d) => d.rounds.some((r) => r.equipCt || r.equipT));
  const [on, setOn] = useState<Record<Layer, boolean>>({ smokes: true, molotovs: true, plants: true, openings: true });
  const rounds = demos.reduce((n, d) => n + d.rounds.length, 0);
  return (
    <section className="card scouting-card">
      <header className="panel-head">
        <h2>{mapName(map)}</h2>
        <span className="count">{mapMeta(demos.length, rounds)}</span>
        <button className="btn btn-sm btn-solid end scouting-analyse" onClick={() => onAnalyse(map, demos)}>
          {m("analyse")}
        </button>
      </header>
      <div className="mv-filters">
        <div className="seg">
          {(["T", "CT"] as Side[]).map((s) => (
            <button key={s} className={`${side === s ? "on" : ""} ${s === "CT" ? "ct" : "t"}`} onClick={() => setSide(s)}>
              {m("side", { side: s })}
            </button>
          ))}
        </div>
        {hasBuy && <BuyFilter value={buy} onChange={setBuy} />}
        <div className="toolbar scouting-layers">
          {LAYERS.filter((l) => l.key !== "plants" || side === "T").map((l) => (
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
        </div>
      </div>
      {/* les deux côtés sont rendus : l'écran n'en montre qu'un, l'impression les deux */}
      {(["T", "CT"] as Side[]).map((s) => (
        <SideView
          key={s}
          map={map}
          side={s}
          hidden={s !== side}
          on={on}
          rep={sideReport(demos, team, s, undefined, buy === "all" ? undefined : buy)}
        />
      ))}
    </section>
  );
}

function SideView({
  map,
  side,
  hidden,
  on,
  rep,
}: {
  map: string;
  side: Side;
  hidden: boolean;
  on: Record<Layer, boolean>;
  rep: SideReport;
}) {
  const cal = calibration(map);
  const xy = (p: Point) => toRadar(cal, p.x, p.y);
  const r = SMOKE_RADIUS / cal.scale;
  const sideCls = side === "CT" ? "ct" : "t";
  const plantRounds = rep.plants.length;

  const spotLabels = (spots: Spot[], cls: string) =>
    spots.map((s, i) => {
      const [x, y] = xy(s);
      return (
        <g key={i} className={`sc-spot ${cls}`}>
          <title>{m("spotTitle", { pct: Math.round(s.pct * 100) })}</title>
          <circle cx={x} cy={y} r={r} />
          <rect x={x - 22} y={y - 12} width={44} height={24} rx={5} />
          <text x={x} y={y + 6}>{`${Math.round(s.pct * 100)} %`}</text>
        </g>
      );
    });

  return (
    <div className={`scouting-body${hidden ? " print-only" : ""}`}>
      <h3 className="scouting-side-title">{m("side", { side })}</h3>
      <svg className="mv-radar scouting-radar" viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}>
        <image href={radarUrl(map)} width={RADAR_SIZE} height={RADAR_SIZE} opacity={0.45} />
        {on.smokes && (
          <g className={`sc-smokes ${sideCls}`}>
            {rep.utility.smoke.points.map((p, i) => {
              const [x, y] = xy(p);
              return (
                <circle key={i} cx={x} cy={y} r={r} style={{ opacity: Math.min(0.22, Math.max(0.03, 4 / Math.max(1, rep.rounds))) }} />
              );
            })}
          </g>
        )}
        {on.molotovs &&
          rep.utility.molotov.points.map((p, i) => {
            const [x, y] = xy(p);
            return <circle key={i} className="sc-molotov" cx={x} cy={y} r={r * 0.7} />;
          })}
        {on.plants &&
          side === "T" &&
          rep.plants.map((p, i) => {
            const [x, y] = xy(p);
            return <circle key={i} className="sc-plant" cx={x} cy={y} r={7} />;
          })}
        {on.openings && (
          <>
            {rep.openingKills.map((p, i) => {
              const [x, y] = xy(p);
              return <circle key={`k${i}`} className="sc-kill" cx={x} cy={y} r={7} />;
            })}
            {rep.openingDeaths.map((p, i) => {
              const [x, y] = xy(p);
              return <circle key={`d${i}`} className="sc-death" cx={x} cy={y} r={7} />;
            })}
          </>
        )}
        {on.molotovs && spotLabels(rep.utility.molotov.spots, "molotov")}
        {on.smokes && spotLabels(rep.utility.smoke.spots, sideCls)}
      </svg>
      <div className="scouting-stats">
        {side === "T" && (
          <StatBlock title={m("bombPlanted")}>
            {rep.sites.map((s) => (
              <Bar key={s.site} label={m("site", { site: s.site })} n={s.n} total={rep.rounds} cls="t" />
            ))}
            {rep.sites.length === 0 && plantRounds > 0 && <Bar label={m("plants")} n={plantRounds} total={rep.rounds} cls="t" />}
            <Bar label={m("noPlant")} n={rep.rounds - plantRounds} total={rep.rounds} cls="faint" />
          </StatBlock>
        )}
        <StatBlock title={m("openings")}>
          <Bar label={m("openingKill")} n={rep.openingKillRounds} total={rep.rounds} cls="ok" />
          <Bar label={m("openingDeath")} n={rep.openingDeathRounds} total={rep.rounds} cls="red" />
          <Bar label={m("wonAfterOpening")} n={rep.wonAfterOpening} total={rep.openingKillRounds} cls="text" />
        </StatBlock>
        <StatBlock title={m("rounds")}>
          <Bar label={m("roundsWon", { side })} n={rep.won} total={rep.rounds} cls={sideCls} />
        </StatBlock>
      </div>
    </div>
  );
}

function StatBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="scouting-block">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function Bar({ label, n, total, cls }: { label: string; n: number; total: number; cls: string }) {
  const w = total ? (n / total) * 100 : 0;
  return (
    <div className="scouting-bar" title={`${n} / ${total}`}>
      <span>{label}</span>
      <span className="scouting-track">
        <span className={cls} style={{ width: `${w}%` }} />
      </span>
      <span className="strong">{pct(n, total)}</span>
    </div>
  );
}

import { useMemo, useState } from "react";
import { when } from "../lib/clock";
import { NADE_ICONS } from "../lib/icons";
import { calibration, RADAR_SIZE, radarUrl, toRadar } from "../lib/maps";
import { deathUnderFlash, ERROR_KINDS, ErrorKind, FLASH_DEATH_GRACE, matchErrors } from "../lib/errors";
import { HIGHLIGHT_KINDS, HighlightKind, matchHighlights } from "../lib/highlights";
import { useViewer } from "../lib/store";
import { flashLevel, MatchInfo, Nade, NadeKind } from "../lib/types";
import { Glyph, TintIcon } from "./Icon";
import { MatchPlayers } from "./MatchPlayers";
import { dec, share } from "./table";
import { COLORS } from "./render";
import { m } from "../i18n/match";

const KINDS: NadeKind[] = ["smoke", "flash", "he", "molotov"];
const nadeName = (k: NadeKind) =>
  m(({ smoke: "nadeSmoke", flash: "nadeFlash", he: "nadeHe", molotov: "nadeMolotov", decoy: "nadeDecoy" } as const)[k]);
const DMG_UTIL = new Set(["hegrenade", "inferno", "molotov", "incgrenade"]);

/** Récap du match entier : joueurs (avec détail par joueur), heatmaps des utilitaires, erreurs d'utilitaires. */
export function MatchView({ onOpenRound }: { onOpenRound: () => void }) {
  const info = useViewer((s) => s.info)!;

  // Équipe (clan) de chaque joueur, calculée une fois à l'ouverture : ne dépend pas du round affiché.
  const teamOf = useViewer((s) => s.clans);

  // Équipe A = CT au premier round (couleur CT), équipe B = T (couleur T), pour tout le match.
  const teams = [info.rounds[0].ctTeam, info.rounds[0].tTeam];
  const cls = (slot: number) => (teamOf[slot] === teams[0] ? "ct" : teamOf[slot] === teams[1] ? "t" : "");
  const members = teams.map((t) => info.players.map((_, s) => s).filter((s) => teamOf[s] === t));

  // Ouvre le viewer 3 s avant le moment, caméra sur le joueur concerné, et lance la lecture.
  const jump = async (r: number, tick: number, slot: number | null) => {
    useViewer.setState({ playing: false });
    await useViewer.getState().setRound(r, Math.max(info.rounds[r].freezeEndTick, tick - 3 * info.tickrate));
    useViewer.setState({ selected: slot, follow: slot !== null, playing: true });
    onOpenRound();
  };

  return (
    <div className="match-view">
      <div className="mv-page">
        <section className="mv-section">
          <header className="mv-section-head">
            <h2>{m("players")}</h2>
            <p>{m("playersHint")}</p>
          </header>
          <div className="card">
            <MatchPlayers info={info} teams={teams} members={members} teamOf={teamOf} cls={cls} jump={jump} />
          </div>
        </section>
        <div className="mv-pair">
          <section className="mv-section">
            <header className="mv-section-head">
              <h2>{m("utility")}</h2>
              <p>{m("utilityHint")}</p>
            </header>
            <div className="card">
              <NadeHeatmap info={info} teams={teams} teamOf={teamOf} jump={jump} />
            </div>
          </section>
          <section className="mv-section">
            <header className="mv-section-head">
              <h2>{m("utilErrors")}</h2>
              <p>{m("utilErrorsHint")}</p>
            </header>
            <div className="card">
              <UtilityErrors info={info} teams={teams} members={members} teamOf={teamOf} cls={cls} jump={jump} />
            </div>
          </section>
        </div>
        <section className="mv-section">
          <header className="mv-section-head">
            <h2>{m("errors")}</h2>
            <p>{m("errorsHint")}</p>
          </header>
          <div className="card">
            <ErrorList info={info} teamOf={teamOf} cls={cls} jump={jump} />
          </div>
        </section>
        <section className="mv-section">
          <header className="mv-section-head">
            <h2>{m("highlights")}</h2>
            <p>{m("highlightsHint")}</p>
          </header>
          <div className="card">
            <HighlightList info={info} teamOf={teamOf} cls={cls} jump={jump} />
          </div>
        </section>
      </div>
    </div>
  );
}

interface Props {
  info: MatchInfo;
  teams: string[];
  members: number[][];
  teamOf: string[];
  cls: (slot: number) => string;
  jump: (round: number, tick: number, slot: number | null) => void;
}

const CELL = 32; // côté d'une case, en pixels radar (grille de 32 × 32 cases)
const GRID = RADAR_SIZE / CELL;
/** Rampe de chaleur, du froid au chaud. */
const RAMP = ["#2d1b69", "#7b2a8c", "#d4456a", "#f98c3a", "#fcf26b"];

function heat(v: number): string {
  const f = Math.max(0, Math.min(1, v)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(f));
  const [a, b, t] = [RAMP[i], RAMP[i + 1], f - i];
  const c = (k: number) => Math.round(parseInt(a.slice(k, k + 2), 16) * (1 - t) + parseInt(b.slice(k, k + 2), 16) * t);
  return `rgb(${c(1)},${c(3)},${c(5)})`;
}

type SideFilter = "all" | "CT" | "T";
type Cell = { nades: Nade[]; rounds: Set<number> };

function NadeHeatmap({ info, teams, teamOf, jump }: Pick<Props, "info" | "teams" | "teamOf" | "jump">) {
  const [kind, setKind] = useState<NadeKind | "all">("smoke");
  const [team, setTeam] = useState<string>("all");
  const [side, setSide] = useState<SideFilter>("all");
  const [prob, setProb] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const cal = calibration(info.map);

  // Side du lanceur : son équipe était-elle CT ou T dans ce round ?
  const sideOf = (n: Nade): SideFilter | null =>
    n.thrower === null || !teamOf[n.thrower] ? null : teamOf[n.thrower] === info.rounds[n.round].ctTeam ? "CT" : "T";
  const nades = info.nades.filter(
    (n) =>
      n.kind !== "decoy" &&
      (kind === "all" || n.kind === kind) &&
      (team === "all" || (n.thrower !== null && teamOf[n.thrower] === team)) &&
      (side === "all" || sideOf(n) === side),
  );
  // Rounds où ce filtre pouvait lancer : une équipe d'un side précis ne joue que la moitié des rounds.
  const rounds =
    team !== "all" && side !== "all"
      ? info.rounds.filter((r) => (side === "CT" ? r.ctTeam : r.tTeam) === team).length
      : info.rounds.length;

  // shortcut: Nuke/Vertigo, les deux étages tombent dans la même grille.
  const cells = new Map<number, Cell>();
  for (const n of nades) {
    const [x, y] = toRadar(cal, n.x, n.y);
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    if (cx < 0 || cy < 0 || cx >= GRID || cy >= GRID) continue;
    const c = cells.get(cy * GRID + cx) ?? { nades: [], rounds: new Set<number>() };
    c.nades.push(n);
    c.rounds.add(n.round);
    cells.set(cy * GRID + cx, c);
  }
  const max = Math.max(1, ...[...cells.values()].map((c) => c.nades.length));
  // % de rounds : part des rounds où au moins une grenade a éclaté dans la case. Sinon densité relative,
  // en racine pour qu'une case très chargée (la smoke de window) n'écrase pas toutes les autres.
  const value = (c: Cell) => (prob ? c.rounds.size / rounds : Math.sqrt(c.nades.length / max));
  // Couleur calée sur la case la plus haute, sinon des flashs dispersées (< 10 %) restent toutes sombres.
  const top = Math.max(1e-9, ...[...cells.values()].map(value));
  const list = picked !== null ? (cells.get(picked)?.nades ?? []) : [];

  return (
    <div className="mv-heat">
      <div className="mv-filters">
        <div className="seg">
          <button className={kind === "all" ? "on" : ""} onClick={() => setKind("all")}>
            {m("allNades")}
          </button>
          {KINDS.map((k) => (
            <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)} title={nadeName(k)}>
              <TintIcon name={NADE_ICONS[k]} color={COLORS.nade[k]} /> {nadeName(k)}
            </button>
          ))}
        </div>
        <div className="seg">
          <button className={team === "all" ? "on" : ""} onClick={() => setTeam("all")}>
            {m("bothTeams")}
          </button>
          {teams.map((t, i) => (
            <button key={t} className={`${team === t ? "on" : ""} ${i ? "t" : "ct"}`} onClick={() => setTeam(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="seg">
          {(["all", "CT", "T"] as SideFilter[]).map((s) => (
            <button
              key={s}
              className={`${side === s ? "on" : ""} ${s === "CT" ? "ct" : s === "T" ? "t" : ""}`}
              onClick={() => setSide(s)}
            >
              {s === "all" ? m("bothSides") : m("side", { side: s })}
            </button>
          ))}
        </div>
        <button
          className={`btn btn-sm btn-line${prob ? " on" : ""}`}
          aria-pressed={prob}
          onClick={() => setProb((p) => !p)}
          title={m("roundShareTitle")}
        >
          {m("roundShare")}
        </button>
      </div>
      <div className="mv-heat-body">
      <svg className="mv-radar" viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}>
        <image href={radarUrl(info.map)} width={RADAR_SIZE} height={RADAR_SIZE} opacity={0.45} />
        {[...cells].map(([i, c]) => {
          const v = value(c);
          const x = (i % GRID) * CELL, y = Math.floor(i / GRID) * CELL;
          return (
            <g key={i} className="mv-cell" onClick={() => setPicked(picked === i ? null : i)}>
              <rect
                x={x + 1}
                y={y + 1}
                width={CELL - 2}
                height={CELL - 2}
                rx={3}
                fill={heat(0.15 + 0.85 * (v / top))}
                opacity={0.6 + 0.35 * (v / top)}
                stroke={picked === i ? "#fff" : undefined}
                strokeWidth={3}
              >
                <title>
                  {m("cellTitle", { nades: c.nades.length, rounds: c.rounds.size, total: rounds, pct: Math.round((c.rounds.size / rounds) * 100) })}
                </title>
              </rect>
              {prob && v / top >= 0.25 && (
                <text x={x + CELL / 2} y={y + CELL / 2 + 5} className="mv-cell-label">
                  {Math.round(v * 100)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="mv-legend">
        <span>{prob ? m("legendPctLow") : m("legendLow")}</span>
        <span className="mv-ramp" style={{ background: `linear-gradient(90deg, ${RAMP.join(",")})` }} />
        <span>{prob ? m("legendPctHigh", { pct: Math.round(top * 100) }) : m("legendHigh")}</span>
        <span className="mv-legend-n mono">
          {m("legendCount", { nades: nades.length, rounds })}
        </span>
      </div>
      {list.length > 0 && (
        <ul className="mv-incidents">
          {[...list]
            .sort((a, b) => a.throwTick - b.throwTick)
            .map((n, i) => (
              <li key={i}>
                <button onClick={() => jump(n.round, n.throwTick, n.thrower)} title={m("seeThrow")}>
                  <span className="mv-when">{when(info, n.round, n.throwTick)}</span>
                  <TintIcon name={NADE_ICONS[n.kind]} color={COLORS.nade[n.kind]} />
                  <span className={sideOf(n) === "CT" ? "ct" : sideOf(n) === "T" ? "t" : ""}>
                    {n.thrower !== null ? info.players[n.thrower].name : "?"}
                  </span>
                </button>
              </li>
            ))}
        </ul>
      )}
      </div>
    </div>
  );
}

const MIN_FLASH = 1; // s : une flash alliée plus courte ne gêne pas vraiment
const MERGE_DMG = 8; // s : les dégâts d'une même molotov / HE dans cette fenêtre forment un seul incident

interface Incident {
  kind: "flash" | "dmg" | "kill";
  round: number;
  tick: number;
  weapon: string;
  victims: number[];
  /** Par victime : durée d'aveuglement (s) ou dégâts. */
  parts: number[];
  /** Total de parts. */
  value: number;
  /** Par victime : morte pendant l'aveuglement ou juste après (flashs seulement). */
  fatal: boolean[];
}

const utilName = (w: string) => (w === "hegrenade" ? "HE" : "Molotov");

type ErrCol = "flashes" | "white" | "flashSec" | "dmg" | "kills";
const ERR_KEYS: ErrCol[] = ["flashes", "white", "flashSec", "dmg", "kills"];
const errCols = (): { key: ErrCol; label: string; title: string }[] => [
  { key: "flashes", label: m("colTeamFlashes"), title: m("colTeamFlashesTitle", { s: MIN_FLASH }) },
  { key: "white", label: m("colWhite"), title: m("colWhiteTitle") },
  { key: "flashSec", label: m("colDuration"), title: m("colDurationTitle") },
  { key: "dmg", label: m("colTeamDmg"), title: m("colTeamDmgTitle") },
  { key: "kills", label: m("colTeamKills"), title: m("colTeamKillsTitle") },
];
const errValue = (key: ErrCol, v: number) => (key === "flashSec" ? m("secs", { s: dec(v) }) : String(v));
/** Nom affiché d'un utilitaire (utilName). */
const utilLabel = (w: string) => (w === "Molotov" ? m("molotov") : w);

/** Gravité d'une victime dans un incident, de 1 (léger) à 3 (grave) : pilote la couleur. */
function severity(i: Incident, k: number): 1 | 2 | 3 {
  if (i.kind === "kill" || i.fatal[k]) return 3;
  const v = i.parts[k];
  if (i.kind === "flash") return flashLevel(v) === "blanc" ? 3 : flashLevel(v) === "flashé" ? 2 : 1;
  return v >= 50 ? 3 : v >= 25 ? 2 : 1;
}

function UtilityErrors({ info, teams, members, teamOf, cls, jump }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const [sort, setSort] = useState<ErrCol>("flashSec");
  const tr = info.tickrate;
  const incidents = useMemo(() => {
    const out: Incident[][] = info.players.map(() => []);
    const roundAt = (t: number) => info.rounds.findIndex((r) => t >= r.startTick && t <= r.officialEndTick);
    const mate = (a: number | null, b: number | null) =>
      a !== null && a >= 0 && b !== null && a !== b && teamOf[a] !== "" && teamOf[a] === teamOf[b];
    // Regroupe avec l'incident précédent du même joueur s'il est du même type et assez proche.
    const add = (a: number, inc: Omit<Incident, "victims" | "parts" | "fatal">, victim: number, window: number, fatal = false) => {
      const last = out[a][out[a].length - 1];
      if (last && last.kind === inc.kind && last.weapon === inc.weapon && inc.tick - last.tick <= window) {
        const k = last.victims.indexOf(victim);
        if (k < 0) {
          last.victims.push(victim);
          last.parts.push(inc.value);
          last.fatal.push(fatal);
        } else {
          last.parts[k] += inc.value;
          last.fatal[k] ||= fatal;
        }
        last.value += inc.value;
      } else {
        out[a].push({ ...inc, victims: [victim], parts: [inc.value], fatal: [fatal] });
      }
    };
    const b = info.blinds ?? [];
    for (let i = 0; i < b.length; i += 4) {
      if (!mate(b[i + 2], b[i + 1]) || b[i + 3] < MIN_FLASH) continue;
      const fatal = !!deathUnderFlash(info.kills, b[i + 1], b[i], b[i + 3], tr);
      add(b[i + 2], { kind: "flash", round: roundAt(b[i]), tick: b[i], weapon: "flash", value: b[i + 3] }, b[i + 1], 4, fatal);
    }
    for (const d of info.damages) {
      if (!d.team || !DMG_UTIL.has(d.weapon) || !mate(d.attacker, d.victim)) continue;
      const inc = { kind: "dmg" as const, round: roundAt(d.tick), tick: d.tick, weapon: utilName(d.weapon), value: d.dmg };
      add(d.attacker!, inc, d.victim!, MERGE_DMG * tr);
    }
    for (const k of info.kills) {
      if (!DMG_UTIL.has(k.weapon) || !mate(k.attacker, k.victim)) continue;
      out[k.attacker!].push({ kind: "kill", round: k.round, tick: k.tick, weapon: utilName(k.weapon), victims: [k.victim!], parts: [1], value: 1, fatal: [false] });
    }
    for (const l of out) l.sort((x, y) => x.tick - y.tick);
    return out;
  }, [info, teamOf, tr]);

  const sumOf = (s: number) => {
    const l = incidents[s];
    const f = l.filter((i) => i.kind === "flash");
    return {
      flashes: f.reduce((n, i) => n + i.victims.length, 0),
      white: f.reduce((n, i) => n + i.parts.filter((d) => flashLevel(d) === "blanc").length, 0),
      flashSec: f.reduce((n, i) => n + i.value, 0),
      dmg: l.filter((i) => i.kind === "dmg").reduce((n, i) => n + i.value, 0),
      kills: l.filter((i) => i.kind === "kill").length,
    };
  };
  const sums = info.players.map((_, s) => sumOf(s));
  const max = Object.fromEntries(
    ERR_KEYS.map((k) => [k, Math.max(0, ...members.flat().map((s) => sums[s][k]))]),
  ) as Record<ErrCol, number>;

  return (
    <>
      <table className="table mv-errors">
        <thead>
          <tr>
            <th className="name">{m("player")}</th>
            {errCols().map((c) => (
              <th key={c.key} title={c.title} className={`sortable${sort === c.key ? " on" : ""}`} onClick={() => setSort(c.key)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {members.map((team, ti) => {
            const sum = team.map((s) => sums[s]).reduce(
              (acc, r) => ({
                flashes: acc.flashes + r.flashes,
                white: acc.white + r.white,
                flashSec: acc.flashSec + r.flashSec,
                dmg: acc.dmg + r.dmg,
                kills: acc.kills + r.kills,
              }),
              { flashes: 0, white: 0, flashSec: 0, dmg: 0, kills: 0 },
            );
            return [
              <tr key={`team-${ti}`} className={`group ${ti ? "t" : "ct"}`}>
                <td className={`name ${ti ? "t" : "ct"}`}>{teams[ti]}</td>
                {ERR_KEYS.map((k) => (
                  <td key={k}>{errValue(k, sum[k])}</td>
                ))}
              </tr>,
              ...[...team].sort((a, b) => sums[b][sort] - sums[a][sort] || sums[b].flashSec - sums[a].flashSec).flatMap((s) => {
                const r = sums[s];
                const has = incidents[s].length > 0;
                const isOpen = open === s && has;
                const row = (
                  <tr
                    key={s}
                    className={`${cls(s)}${has ? " row-link" : ""}${isOpen ? " selected" : ""}`}
                    onClick={() => has && setOpen(isOpen ? null : s)}
                  >
                    <td className="name mv-sub">
                      <span className="mv-caret">{has && <Glyph name={isOpen ? "down" : "right"} size={14} />}</span>
                      {info.players[s].name}
                    </td>
                    {ERR_KEYS.map((k) =>
                      r[k] ? (
                        <td key={k} className="heat" style={share(r[k], max[k])}>
                          {errValue(k, r[k])}
                        </td>
                      ) : (
                        <td key={k} className="zero">–</td>
                      ),
                    )}
                  </tr>
                );
                if (!isOpen) return [row];
                return [
                  row,
                  <tr key={`${s}-open`} className="mv-open">
                    <td colSpan={6}>
                      <ul className="mv-incidents">
                        {incidents[s].map((i, k) => (
                          <li key={k}>
                            <button onClick={() => jump(i.round, i.tick, s)} title={m("seeMoment")}>
                              <span className="mv-when">{when(info, i.round, i.tick)}</span>
                              <span className="tag mv-kind">{i.kind === "flash" ? m("flash") : utilLabel(i.weapon)}</span>
                              {i.kind === "kill" && <span className="sev-3">{m("killed")}</span>}
                              {i.victims.map((v, k) => (
                                <span key={v} className={`mv-victim sev-${severity(i, k)}`}>
                                  {info.players[v].name}
                                  {i.kind !== "kill" && (
                                    <b>{i.kind === "flash" ? m("secs", { s: dec(i.parts[k]) }) : m("dmgN", { n: i.parts[k] })}</b>
                                  )}
                                  {i.fatal[k] && (
                                    <em className="mv-fatal" title={m("deadTitle", { s: FLASH_DEATH_GRACE })}>
                                      {m("dead")}
                                    </em>
                                  )}
                                </span>
                              ))}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>,
                ];
              }),
            ];
          })}
        </tbody>
      </table>
      <p className="note mv-card-foot">{m("utilErrorsNote", { s: FLASH_DEATH_GRACE })}</p>
      {!info.blinds && <p className="note mv-card-foot">{m("noBlinds")}</p>}
    </>
  );
}

/** Liste des erreurs du match (lib/errors), filtrable par type. */
function ErrorList({ info, teamOf, cls, jump }: Pick<Props, "info" | "teamOf" | "cls" | "jump">) {
  const [kind, setKind] = useState<ErrorKind | "all">("all");
  const errors = useMemo(() => matchErrors(info, teamOf), [info, teamOf]);
  const count = (k: ErrorKind) => errors.filter((e) => e.kind === k).length;
  const list = kind === "all" ? errors : errors.filter((e) => e.kind === kind);
  const label = (k: ErrorKind) => ERROR_KINDS.find((c) => c.key === k)!.label;
  return (
    <>
      <div className="mv-filters">
        <div className="seg">
          <button className={kind === "all" ? "on" : ""} onClick={() => setKind("all")}>
            {m("allErrors", { n: errors.length })}
          </button>
          {ERROR_KINDS.map((c) => (
            <button key={c.key} className={kind === c.key ? "on" : ""} onClick={() => setKind(c.key)} title={c.title}>
              {c.label} ({count(c.key)})
            </button>
          ))}
        </div>
      </div>
      {list.length ? (
        <ul key={kind} className="mv-incidents mv-error-list">
          {list.map((e, i) => (
            <li key={i}>
              <button onClick={() => jump(e.round, e.tick, e.author)} title={m("seeMoment")}>
                <span className="mv-when">{when(info, e.round, e.tick)}</span>
                <span className={`tag mv-err-kind ${e.kind === "longFlash" ? "sev-2" : "sev-3"}`}>{label(e.kind)}</span>
                <span className={cls(e.author)}>{info.players[e.author].name}</span>
                <span className="mv-arrow">→</span>
                <span className={cls(e.victim)}>{info.players[e.victim].name}</span>
                <b className="mono">{typeof e.detail === "number" ? m("secs", { s: dec(e.detail) }) : e.detail}</b>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note mv-card-foot">{m("noErrors")}</p>
      )}
      {!info.blinds && <p className="note mv-card-foot">{m("noBlinds")}</p>}
    </>
  );
}

const nadeLabel = (d: string) => (d === "molotov" ? m("molotov") : "HE");

/** Highlights du match (lib/highlights), filtrables par type. */
function HighlightList({ info, teamOf, cls, jump }: Pick<Props, "info" | "teamOf" | "cls" | "jump">) {
  const [kind, setKind] = useState<HighlightKind | "all">("all");
  const highlights = useMemo(() => matchHighlights(info, teamOf), [info, teamOf]);
  const count = (k: HighlightKind) => highlights.filter((h) => h.kind === k).length;
  const list = kind === "all" ? highlights : highlights.filter((h) => h.kind === kind);
  return (
    <>
      <div className="mv-filters">
        <div className="seg">
          <button className={kind === "all" ? "on" : ""} onClick={() => setKind("all")}>
            {m("allHighlights", { n: highlights.length })}
          </button>
          {HIGHLIGHT_KINDS.map((c) => (
            <button key={c.key} className={kind === c.key ? "on" : ""} onClick={() => setKind(c.key)} title={c.title}>
              {c.label} ({count(c.key)})
            </button>
          ))}
        </div>
      </div>
      {list.length ? (
        <ul key={kind} className="mv-incidents mv-error-list">
          {list.map((h, i) => (
            <li key={i}>
              <button onClick={() => jump(h.round, h.tick, h.player)} title={m("seeMoment")}>
                <span className="mv-when">{when(info, h.round, h.tick)}</span>
                <span className="tag mv-err-kind mv-hl-kind">
                  {h.kind === "multiKill" ? `${h.value}K` : m("hlNade", { nade: nadeLabel(h.detail as string), n: h.value })}
                </span>
                <span className={cls(h.player)}>{info.players[h.player].name}</span>
                <span className="mv-arrow">→</span>
                <span>
                  {h.victims.map((v, j) => (
                    <span key={j} className={cls(v)}>
                      {j ? ", " : ""}
                      {info.players[v].name}
                    </span>
                  ))}
                </span>
                {h.kind === "multiKill" && <b className="mono">{m("inSecs", { s: dec(h.detail as number) })}</b>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note mv-card-foot">{m("noHighlights")}</p>
      )}
    </>
  );
}

import { type ReactNode, useMemo, useState } from "react";
import { when } from "../lib/clock";
import { NADE_ICONS } from "../lib/icons";
import { radarUrl } from "../lib/backend";
import { RADAR_SIZE } from "../lib/maps";
import { ERROR_KINDS, ErrorKind, FLASH_DEATH_GRACE, matchErrors } from "../lib/errors";
import { HIGHLIGHT_KINDS, HighlightKind, matchHighlights } from "../lib/highlights";
import { useViewer } from "../lib/store";
import { MatchInfo, NadeKind } from "../lib/types";
import {
  Cell, CELL, ErrCol, GRID, incidentTotals, MIN_FLASH, NadeFilter, nadeGrid, nadeSide, severity, utilityIncidents,
} from "../lib/utility";
import { Glyph, TintIcon } from "./Icon";
import { MatchPlayers } from "./MatchPlayers";
import { dec, share } from "./table";
import { COLORS } from "./render";
import { m } from "../i18n/match";

const KINDS: NadeKind[] = ["smoke", "flash", "he", "molotov"];
const nadeName = (k: NadeKind) =>
  m(({ smoke: "nadeSmoke", flash: "nadeFlash", he: "nadeHe", molotov: "nadeMolotov", decoy: "nadeDecoy" } as const)[k]);

/** Récap du match entier : joueurs (avec détail par joueur), heatmaps des utilitaires, erreurs d'utilitaires. */
export function MatchView({ onOpenRound }: { onOpenRound: () => void }) {
  const info = useViewer((s) => s.info)!;

  // Équipe (clan) de chaque joueur, calculée une fois à l'ouverture : ne dépend pas du round affiché.
  const teamOf = useViewer((s) => s.clans);
  const shown = useViewer((s) => s.shown);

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
        {shown.players && (
          <Section title={m("players")} hint={m("playersHint")}>
            <MatchPlayers info={info} teams={teams} members={members} teamOf={teamOf} cls={cls} jump={jump} />
          </Section>
        )}
        <div className="mv-pair">
          {shown.utility && (
            <Section title={m("utility")} hint={m("utilityHint")}>
              <NadeHeatmap info={info} teams={teams} teamOf={teamOf} jump={jump} />
            </Section>
          )}
          {shown.utilErrors && (
            <Section title={m("utilErrors")} hint={m("utilErrorsHint")}>
              <UtilityErrors info={info} teams={teams} members={members} teamOf={teamOf} cls={cls} jump={jump} />
            </Section>
          )}
        </div>
        <div className="mv-pair">
          {shown.errors && (
            <Section title={m("errors")} hint={m("errorsHint")}>
              <ErrorList info={info} teamOf={teamOf} cls={cls} jump={jump} />
            </Section>
          )}
          {shown.highlights && (
            <Section title={m("highlights")} hint={m("highlightsHint")}>
              <HighlightList info={info} teamOf={teamOf} cls={cls} jump={jump} />
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Carte de section : titre dans l'en-tête de la carte, l'aide passe en infobulle. */
function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="card mv-section">
      <header className="panel-head">
        <h2 title={hint}>{title}</h2>
      </header>
      {children}
    </section>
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

/** Rampe de chaleur, du froid au chaud. */
const RAMP = ["#3b2a12", "#7a5216", "#c08420", "#e8c547", "#fff3c2"]; // rampe chaude du design system (status/warning)

function heat(v: number): string {
  const f = Math.max(0, Math.min(1, v)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(f));
  const [a, b, t] = [RAMP[i], RAMP[i + 1], f - i];
  const c = (k: number) => Math.round(parseInt(a.slice(k, k + 2), 16) * (1 - t) + parseInt(b.slice(k, k + 2), 16) * t);
  return `rgb(${c(1)},${c(3)},${c(5)})`;
}

type SideFilter = NadeFilter["side"];

function NadeHeatmap({ info, teams, teamOf, jump }: Pick<Props, "info" | "teams" | "teamOf" | "jump">) {
  const [kind, setKind] = useState<NadeKind | "all">("smoke");
  const [team, setTeam] = useState<string>("all");
  const [side, setSide] = useState<SideFilter>("all");
  const [prob, setProb] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);

  const { nades, cells, rounds } = nadeGrid(info, teamOf, { kind, team, side });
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
                  <span className={nadeSide(info, teamOf, n) === "CT" ? "ct" : nadeSide(info, teamOf, n) === "T" ? "t" : ""}>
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

function UtilityErrors({ info, teams, members, teamOf, cls, jump }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const [sort, setSort] = useState<ErrCol>("flashSec");
  const incidents = useMemo(() => utilityIncidents(info, teamOf), [info, teamOf]);
  const sums = incidents.map(incidentTotals);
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

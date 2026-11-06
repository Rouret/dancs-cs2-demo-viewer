import { useMemo, useState } from "react";
import { sinceFreeze } from "../lib/clock";
import { NADE_ICONS } from "../lib/icons";
import { calibration, RADAR_SIZE, radarUrl, toRadar } from "../lib/maps";
import { useViewer } from "../lib/store";
import { FLAG, flashLevel, MatchInfo, Nade, NadeKind } from "../lib/types";
import { TintIcon } from "./Icon";
import { computeStats } from "./RoundStats";
import { COLORS } from "./render";

const KINDS: NadeKind[] = ["smoke", "flash", "he", "molotov"];
const NADE_NAMES: Record<NadeKind, string> = {
  smoke: "Smokes", flash: "Flashs", he: "HE", molotov: "Molotovs", decoy: "Decoys",
};
const DMG_UTIL = new Set(["hegrenade", "inferno", "molotov", "incgrenade"]);

/** Récap du match entier : stats, heatmaps des utilitaires, erreurs d'utilitaires, duels. */
export function MatchView({ onOpenRound }: { onOpenRound: () => void }) {
  const info = useViewer((s) => s.info)!;
  const round = useViewer((s) => s.round);
  const frames = useViewer((s) => s.frames);

  // Équipe (clan) de chaque joueur, lue sur le round affiché : le clan ne change pas d'un round à l'autre.
  // shortcut: un joueur absent de ce round reste sans équipe, lire un autre round si ça arrive.
  const teamOf = useMemo(() => {
    const r = info.rounds[round];
    return info.players.map((_, slot) => {
      if (!frames) return "";
      const fl = frames.state(slot, frames.firstTick + 1).flags;
      return fl & FLAG.CT ? r.ctTeam : fl & FLAG.T ? r.tTeam : "";
    });
  }, [info, round, frames]);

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
      <section className="mv-block">
        <h3>Stats du match</h3>
        <MatchStats info={info} members={members} cls={cls} />
      </section>
      <section className="mv-block">
        <h3>Utilitaires</h3>
        <NadeHeatmap info={info} teams={teams} teamOf={teamOf} jump={jump} />
      </section>
      <section className="mv-block">
        <h3>Erreurs d'utilitaires</h3>
        <UtilityErrors info={info} teams={teams} members={members} teamOf={teamOf} cls={cls} jump={jump} />
      </section>
      <section className="mv-block">
        <h3>Qui a tué qui</h3>
        <KillMatrix info={info} teams={teams} members={members} cls={cls} />
      </section>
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

function MatchStats({ info, members, cls }: Pick<Props, "info" | "members" | "cls">) {
  const lines = useMemo(() => computeStats(info, info.rounds.length - 1, Infinity, "match"), [info]);
  const n = info.rounds.length;
  return (
    <table className="stats-table mv-stats">
      <thead>
        <tr>
          <th className="name">Joueur</th>
          <th title="Kills">K</th>
          <th title="Morts">D</th>
          <th title="Assists">A</th>
          <th title="Kills – morts">+/-</th>
          <th title="Part de kills en headshot">%HS</th>
          <th title="Dégâts moyens par round">ADR</th>
          <th title="Dégâts moyens par round avec les grenades (HE, molotov)">Util.</th>
        </tr>
      </thead>
      <tbody>
        {members.flatMap((team) =>
          team
            .map((s) => lines[s])
            .sort((a, b) => b.dmg - a.dmg)
            .map((l) => (
              <tr key={l.slot} className={cls(l.slot)}>
                <td className={`name ${cls(l.slot)}`}>{info.players[l.slot].name}</td>
                <td>{l.kills}</td>
                <td>{l.deaths}</td>
                <td>{l.assists}</td>
                <td className={l.kills > l.deaths ? "pos" : l.kills < l.deaths ? "neg" : ""}>
                  {l.kills - l.deaths > 0 ? "+" : ""}
                  {l.kills - l.deaths}
                </td>
                <td>{l.kills ? `${Math.round((l.hs / l.kills) * 100)}%` : "–"}</td>
                <td className="strong">{Math.round(l.dmg / n)}</td>
                <td>{Math.round(l.utilDmg / n)}</td>
              </tr>
            )),
        )}
      </tbody>
    </table>
  );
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
        <div className="stats-scope">
          <button className={kind === "all" ? "on" : ""} onClick={() => setKind("all")}>
            Toutes
          </button>
          {KINDS.map((k) => (
            <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)} title={NADE_NAMES[k]}>
              <TintIcon name={NADE_ICONS[k]} color={COLORS.nade[k]} /> {NADE_NAMES[k]}
            </button>
          ))}
        </div>
        <div className="stats-scope">
          <button className={team === "all" ? "on" : ""} onClick={() => setTeam("all")}>
            Les deux équipes
          </button>
          {teams.map((t, i) => (
            <button key={t} className={`${team === t ? "on" : ""} ${i ? "t" : "ct"}`} onClick={() => setTeam(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="stats-scope">
          {(["all", "CT", "T"] as SideFilter[]).map((s) => (
            <button
              key={s}
              className={`${side === s ? "on" : ""} ${s === "CT" ? "ct" : s === "T" ? "t" : ""}`}
              onClick={() => setSide(s)}
            >
              {s === "all" ? "Les deux sides" : `Side ${s}`}
            </button>
          ))}
          <button
            className={prob ? "on" : ""}
            onClick={() => setProb((p) => !p)}
            title="Part des rounds où au moins une de ces grenades a éclaté dans la case"
          >
            % de rounds
          </button>
        </div>
      </div>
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
                  {`${c.nades.length} grenade(s) – ${c.rounds.size} round(s) sur ${rounds} (${Math.round((c.rounds.size / rounds) * 100)} %)`}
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
        <span className="muted small">{prob ? "0 %" : "peu"}</span>
        <span className="mv-ramp" style={{ background: `linear-gradient(90deg, ${RAMP.join(",")})` }} />
        <span className="muted small">{prob ? `${Math.round(top * 100)} % des rounds` : "beaucoup"}</span>
        <span className="muted small mv-legend-n">
          {nades.length} grenades – {rounds} rounds – clique une case pour le détail
        </span>
      </div>
      {list.length > 0 && (
        <ul className="mv-incidents">
          {[...list]
            .sort((a, b) => a.throwTick - b.throwTick)
            .map((n, i) => (
              <li key={i}>
                <button onClick={() => jump(n.round, n.throwTick, n.thrower)} title="Voir ce lancer dans le viewer">
                  <span className="mv-when">
                    R{n.round + 1} – {sinceFreeze(info, info.rounds[n.round], n.throwTick)}
                  </span>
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
}

const utilName = (w: string) => (w === "hegrenade" ? "HE" : "Molotov");

function UtilityErrors({ info, teams, members, teamOf, cls, jump }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const tr = info.tickrate;
  const incidents = useMemo(() => {
    const out: Incident[][] = info.players.map(() => []);
    const roundAt = (t: number) => info.rounds.findIndex((r) => t >= r.startTick && t <= r.officialEndTick);
    const mate = (a: number | null, b: number | null) =>
      a !== null && a >= 0 && b !== null && a !== b && teamOf[a] !== "" && teamOf[a] === teamOf[b];
    // Regroupe avec l'incident précédent du même joueur s'il est du même type et assez proche.
    const add = (a: number, inc: Omit<Incident, "victims" | "parts">, victim: number, window: number) => {
      const last = out[a][out[a].length - 1];
      if (last && last.kind === inc.kind && last.weapon === inc.weapon && inc.tick - last.tick <= window) {
        const k = last.victims.indexOf(victim);
        if (k < 0) {
          last.victims.push(victim);
          last.parts.push(inc.value);
        } else last.parts[k] += inc.value;
        last.value += inc.value;
      } else {
        out[a].push({ ...inc, victims: [victim], parts: [inc.value] });
      }
    };
    const b = info.blinds ?? [];
    for (let i = 0; i < b.length; i += 4) {
      if (!mate(b[i + 2], b[i + 1]) || b[i + 3] < MIN_FLASH) continue;
      add(b[i + 2], { kind: "flash", round: roundAt(b[i]), tick: b[i], weapon: "flash", value: b[i + 3] }, b[i + 1], 4);
    }
    for (const d of info.damages) {
      if (!d.team || !DMG_UTIL.has(d.weapon) || !mate(d.attacker, d.victim)) continue;
      const inc = { kind: "dmg" as const, round: roundAt(d.tick), tick: d.tick, weapon: utilName(d.weapon), value: d.dmg };
      add(d.attacker!, inc, d.victim!, MERGE_DMG * tr);
    }
    for (const k of info.kills) {
      if (!DMG_UTIL.has(k.weapon) || !mate(k.attacker, k.victim)) continue;
      out[k.attacker!].push({ kind: "kill", round: k.round, tick: k.tick, weapon: utilName(k.weapon), victims: [k.victim!], parts: [1], value: 1 });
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
  const names = (v: number[]) => v.map((s) => info.players[s].name).join(", ");
  const label = (i: Incident) =>
    i.kind === "flash"
      ? `Flash – ${i.victims.map((v, k) => `${info.players[v].name} ${flashLevel(i.parts[k])} ${i.parts[k].toFixed(1)} s`).join(", ")}`
      : i.kind === "dmg"
        ? `${i.weapon} – ${i.value} dégâts sur ${names(i.victims)}`
        : `${i.weapon} – a tué ${names(i.victims)}`;

  return (
    <>
      <table className="stats-table mv-errors">
        <thead>
          <tr>
            <th className="name">Joueur</th>
            <th title={`Coéquipiers aveuglés par ses flashs (au moins ${MIN_FLASH} s)`}>Flashs alliés</th>
            <th title="Dont coéquipiers complètement aveuglés (flash de 3 s et plus)">Blancs</th>
            <th title="Durée totale d'aveuglement des coéquipiers">Durée</th>
            <th title="Dégâts infligés aux coéquipiers avec HE et molotov">Dégâts alliés</th>
            <th title="Coéquipiers tués avec HE et molotov">Kills alliés</th>
          </tr>
        </thead>
        <tbody>
          {members.map((team, ti) => {
            const sum = team.map(sumOf).reduce(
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
              <tr key={`team-${ti}`} className={`mv-total ${ti ? "t" : "ct"}`}>
                <td className={`name ${ti ? "t" : "ct"}`}>{teams[ti]}</td>
                <td>{sum.flashes}</td>
                <td>{sum.white}</td>
                <td>{sum.flashSec.toFixed(1)} s</td>
                <td>{sum.dmg}</td>
                <td>{sum.kills}</td>
              </tr>,
              ...team.flatMap((s) => {
                const r = sumOf(s);
                const has = incidents[s].length > 0;
                const isOpen = open === s && has;
                const row = (
                  <tr
                    key={s}
                    className={`${cls(s)}${has ? " mv-expandable" : ""}`}
                    onClick={() => has && setOpen(isOpen ? null : s)}
                  >
                    <td className="name mv-sub">
                      <span className="mv-caret">{has ? (isOpen ? "▾" : "▸") : ""}</span>
                      {info.players[s].name}
                    </td>
                    <td>{r.flashes || "–"}</td>
                    <td>{r.white || "–"}</td>
                    <td>{r.flashSec ? `${r.flashSec.toFixed(1)} s` : "–"}</td>
                    <td>{r.dmg || "–"}</td>
                    <td>{r.kills || "–"}</td>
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
                            <button onClick={() => jump(i.round, i.tick, s)} title="Voir ce moment dans le viewer">
                              <span className="mv-when">
                                R{i.round + 1} – {sinceFreeze(info, info.rounds[i.round], i.tick)}
                              </span>
                              <span className={`mv-kind ${i.kind}`}>{label(i)}</span>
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
      <p className="muted small">
        Clique un joueur pour dérouler ses erreurs, puis une ligne pour la revoir dans le viewer. Niveau d'un flash
        d'après sa durée : léger sous 1 s (ignoré ici), flashé de 1 à 3 s, blanc à partir de 3 s.
      </p>
      {!info.blinds && <p className="muted small">Flashs : données d'aveuglement absentes de cette démo.</p>}
    </>
  );
}

function KillMatrix({ info, teams, members, cls }: Pick<Props, "info" | "teams" | "members" | "cls">) {
  // kills[a][v] = nombre de fois où a a tué v
  const kills = useMemo(() => {
    const m = info.players.map(() => info.players.map(() => 0));
    for (const k of info.kills) if (k.attacker !== null && k.victim !== null) m[k.attacker][k.victim]++;
    return m;
  }, [info]);
  const [rowsT, colsT] = members;
  return (
    <>
      <table className="mv-matrix">
        <thead>
          <tr>
            <th className="corner">
              <span className="ct">{teams[0]}</span> ↓ – <span className="t">{teams[1]}</span> →
            </th>
            {colsT.map((c) => (
              <th key={c} className={cls(c)}>
                <span>{info.players[c].name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rowsT.map((r) => (
            <tr key={r}>
              <th className={cls(r)}>{info.players[r].name}</th>
              {colsT.map((c) => {
                const a = kills[r][c];
                const b = kills[c][r];
                return (
                  <td
                    key={c}
                    className={a > b ? "pos" : a < b ? "neg" : ""}
                    title={`${info.players[r].name} a tué ${info.players[c].name} ${a} fois, l'inverse ${b} fois`}
                  >
                    {a} – {b}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Case : kills de la ligne sur la colonne – kills de la colonne sur la ligne.</p>
    </>
  );
}

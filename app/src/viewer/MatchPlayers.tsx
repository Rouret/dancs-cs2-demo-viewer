import { useEffect, useMemo, useState } from "react";
import { when } from "../lib/clock";
import { killIcon } from "../lib/icons";
import { killWeapon } from "../lib/items";
import { BuyType, buyType } from "../lib/buy";
import { BuyFilter } from "./BuyFilter";
import { radarUrl } from "../lib/backend";
import { calibration, RADAR_SIZE, toRadar } from "../lib/maps";
import {
  blindAt, duel, duelEvents, DuelMark, MIN_FLASH, PlayerRound, playerRounds, rollingDamage, Totals, totals, TRADE,
} from "../lib/stats";
import { MatchInfo, Side } from "../lib/types";
import { Glyph, Icon } from "./Icon";
import { share } from "./table";
import { m } from "../i18n/match";

type Col = keyof Omit<Totals, "slot" | "rounds">;
/** Groupes de colonnes, affichés au-dessus des en-têtes. */
const GROUPS = [
  { label: "groupCombat", from: "k" },
  { label: "groupDuels", from: "fk" },
  { label: "utility", from: "fa" },
] as const;
/** Valeur qui rend une case « meilleure » : plus haut = mieux, sauf les morts. */
const score = (t: Totals, key: Col) => (key === "d" ? -t.d : key === "fk" ? t.fk - t.fd : (t[key] as number));
/** Colonnes affichées avec une barre proportionnelle. */
const BARS = new Set<Col>(["adr", "kast"]);
const COLS: { key: Col; label: string; title: () => string }[] = [
  { key: "k", label: "K", title: () => m("killsTitle") },
  { key: "d", label: "D", title: () => m("deaths") },
  { key: "a", label: "A", title: () => m("assistsTitle") },
  { key: "adr", label: "ADR", title: () => m("adrTitle") },
  { key: "kast", label: "KAST", title: () => m("kastTitle") },
  { key: "hs", label: "%HS", title: () => m("hsTitle") },
  { key: "fk", label: "FK:FD", title: () => m("fkTitle") },
  { key: "trades", label: "trades", title: () => m("tradesTitle", { s: TRADE }) },
  { key: "multi", label: "2K+", title: () => m("multiTitle") },
  { key: "clutchWon", label: "clutch", title: () => m("clutchTitle") },
  { key: "fa", label: "FA", title: () => m("faTitle") },
  { key: "ef", label: "EF", title: () => m("efTitle", { s: MIN_FLASH }) },
];
/** Libellé d'en-tête : les abréviations restent telles quelles, les mots se traduisent. */
const colLabel = (l: string) => (l === "trades" || l === "clutch" ? m(l) : l);

const pct = (v: number) => `${Math.round(v * 100)}%`;

function cell(t: Totals, key: Col) {
  switch (key) {
    case "adr": return Math.round(t.adr);
    case "kast": return pct(t.kast);
    case "hs": return t.k ? pct(t.hs) : "–";
    case "fk": return `${t.fk}:${t.fd}`;
    case "clutchWon": return t.clutchPlayed ? `${t.clutchWon}/${t.clutchPlayed}` : "–";
    default: return t[key];
  }
}

interface Props {
  info: MatchInfo;
  teams: string[];
  members: number[][];
  teamOf: string[];
  cls: (slot: number) => string;
  jump: (round: number, tick: number, slot: number | null) => void;
}

/** Tableau des joueurs sur le match ; un clic sur une ligne ouvre le détail du joueur à droite. */
export function MatchPlayers({ info, teams, members, teamOf, cls, jump }: Props) {
  const [side, setSide] = useState<"all" | Side>("all");
  const [sort, setSort] = useState<Col>("adr");
  const [open, setOpen] = useState<number | null>(null);
  const [buy, setBuy] = useState<"all" | BuyType>("all");
  const rounds = useMemo(() => playerRounds(info, teamOf), [info, teamOf]);
  // type d'achat de l'équipe du joueur sur ce round ; filtre caché pour une démo d'un ancien cache
  const hasBuy = info.rounds.some((r) => r.equipCt || r.equipT);
  const keep = (r: PlayerRound) =>
    r.side !== "" && (side === "all" || r.side === side) && (buy === "all" || buyType(info.rounds[r.round], r.round, r.side) === buy);
  const order = members.map((team) =>
    team.map((s) => totals(s, rounds[s].filter(keep))).sort((a, b) => (b[sort] as number) - (a[sort] as number) || b.adr - a.adr),
  );
  const flat = order.flat().map((t) => t.slot);
  const all = order.flat();
  const best = Object.fromEntries(COLS.map((c) => [c.key, Math.max(...all.map((t) => score(t, c.key)))])) as Record<Col, number>;
  const max = Object.fromEntries(COLS.map((c) => [c.key, Math.max(0, ...all.map((t) => t[c.key] as number))])) as Record<Col, number>;
  const starts = new Set<Col>(GROUPS.map((g) => g.from));
  const tdClass = (t: Totals, key: Col) => {
    const v = t[key] as number;
    const out = [starts.has(key) ? "gs" : "", BARS.has(key) ? "bar" : ""];
    if (key === "fk") out.push(t.fk > t.fd ? "pos" : t.fk < t.fd ? "neg" : "");
    else if (v === 0 && key !== "d") out.push("zero");
    else if (score(t, key) === best[key] && all.length > 1) out.push("best");
    return out.filter(Boolean).join(" ");
  };

  return (
    <>
      <div className="mv-filters">
      {hasBuy && <BuyFilter value={buy} onChange={setBuy} />}
      <div className="seg">
        {(["all", "CT", "T"] as const).map((s) => (
          <button key={s} className={`${side === s ? "on" : ""} ${s === "CT" ? "ct" : s === "T" ? "t" : ""}`} onClick={() => setSide(s)}>
            {s === "all" ? m("match") : m("side", { side: s })}
          </button>
        ))}
      </div>
      </div>
      <table className="table mv-stats">
        <thead>
          <tr className="col-groups">
            <th />
            {GROUPS.map((g, i) => {
              const at = COLS.findIndex((c) => c.key === g.from);
              const end = i + 1 < GROUPS.length ? COLS.findIndex((c) => c.key === GROUPS[i + 1].from) : COLS.length;
              return (
                <th key={g.label} colSpan={end - at} className="gs">
                  {m(g.label)}
                </th>
              );
            })}
          </tr>
          <tr>
            <th className="name">{m("player")}</th>
            {COLS.map((c) => (
              <th
                key={c.key}
                title={c.title()}
                className={`sortable${sort === c.key ? " on" : ""}${starts.has(c.key) ? " gs" : ""}`}
                onClick={() => setSort(c.key)}
              >
                {colLabel(c.label)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {order.map((team, ti) => [
            <tr key={`team-${ti}`} className={`group ${ti ? "t" : "ct"}`}>
              <td className={`name ${ti ? "t" : "ct"}`} colSpan={COLS.length + 1}>{teams[ti]}</td>
            </tr>,
            ...team.map((t) => (
              <tr
                key={t.slot}
                className={`${cls(t.slot)} row-link${open === t.slot ? " selected" : ""}`}
                onClick={() => setOpen(open === t.slot ? null : t.slot)}
              >
                <td className="name">{info.players[t.slot].name}</td>
                {COLS.map((c) => (
                  <td key={c.key} className={tdClass(t, c.key)} style={BARS.has(c.key) ? share(t[c.key] as number, max[c.key]) : undefined}>
                    {cell(t, c.key)}
                  </td>
                ))}
              </tr>
            )),
          ])}
        </tbody>
      </table>
      {open !== null && (
        <PlayerDrawer
          info={info}
          slot={open}
          rounds={rounds[open].filter(keep)}
          side={side}
          teamOf={teamOf}
          cls={cls}
          jump={jump}
          onClose={() => setOpen(null)}
          onMove={(d) => setOpen(flat[(flat.indexOf(open) + d + flat.length) % flat.length])}
        />
      )}
    </>
  );
}

interface DrawerProps {
  info: MatchInfo;
  slot: number;
  rounds: PlayerRound[];
  side: "all" | Side;
  teamOf: string[];
  cls: (slot: number) => string;
  jump: Props["jump"];
  onClose: () => void;
  onMove: (delta: number) => void;
}

function PlayerDrawer({ info, slot, rounds, side, teamOf, cls, jump, onClose, onMove }: DrawerProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation(); // sinon le viewer change aussi de vitesse
        onMove(e.key === "ArrowDown" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, onMove]);

  const played = rounds;
  const t = totals(slot, played);
  const opponents = info.players.map((_, s) => s).filter((s) => teamOf[s] && teamOf[s] !== teamOf[slot]);

  return (
    <aside className="mv-drawer" role="dialog" aria-label={m("playerDetail", { name: info.players[slot].name })}>
      <header className="mv-drawer-head">
        <div>
          <h2 className={cls(slot)}>{info.players[slot].name}</h2>
          <p className="mv-drawer-meta">
            <span>{teamOf[slot]}</span>
            {side !== "all" && <span>{m("sideOnly", { side })}</span>}
            <span>{m("drawerKeys")}</span>
          </p>
        </div>
        <button className="btn btn-icon" onClick={onClose} title={m("closeTitle")} aria-label={m("close")}>
          <Glyph name="close" />
        </button>
      </header>
      <dl className="specs">
        <Chip label="K / D / A" value={`${t.k} / ${t.d} / ${t.a}`} />
        <Chip label="ADR" value={Math.round(t.adr)} />
        <Chip label="KAST" value={pct(t.kast)} />
        <Chip label={m("opening")} value={`${t.fk}:${t.fd}`} />
        <Chip label={m("clutches")} value={t.clutchPlayed ? `${t.clutchWon}/${t.clutchPlayed}` : "–"} />
      </dl>

      <h3>{m("formTitle")}</h3>
      <FormChart rounds={rounds} />
      <h3>{m("duelMapTitle")}</h3>
      <DuelMap info={info} rounds={rounds} cls={cls} jump={(r, tick) => jump(r, tick, slot)} />

      <h3>{m("deathsTitle", { n: played.filter((r) => r.death).length })}</h3>
      <ul className="mv-incidents mv-deaths">
        {played
          .filter((r) => r.death)
          .map((r) => {
            const k = r.death!;
            return (
              <li key={r.round}>
                <button onClick={() => jump(r.round, k.tick, slot)} title={m("seeDeath")}>
                  <span className="mv-when">{when(info, r.round, k.tick)}</span>
                  <Icon name={killIcon(k.weapon)} size={15} title={killWeapon(k.weapon)} />
                  <span className={k.attacker !== null ? cls(k.attacker) : ""}>
                    {k.attacker === null || k.attacker === slot ? m("suicideWorld") : info.players[k.attacker].name}
                  </span>
                  {k.headshot && <Icon name="icon_headshot" folder="deathnotice" size={13} title={m("headshot")} />}
                  {blindAt(info, slot, k.tick) && <span className="tag">{m("flashedTag")}</span>}
                  <span className={`tag ${r.traded ? "ok" : "bad"}`}>{r.traded ? m("traded") : m("untraded")}</span>
                </button>
              </li>
            );
          })}
      </ul>

      <h3>{m("groupDuels")}</h3>
      <table className="table compact mv-duels">
        <tbody>
          {opponents.map((o) => {
            const [a, b] = duel(played, o);
            return (
              <tr key={o} className={cls(o)}>
                <td className={`name ${cls(o)}`}>{info.players[o].name}</td>
                <td className={a > b ? "pos" : a < b ? "neg" : ""} title={m("duelTitle", { a, b })}>
                  {a} : {b}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </aside>
  );
}

function Chip({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

const COL = 16; // largeur d'un round dans les graphes, en unités SVG

/** Barres de dégâts par round et moyenne glissante sur 5 rounds. */
function FormChart({ rounds }: { rounds: PlayerRound[] }) {
  const H = 70;
  const max = Math.max(100, ...rounds.map((r) => r.dmg));
  const y = (v: number) => H - (v / max) * (H - 4);
  const avg = rollingDamage(rounds);
  return (
    <svg className="mv-chart" viewBox={`0 0 ${rounds.length * COL} ${H}`}>
      <line x1={0} x2={rounds.length * COL} y1={y(100)} y2={y(100)} className="mv-grid" />
      {rounds.map((r, i) => (
        <rect key={i} x={i * COL + 3} y={y(r.dmg)} width={COL - 6} height={H - y(r.dmg)} className={`mv-bar ${r.side.toLowerCase()}`}>
          <title>{`R${r.round + 1}, ${m("dmgN", { n: r.dmg })}`}</title>
        </rect>
      ))}
      <polyline points={avg.map((v, i) => `${i * COL + COL / 2},${y(v)}`).join(" ")} className="mv-avg" />
    </svg>
  );
}

const marks = (): { key: DuelMark; label: string; title: string }[] => [
  { key: "kill", label: m("markKills"), title: m("markKillsTitle") },
  { key: "trade", label: m("markTrade"), title: m("markTradeTitle", { s: TRADE }) },
  { key: "failed", label: m("markFailed"), title: m("markFailedTitle", { s: TRADE }) },
  { key: "traded", label: m("markTraded"), title: m("markTradedTitle") },
  { key: "untraded", label: m("markUntraded"), title: m("markUntradedTitle") },
];

/**
 * Carte de ses duels : chaque marque est à sa position au moment du kill ou de sa mort,
 * un trait la relie à l'adversaire.
 * shortcut: Nuke/Vertigo, les deux étages se superposent sur le même radar.
 */
function DuelMap({
  info, rounds, cls, jump,
}: {
  info: MatchInfo;
  rounds: PlayerRound[];
  cls: (slot: number) => string;
  jump: (round: number, tick: number) => void;
}) {
  const [hidden, setHidden] = useState<Set<DuelMark>>(new Set());
  const cal = calibration(info.map);
  const events = duelEvents(rounds);
  if (!events.some((e) => e.me)) return <p className="muted small">{m("noPositions")}</p>;
  const MARKS = marks();
  const count = (k: DuelMark) => events.filter((e) => e.mark === k).length;
  const shown = events.filter((e) => e.me && !hidden.has(e.mark));
  const xy = (p: [number, number, number]) => toRadar(cal, p[0], p[1]);
  const toggle = (k: DuelMark) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <>
      <div className="mv-legend-marks">
        {MARKS.map((m) => (
          <button key={m.key} className={`btn btn-sm btn-line mv-mark-btn ${m.key}${hidden.has(m.key) ? " off" : ""}`} title={m.title} onClick={() => toggle(m.key)}>
            <svg width="12" height="12" viewBox="-6 -6 12 12"><MarkShape mark={m.key} /></svg>
            {m.label} <span className="muted">{count(m.key)}</span>
          </button>
        ))}
      </div>
      <svg className="mv-chart mv-duelmap" viewBox={`0 0 ${RADAR_SIZE} ${RADAR_SIZE}`}>
        <image href={radarUrl(info.map)} width={RADAR_SIZE} height={RADAR_SIZE} opacity={0.5} />
        {shown.map((e, i) => {
          const [x, y] = xy(e.me!);
          const foe = e.foe ? xy(e.foe) : null;
          return (
            <g key={i} className={`mv-mark ${e.mark}`} onClick={() => jump(e.k.round, e.k.tick)}>
              <title>{`R${e.k.round + 1}, ${MARKS.find((x) => x.key === e.mark)!.label}, ${
                e.other !== null && e.other >= 0 ? info.players[e.other].name : "?"
              }, ${killWeapon(e.k.weapon)}`}</title>
              {foe && <line x1={x} y1={y} x2={foe[0]} y2={foe[1]} className="mv-mark-line" />}
              {foe && <circle cx={foe[0]} cy={foe[1]} r={5} className={`mv-foe ${e.other !== null && e.other >= 0 ? cls(e.other) : ""}`} />}
              <g transform={`translate(${x},${y}) scale(2.4)`}>
                <MarkShape mark={e.mark} />
              </g>
            </g>
          );
        })}
      </svg>
      <p className="muted small">{m("duelMapNote")}</p>
    </>
  );
}

/** Rond pour un kill, croix pour une mort ; la couleur dit le type (voir CSS). */
function MarkShape({ mark }: { mark: DuelMark }) {
  return mark === "kill" || mark === "trade" ? <circle r={4} className="mv-shape" /> : <path d="M-4,-4L4,4M4,-4L-4,4" className="mv-shape" />;
}

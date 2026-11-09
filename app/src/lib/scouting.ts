// Rapport de scouting d'un adversaire, calculé sur l'en-tête des démos du cache, jamais les images.
import type { BombEvent, Kill, Player, Round, Side } from "./types";
import { dbscan } from "./cluster.ts";
import { buyType, type BuyType } from "./buy.ts";

/** Miroir de `cache::ScoutDemo` (Rust). */
export interface ScoutDemo {
  id: string;
  map: string;
  tickrate: number;
  players: Player[];
  rounds: Round[];
  kills: Kill[];
  nades: { kind: string; thrower: number | null; round: number; throwTick: number; detonateTick: number | null; x: number; y: number }[];
  bomb: BombEvent[];
  /** Clan de chaque joueur, "" si inconnu. */
  clans: string[];
}

export const SMOKE_RADIUS = 144; // rayon d'une smoke CS2, en unités du jeu
const SPOT = 150; // deux grenades à moins de 150 u = même spot (comme scripts/smokes.py)
const MIN_PCT = 0.1; // un spot n'est montré que s'il sert sur au moins 10 % des rounds

export interface VetoRow {
  map: string;
  matches: number;
  wins: number;
  ctWon: number;
  ctPlayed: number;
  tWon: number;
  tPlayed: number;
}

/** Bilan par map de l'équipe : matchs gagnés et rounds gagnés de chaque côté. Plus jouée d'abord. */
export function veto(demos: ScoutDemo[], team: string): VetoRow[] {
  const rows = new Map<string, VetoRow>();
  for (const d of demos) {
    const row = rows.get(d.map) ?? { map: d.map, matches: 0, wins: 0, ctWon: 0, ctPlayed: 0, tWon: 0, tPlayed: 0 };
    rows.set(d.map, row);
    const last = d.rounds[d.rounds.length - 1];
    if (!last) continue;
    const [us, them] = last.ctTeam === team ? [last.scoreCt, last.scoreT] : [last.scoreT, last.scoreCt];
    row.matches++;
    row.wins += us > them ? 1 : 0;
    for (const r of d.rounds) {
      if (r.ctTeam === team) {
        row.ctPlayed++;
        row.ctWon += r.winner === "CT" ? 1 : 0;
      } else if (r.tTeam === team) {
        row.tPlayed++;
        row.tWon += r.winner === "T" ? 1 : 0;
      }
    }
  }
  return [...rows.values()].sort((a, b) => b.matches - a.matches || b.wins / b.matches - a.wins / a.matches);
}

export interface Point {
  x: number;
  y: number;
}
/** Ce qui s'est passé derrière un point de la carte, de quoi rouvrir le round au bon moment. */
export interface Ev {
  /** Chemin de la démo (`ScoutDemo.id`). */
  demo: string;
  round: number;
  /** Moment de l'action : éclatement d'une grenade, plant, kill. */
  tick: number;
  /** Début de l'action s'il est bien avant (lancer d'une grenade) : la lecture part de là. */
  start?: number;
  player: number | null;
}
export interface Mark extends Point {
  ev: Ev;
  /** Moment de l'action, en secondes depuis la fin du freeze time. */
  t: number;
}
/** Spot de grenade fréquent : centre, part des rounds où il est utilisé, et un événement par round. */
export interface Spot extends Point {
  pct: number;
  events: Ev[];
}

/** Utilitaires suivis sur la carte (point d'éclatement), dans l'ordre des calques. */
export const UTILITY = ["smoke", "flash", "he", "molotov"] as const;
export type UtilityKind = (typeof UTILITY)[number];

export interface SideReport {
  /** Rounds joués par l'équipe de ce côté, sur la map. */
  rounds: number;
  won: number;
  /** Par type d'utilitaire : chaque point d'éclatement et les spots fréquents. */
  utility: Record<UtilityKind, { points: Mark[]; spots: Spot[] }>;
  /** Bombes posées par l'équipe (côté T seulement). */
  plants: Mark[];
  /** Plants par site lu dans la démo, le plus fréquent d'abord ; vide si la démo ne le dit pas (ancien cache). */
  sites: { site: string; n: number }[];
  /** Rounds où l'équipe fait le premier kill / subit la première mort, et où ça s'est passé. */
  openingKillRounds: number;
  openingDeathRounds: number;
  openingKills: Mark[];
  openingDeaths: Mark[];
  /** Rounds gagnés parmi ceux où l'équipe a fait le premier kill. */
  wonAfterOpening: number;
}

/** Spots fréquents : grenades regroupées par proximité, gardés s'ils servent sur au moins 10 % des rounds. */
function spots(points: (Mark & { key: string })[], rounds: number): Spot[] {
  if (!rounds) return [];
  const labels = dbscan(points.map((p) => [p.x, p.y]), SPOT, Math.max(2, Math.round(MIN_PCT * rounds)));
  const out: Spot[] = [];
  for (let k = 0; labels.includes(k); k++) {
    const g = points.filter((_, i) => labels[i] === k);
    const byRound = new Map(g.map((p) => [p.key, p.ev] as const)); // un événement par round, le dernier du round
    const pct = byRound.size / rounds;
    if (pct < MIN_PCT) continue;
    const x = g.reduce((s, p) => s + p.x, 0) / g.length, y = g.reduce((s, p) => s + p.y, 0) / g.length;
    out.push({ x, y, pct, events: [...byRound.values()] });
  }
  return out.sort((a, b) => b.pct - a.pct);
}

/**
 * Tout ce que fait l'équipe d'un côté sur une map, à partir de ses démos de cette map.
 * `range` (secondes depuis la fin du freeze time) ne garde que les points dans cette plage, spots compris ;
 * les compteurs (rounds, sites, premiers duels) restent sur tout le round.
 * `buy` ne garde que les rounds où l'équipe a ce type d'achat, compteurs compris.
 */
export function sideReport(demos: ScoutDemo[], team: string, side: Side, range?: [number, number], buy?: BuyType): SideReport {
  const rep: SideReport = {
    rounds: 0, won: 0, plants: [], sites: [],
    utility: { smoke: { points: [], spots: [] }, flash: { points: [], spots: [] }, he: { points: [], spots: [] }, molotov: { points: [], spots: [] } },
    openingKillRounds: 0, openingDeathRounds: 0, openingKills: [], openingDeaths: [], wonAfterOpening: 0,
  };
  const nades: Record<string, (Mark & { key: string })[]> = { smoke: [], flash: [], he: [], molotov: [] };
  const sites = new Map<string, number>();
  demos.forEach((d, di) => {
    const at = (ri: number, tick: number) => (tick - d.rounds[ri].freezeEndTick) / (d.tickrate || 64);
    const keep = (t: number) => !range || (t >= range[0] && t <= range[1]);
    const ours = new Set(
      d.rounds.flatMap((r, ri) =>
        (side === "CT" ? r.ctTeam : r.tTeam) === team && (!buy || buyType(r, ri, side) === buy) ? [ri] : [],
      ),
    );
    rep.rounds += ours.size;
    for (const ri of ours) rep.won += d.rounds[ri].winner === side ? 1 : 0;

    for (const n of d.nades) {
      if (!ours.has(n.round) || n.thrower === null || d.clans[n.thrower] !== team) continue;
      const ev = { demo: d.id, round: n.round, tick: n.detonateTick ?? n.throwTick, start: n.throwTick, player: n.thrower };
      const t = at(n.round, ev.tick);
      if (keep(t)) nades[n.kind]?.push({ x: n.x, y: n.y, key: `${di}:${n.round}`, ev, t });
    }

    if (side === "T") {
      for (const b of d.bomb) {
        const ri = d.rounds.findIndex((r) => b.tick >= r.startTick && b.tick <= r.officialEndTick);
        if (b.kind !== "plant" || !ours.has(ri)) continue;
        const t = at(ri, b.tick);
        if (keep(t)) rep.plants.push({ x: b.x, y: b.y, ev: { demo: d.id, round: ri, tick: b.tick, player: b.player }, t });
        if (b.site) sites.set(b.site, (sites.get(b.site) ?? 0) + 1);
      }
    }

    const first = new Map<number, Kill>();
    for (const k of d.kills) {
      if (!ours.has(k.round) || k.attacker === null || k.victim === null || k.attacker === k.victim) continue;
      const f = first.get(k.round);
      if (!f || k.tick < f.tick) first.set(k.round, k);
    }
    for (const [ri, k] of first) {
      if (d.clans[k.victim!] === team) {
        rep.openingDeathRounds++;
        const ev = { demo: d.id, round: ri, tick: k.tick, player: k.victim };
        const t = at(ri, k.tick);
        if (k.victimPos && keep(t)) rep.openingDeaths.push({ x: k.victimPos[0], y: k.victimPos[1], ev, t });
      } else if (d.clans[k.attacker!] === team) {
        rep.openingKillRounds++;
        const ev = { demo: d.id, round: ri, tick: k.tick, player: k.attacker };
        const t = at(ri, k.tick);
        if (k.attackerPos && keep(t)) rep.openingKills.push({ x: k.attackerPos[0], y: k.attackerPos[1], ev, t });
        rep.wonAfterOpening += d.rounds[ri].winner === side ? 1 : 0;
      }
    }
  });
  for (const k of UTILITY) rep.utility[k] = { points: nades[k], spots: spots(nades[k], rep.rounds) };
  rep.sites = [...sites].map(([site, n]) => ({ site, n })).sort((a, b) => b.n - a.n);
  return rep;
}

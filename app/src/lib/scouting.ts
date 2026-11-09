// Rapport de scouting d'un adversaire, calculé sur l'en-tête des démos du cache, jamais les images.
import type { BombEvent, Kill, Player, Round, Side } from "./types";
import { dbscan } from "./cluster.ts";

/** Miroir de `cache::ScoutDemo` (Rust). */
export interface ScoutDemo {
  id: string;
  map: string;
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
/** Spot de grenade fréquent : centre et part des rounds où il est utilisé. */
export interface Spot extends Point {
  pct: number;
}

/** Utilitaires suivis sur la carte (point d'éclatement), dans l'ordre des calques. */
export const UTILITY = ["smoke", "flash", "he", "molotov"] as const;
export type UtilityKind = (typeof UTILITY)[number];

export interface SideReport {
  /** Rounds joués par l'équipe de ce côté, sur la map. */
  rounds: number;
  won: number;
  /** Par type d'utilitaire : chaque point d'éclatement et les spots fréquents. */
  utility: Record<UtilityKind, { points: Point[]; spots: Spot[] }>;
  /** Bombes posées par l'équipe (côté T seulement). */
  plants: Point[];
  /** Plants par site lu dans la démo, le plus fréquent d'abord ; vide si la démo ne le dit pas (ancien cache). */
  sites: { site: string; n: number }[];
  /** Rounds où l'équipe fait le premier kill / subit la première mort, et où ça s'est passé. */
  openingKillRounds: number;
  openingDeathRounds: number;
  openingKills: Point[];
  openingDeaths: Point[];
  /** Rounds gagnés parmi ceux où l'équipe a fait le premier kill. */
  wonAfterOpening: number;
}

/** Spots fréquents : grenades regroupées par proximité, gardés s'ils servent sur au moins 10 % des rounds. */
function spots(points: (Point & { key: string })[], rounds: number): Spot[] {
  if (!rounds) return [];
  const labels = dbscan(points.map((p) => [p.x, p.y]), SPOT, Math.max(2, Math.round(MIN_PCT * rounds)));
  const out: Spot[] = [];
  for (let k = 0; labels.includes(k); k++) {
    const g = points.filter((_, i) => labels[i] === k);
    const pct = new Set(g.map((p) => p.key)).size / rounds;
    if (pct < MIN_PCT) continue;
    out.push({ x: g.reduce((s, p) => s + p.x, 0) / g.length, y: g.reduce((s, p) => s + p.y, 0) / g.length, pct });
  }
  return out.sort((a, b) => b.pct - a.pct);
}

/** Tout ce que fait l'équipe d'un côté sur une map, à partir de ses démos de cette map. */
export function sideReport(demos: ScoutDemo[], team: string, side: Side): SideReport {
  const rep: SideReport = {
    rounds: 0, won: 0, plants: [], sites: [],
    utility: { smoke: { points: [], spots: [] }, flash: { points: [], spots: [] }, he: { points: [], spots: [] }, molotov: { points: [], spots: [] } },
    openingKillRounds: 0, openingDeathRounds: 0, openingKills: [], openingDeaths: [], wonAfterOpening: 0,
  };
  const nades: Record<string, (Point & { key: string })[]> = { smoke: [], flash: [], he: [], molotov: [] };
  const sites = new Map<string, number>();
  demos.forEach((d, di) => {
    const ours = new Set(d.rounds.flatMap((r, ri) => ((side === "CT" ? r.ctTeam : r.tTeam) === team ? [ri] : [])));
    rep.rounds += ours.size;
    for (const ri of ours) rep.won += d.rounds[ri].winner === side ? 1 : 0;

    for (const n of d.nades) {
      if (!ours.has(n.round) || n.thrower === null || d.clans[n.thrower] !== team) continue;
      nades[n.kind]?.push({ x: n.x, y: n.y, key: `${di}:${n.round}` });
    }

    if (side === "T") {
      for (const b of d.bomb) {
        const ri = d.rounds.findIndex((r) => b.tick >= r.startTick && b.tick <= r.officialEndTick);
        if (b.kind !== "plant" || !ours.has(ri)) continue;
        rep.plants.push({ x: b.x, y: b.y });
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
        if (k.victimPos) rep.openingDeaths.push({ x: k.victimPos[0], y: k.victimPos[1] });
      } else if (d.clans[k.attacker!] === team) {
        rep.openingKillRounds++;
        if (k.attackerPos) rep.openingKills.push({ x: k.attackerPos[0], y: k.attackerPos[1] });
        rep.wonAfterOpening += d.rounds[ri].winner === side ? 1 : 0;
      }
    }
  });
  for (const k of UTILITY) rep.utility[k] = { points: nades[k], spots: spots(nades[k], rep.rounds) };
  rep.sites = [...sites].map(([site, n]) => ({ site, n })).sort((a, b) => b.n - a.n);
  return rep;
}

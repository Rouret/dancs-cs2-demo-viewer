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
  nades: { kind: string; thrower: number | null; round: number; x: number; y: number }[];
  bomb: BombEvent[];
  /** Clan de chaque joueur, "" si inconnu. */
  clans: string[];
}

/** Zone de data/zones/<map>.json ; `site` vaut "A", "B"… pour les sites de bombe. */
export interface Zone {
  name: string;
  site: string | null;
  polygon: [number, number][];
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

export interface SideReport {
  /** Rounds joués par l'équipe de ce côté, sur la map. */
  rounds: number;
  won: number;
  smokes: Point[];
  smokeSpots: Spot[];
  molotovs: Point[];
  molotovSpots: Spot[];
  /** Bombes posées par l'équipe (côté T seulement). */
  plants: Point[];
  /** Plants par site (« ? » hors des zones), le plus fréquent d'abord ; vide si la map n'a pas de zones. */
  sites: { site: string; n: number }[];
  /** Rounds où l'équipe fait le premier kill / subit la première mort, et où ça s'est passé. */
  openingKillRounds: number;
  openingDeathRounds: number;
  openingKills: Point[];
  openingDeaths: Point[];
  /** Rounds gagnés parmi ceux où l'équipe a fait le premier kill. */
  wonAfterOpening: number;
}

function inPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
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
export function sideReport(demos: ScoutDemo[], team: string, side: Side, zones: Zone[]): SideReport {
  const rep: SideReport = {
    rounds: 0, won: 0, smokes: [], smokeSpots: [], molotovs: [], molotovSpots: [], plants: [], sites: [],
    openingKillRounds: 0, openingDeathRounds: 0, openingKills: [], openingDeaths: [], wonAfterOpening: 0,
  };
  const smokes: (Point & { key: string })[] = [];
  const molotovs: (Point & { key: string })[] = [];
  const sites = new Map<string, number>();
  demos.forEach((d, di) => {
    const ours = new Set(d.rounds.flatMap((r, ri) => ((side === "CT" ? r.ctTeam : r.tTeam) === team ? [ri] : [])));
    rep.rounds += ours.size;
    for (const ri of ours) rep.won += d.rounds[ri].winner === side ? 1 : 0;

    for (const n of d.nades) {
      if (!ours.has(n.round) || n.thrower === null || d.clans[n.thrower] !== team) continue;
      const p = { x: n.x, y: n.y, key: `${di}:${n.round}` };
      if (n.kind === "smoke") smokes.push(p);
      else if (n.kind === "molotov") molotovs.push(p);
    }

    if (side === "T") {
      for (const b of d.bomb) {
        const ri = d.rounds.findIndex((r) => b.tick >= r.startTick && b.tick <= r.officialEndTick);
        if (b.kind !== "plant" || !ours.has(ri)) continue;
        rep.plants.push({ x: b.x, y: b.y });
        if (zones.length) {
          const site = zones.find((z) => z.site && inPolygon(b.x, b.y, z.polygon))?.site ?? "?";
          sites.set(site, (sites.get(site) ?? 0) + 1);
        }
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
  rep.smokes = smokes;
  rep.molotovs = molotovs;
  rep.smokeSpots = spots(smokes, rep.rounds);
  rep.molotovSpots = spots(molotovs, rep.rounds);
  rep.sites = [...sites].map(([site, n]) => ({ site, n })).sort((a, b) => b.n - a.n);
  return rep;
}

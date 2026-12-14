// Stats des joueurs calculées à partir des événements de la démo (kills, dégâts, flashs). Aucun texte ni affichage ici.
import type { Kill, MatchInfo, Round, Side } from "./types.ts";

export const TRADE = 5; // s : une mort vengée dans ce délai est « tradée »
export const MIN_FLASH = 1; // s : un ennemi aveuglé moins longtemps ne compte pas

/** Ce qu'un joueur a fait dans un round. */
export interface PlayerRound {
  round: number;
  side: Side | "";
  kills: Kill[];
  death: Kill | null;
  assist: boolean;
  dmg: number;
  /** Sa mort a été vengée dans les TRADE secondes. */
  traded: boolean;
  /** Il est mort en allant venger un coéquipier : son tueur venait d'en tuer un autre. */
  tradeFailed: boolean;
  /** Ses kills de vengeance. */
  trades: Kill[];
  fk: boolean;
  fd: boolean;
  clutch: { vs: number; won: boolean } | null;
  flashAssists: number;
  enemiesFlashed: number;
  won: boolean;
}

/**
 * Round par round, pour chaque joueur, à partir des seuls événements (kills, dégâts, flashs).
 * shortcut: un joueur est supposé présent à tous les rounds, une déconnexion fausse KAST et clutchs ; lire la présence dans les frames si besoin.
 */
export function playerRounds(info: MatchInfo, teamOf: string[]): PlayerRound[][] {
  const tr = info.tickrate;
  const out: PlayerRound[][] = info.players.map(() => []);
  const enemy = (a: number | null, b: number | null) =>
    a !== null && b !== null && a >= 0 && !!teamOf[a] && !!teamOf[b] && teamOf[a] !== teamOf[b];
  const roundAt = (t: number) => info.rounds.findIndex((r) => t >= r.startTick && t <= r.officialEndTick);
  const dmg = info.rounds.map(() => info.players.map(() => 0));
  for (const d of info.damages) {
    if (d.team || d.attacker === null || d.attacker === d.victim) continue;
    const r = roundAt(d.tick);
    if (r >= 0) dmg[r][d.attacker] += d.dmg;
  }
  const flashed = info.rounds.map(() => info.players.map(() => 0));
  const b = info.blinds ?? [];
  for (let i = 0; i < b.length; i += 4) {
    const r = roundAt(b[i]);
    if (r >= 0 && b[i + 3] >= MIN_FLASH && enemy(b[i + 2], b[i + 1])) flashed[r][b[i + 2]]++;
  }

  info.rounds.forEach((r, ri) => {
    const side = (s: number): Side | "" => (teamOf[s] === r.ctTeam ? "CT" : teamOf[s] === r.tTeam ? "T" : "");
    const lines = info.players.map(
      (_, s): PlayerRound => ({
        round: ri, side: side(s), kills: [], death: null, assist: false, dmg: dmg[ri][s], traded: false,
        tradeFailed: false, trades: [], fk: false, fd: false, clutch: null, flashAssists: 0, enemiesFlashed: flashed[ri][s],
        won: side(s) !== "" && side(s) === r.winner,
      }),
    );
    const ks = info.kills.filter((k) => k.round === ri).sort((x, y) => x.tick - y.tick);
    const alive = [r.ctTeam, r.tTeam].map((t) => new Set(info.players.map((_, s) => s).filter((s) => teamOf[s] === t)));
    let opened = false;
    ks.forEach((k, i) => {
      if (k.victim !== null) lines[k.victim].death = k;
      if (k.assister !== null && k.assister >= 0) {
        lines[k.assister].assist = true;
        if (k.flashAssist) lines[k.assister].flashAssists++;
      }
      if (enemy(k.attacker, k.victim)) {
        const a = k.attacker!, v = k.victim!;
        lines[a].kills.push(k);
        if (!opened) [opened, lines[a].fk, lines[v].fd] = [true, true, true];
        lines[v].tradeFailed = ks
          .slice(0, i)
          .some((k0) => k.tick - k0.tick <= TRADE * tr && k0.attacker === a && k0.victim !== null && k0.victim !== v && teamOf[k0.victim] === teamOf[v]);
        // Vengé si un coéquipier de la victime tue le tueur dans les TRADE secondes.
        const avenger = ks
          .slice(i + 1)
          .find((k2) => k2.tick - k.tick <= TRADE * tr && k2.victim === a && k2.attacker !== null && teamOf[k2.attacker] === teamOf[v]);
        if (avenger) {
          lines[v].traded = true;
          const t = lines[avenger.attacker!].trades;
          if (!t.includes(avenger)) t.push(avenger);
        }
      }
      if (k.victim !== null) for (const a of alive) a.delete(k.victim);
      // Dernier vivant de son équipe face à au moins un ennemi : début de clutch.
      alive.forEach((team, t) => {
        const foes = alive[1 - t].size;
        if (team.size !== 1 || foes === 0) return;
        const s = [...team][0];
        lines[s].clutch ??= { vs: foes, won: lines[s].won };
      });
    });
    lines.forEach((l, s) => out[s].push(l));
  });
  return out;
}

export interface Totals {
  slot: number;
  rounds: number;
  k: number;
  d: number;
  a: number;
  hs: number;
  adr: number;
  kast: number;
  fk: number;
  fd: number;
  trades: number;
  multi: number;
  clutchWon: number;
  clutchPlayed: number;
  fa: number;
  ef: number;
}

/** Stats d'un joueur sur une sélection de ses rounds (un côté, un type d'achat…). */
export function totals(slot: number, rs: PlayerRound[]): Totals {
  const n = rs.length;
  const sum = (f: (r: PlayerRound) => number) => rs.reduce((x, r) => x + f(r), 0);
  const k = sum((r) => r.kills.length);
  return {
    slot, rounds: n, k, d: sum((r) => +!!r.death), a: sum((r) => +r.assist),
    hs: k ? sum((r) => r.kills.filter((x) => x.headshot).length) / k : 0,
    adr: n ? sum((r) => r.dmg) / n : 0,
    kast: n ? sum((r) => +(r.kills.length > 0 || r.assist || !r.death || r.traded)) / n : 0,
    fk: sum((r) => +r.fk), fd: sum((r) => +r.fd), trades: sum((r) => r.trades.length),
    multi: sum((r) => +(r.kills.length >= 2)),
    clutchWon: sum((r) => +!!r.clutch?.won), clutchPlayed: sum((r) => +!!r.clutch),
    fa: sum((r) => r.flashAssists), ef: sum((r) => r.enemiesFlashed),
  };
}

/** Duels d'un joueur contre un adversaire sur ces rounds : [kills, morts]. */
export function duel(rounds: PlayerRound[], opponent: number): [number, number] {
  return [
    rounds.reduce((n, r) => n + r.kills.filter((k) => k.victim === opponent).length, 0),
    rounds.filter((r) => r.death?.attacker === opponent).length,
  ];
}

/** Dégâts moyens sur les 5 derniers rounds joués, à chaque round. */
export function rollingDamage(rounds: PlayerRound[]): number[] {
  return rounds.map((_, i) => {
    const w = rounds.slice(Math.max(0, i - 4), i + 1).filter((r) => r.side !== "");
    return w.length ? w.reduce((n, r) => n + r.dmg, 0) / w.length : 0;
  });
}

/** Le joueur est aveuglé à ce tick. */
export function blindAt(info: MatchInfo, slot: number, tick: number): boolean {
  const b = info.blinds ?? [];
  for (let i = 0; i < b.length; i += 4)
    if (b[i + 1] === slot && b[i] <= tick && tick <= b[i] + b[i + 3] * info.tickrate) return true;
  return false;
}

export type DuelMark = "kill" | "trade" | "traded" | "untraded" | "failed";
export interface DuelEvent {
  mark: DuelMark;
  k: Kill;
  me: Kill["victimPos"];
  foe: Kill["victimPos"];
  other: number | null;
}

/** Kills et morts d'un joueur sur ces rounds, avec sa position et celle de l'adversaire. */
export function duelEvents(rounds: PlayerRound[]): DuelEvent[] {
  const events: DuelEvent[] = [];
  for (const r of rounds) {
    for (const k of r.kills)
      events.push({ mark: r.trades.includes(k) ? "trade" : "kill", k, me: k.attackerPos, foe: k.victimPos, other: k.victim });
    const d = r.death;
    if (d)
      events.push({
        mark: r.tradeFailed ? "failed" : r.traded ? "traded" : "untraded",
        k: d, me: d.victimPos, foe: d.attacker !== d.victim ? d.attackerPos : null, other: d.attacker,
      });
  }
  return events;
}

const UTILITY = new Set(["hegrenade", "inferno", "molotov", "incgrenade", "flashbang", "smokegrenade", "decoy"]);

/** Stats d'un joueur jusqu'à un instant donné. */
export interface Line {
  slot: number;
  side: "ct" | "t" | "";
  kills: number;
  deaths: number;
  assists: number;
  hs: number;
  dmg: number;
  utilDmg: number;
}

/**
 * Stats de chaque joueur jusqu'à l'instant affiché : sur le round en cours ou sur le match
 * jusqu'à ce round (les événements à venir ne sont pas comptés, comme dans le kill feed).
 */
export function computeStats(info: MatchInfo, round: number, tick: number, scope: "round" | "match"): Line[] {
  const from = scope === "round" ? info.rounds[round].startTick : info.rounds[0].startTick;
  const lines: Line[] = info.players.map((_, slot) => ({
    slot, side: "", kills: 0, deaths: 0, assists: 0, hs: 0, dmg: 0, utilDmg: 0,
  }));
  const inRange = (t: number) => t >= from && t <= tick;
  for (const k of info.kills) {
    if (!inRange(k.tick)) continue;
    if (k.victim !== null) lines[k.victim].deaths++;
    if (k.attacker !== null && k.attacker !== k.victim) {
      lines[k.attacker].kills++;
      if (k.headshot) lines[k.attacker].hs++;
    }
    if (k.assister !== null) lines[k.assister].assists++;
  }
  for (const d of info.damages) {
    if (!inRange(d.tick) || d.attacker === null || d.attacker === d.victim || d.team) continue;
    lines[d.attacker].dmg += d.dmg;
    if (UTILITY.has(d.weapon)) lines[d.attacker].utilDmg += d.dmg;
  }
  return lines;
}

/** Rounds gagnés par l'équipe AVANT le round d'index `round`. */
export function scoreBefore(rounds: Round[], round: number, team: string): number {
  return rounds.slice(0, round).filter((r) => (r.winner === "CT" ? r.ctTeam : r.tTeam) === team).length;
}

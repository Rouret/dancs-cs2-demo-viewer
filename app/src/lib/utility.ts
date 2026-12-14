// Utilitaires du match : où ils éclatent, et les erreurs commises avec. Aucun texte ni affichage ici.
import { deathUnderFlash } from "./errors.ts";
import { calibration, RADAR_SIZE, toRadar } from "./maps.ts";
import { flashLevel, type MatchInfo, type Nade, type NadeKind, type Side } from "./types.ts";

/** Armes dont les dégâts viennent d'une grenade. */
export const DMG_UTIL = new Set(["hegrenade", "inferno", "molotov", "incgrenade"]);

export const CELL = 32; // côté d'une case, en pixels radar (grille de 32 × 32 cases)
export const GRID = RADAR_SIZE / CELL;

export type Cell = { nades: Nade[]; rounds: Set<number> };
export interface NadeFilter {
  kind: NadeKind | "all";
  /** Équipe (clan) du lanceur, ou "all". */
  team: string;
  side: Side | "all";
}

/** Côté du lanceur dans ce round, null si son équipe est inconnue. */
export const nadeSide = (info: MatchInfo, teamOf: string[], n: Nade): Side | null =>
  n.thrower === null || !teamOf[n.thrower] ? null : teamOf[n.thrower] === info.rounds[n.round].ctTeam ? "CT" : "T";

/**
 * Grenades regroupées par case du radar (index = ligne * GRID + colonne), leurres exclus. `nades` : toutes
 * celles du filtre ; `rounds` : nombre de rounds où ce filtre pouvait lancer. `teamOf` : équipe (clan) de chaque joueur, "" si inconnue.
 */
export function nadeGrid(info: MatchInfo, teamOf: string[], { kind, team, side }: NadeFilter) {
  const cal = calibration(info.map);
  const nades = info.nades.filter(
    (n) =>
      n.kind !== "decoy" &&
      (kind === "all" || n.kind === kind) &&
      (team === "all" || (n.thrower !== null && teamOf[n.thrower] === team)) &&
      (side === "all" || nadeSide(info, teamOf, n) === side),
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
  return { nades, cells, rounds };
}

export const MIN_FLASH = 1; // s : une flash alliée plus courte ne gêne pas vraiment
const MERGE_DMG = 8; // s : les dégâts d'une même molotov / HE dans cette fenêtre forment un seul incident

export interface Incident {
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

/** Gravité d'une victime dans un incident, de 1 (léger) à 3 (grave) : pilote la couleur. */
export function severity(i: Incident, k: number): 1 | 2 | 3 {
  if (i.kind === "kill" || i.fatal[k]) return 3;
  const v = i.parts[k];
  if (i.kind === "flash") return flashLevel(v) === "blanc" ? 3 : flashLevel(v) === "flashé" ? 2 : 1;
  return v >= 50 ? 3 : v >= 25 ? 2 : 1;
}

/** Erreurs d'utilitaires de chaque joueur sur ses coéquipiers (flashs, dégâts, kills), dans l'ordre du match. */
export function utilityIncidents(info: MatchInfo, teamOf: string[]): Incident[][] {
  const tr = info.tickrate;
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
}

export type ErrCol = "flashes" | "white" | "flashSec" | "dmg" | "kills";

/** Total des incidents d'un joueur, par colonne du tableau. */
export function incidentTotals(l: Incident[]): Record<ErrCol, number> {
  const f = l.filter((i) => i.kind === "flash");
  return {
    flashes: f.reduce((n, i) => n + i.victims.length, 0),
    white: f.reduce((n, i) => n + i.parts.filter((d) => flashLevel(d) === "blanc").length, 0),
    flashSec: f.reduce((n, i) => n + i.value, 0),
    dmg: l.filter((i) => i.kind === "dmg").reduce((n, i) => n + i.value, 0),
    kills: l.filter((i) => i.kind === "kill").length,
  };
}

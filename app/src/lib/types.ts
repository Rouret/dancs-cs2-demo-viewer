// Miroir des structures Rust (src-tauri/src/model.rs).
import { m } from "../i18n/lib.ts";

export interface Player {
  steamid: string;
  name: string;
}

export interface Round {
  num: number;
  startTick: number;
  freezeEndTick: number;
  endTick: number;
  officialEndTick: number;
  winner: "CT" | "T" | string;
  reason: string;
  ctTeam: string;
  tTeam: string;
  scoreCt: number;
  scoreT: number;
  /** Valeur de l'équipement de l'équipe CT puis T, 5 s après le freeze time ; 0 ou absent dans un ancien cache. */
  equipCt?: number;
  equipT?: number;
}

export interface Kill {
  tick: number;
  round: number;
  attacker: number | null;
  victim: number | null;
  assister: number | null;
  weapon: string;
  headshot: boolean;
  wallbang: boolean;
  throughSmoke: boolean;
  noscope: boolean;
  attackerBlind: boolean;
  flashAssist: boolean;
  /** Positions [x, y, z] du tueur et de la victime au kill (absentes des démos exportées avant). */
  attackerPos?: [number, number, number] | null;
  victimPos?: [number, number, number] | null;
}

export interface Damage {
  tick: number;
  attacker: number | null;
  victim: number | null;
  dmg: number;
  weapon: string;
  /** Dégâts sur un coéquipier. */
  team: boolean;
}

export type NadeKind = "smoke" | "flash" | "he" | "molotov" | "decoy";

export interface Nade {
  kind: NadeKind;
  thrower: number | null;
  round: number;
  throwTick: number;
  detonateTick: number | null;
  endTick: number | null;
  x: number;
  y: number;
  z: number;
  /** [tick, x, y, z] aplati */
  path: number[];
}

export interface BombEvent {
  /** Site où était le joueur (« A », « B »), lu dans la démo ; vide sinon ou dans un ancien cache. */
  site?: string;
  kind: "plant" | "defuse" | "explode" | "plant_begin" | "defuse_begin";
  tick: number;
  player: number | null;
  x: number;
  y: number;
  z: number;
}

export interface MatchInfo {
  id: string;
  fileName: string;
  map: string;
  tickrate: number;
  frameStep: number;
  playerFields: number;
  invSlots: number;
  server: string;
  players: Player[];
  items: string[];
  rounds: Round[];
  kills: Kill[];
  nades: Nade[];
  bomb: BombEvent[];
  damages: Damage[];
  /** [tick, joueur, rayon, pas (1/0)] aplati par 4. */
  sounds: number[];
  /** Balles à travers une smoke : [tick, joueur, index de la smoke dans nades, yaw] aplati par 4. */
  smokeShots: number[];
  /** Joueurs flashés : [tick, joueur, lanceur (-1 si inconnu), durée en s] aplati par 4. */
  blinds?: number[];
}

/** Démo de la bibliothèque, telle que renvoyée par la commande Rust `library`. */
export interface LibraryDemo {
  path: string;
  fileName: string;
  map: string;
  teamA: string;
  scoreA: number;
  teamB: string;
  scoreB: number;
  cachedAt: number;
}

/** Drapeaux d'état d'un joueur (voir model.rs). */
export const FLAG = {
  ALIVE: 1,
  HELMET: 2,
  DEFUSER: 4,
  DEFUSING: 8,
  CT: 16,
  T: 32,
  DUCKING: 64,
} as const;

export type Side = "CT" | "T";

/** État d'un joueur à un instant donné (interpolé). */
export interface PlayerState {
  present: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  armor: number;
  money: number;
  flags: number;
  alive: boolean;
  side: Side | null;
  weapon: string;
  inventory: string[];
}

export type FlashLevel = "léger" | "flashé" | "blanc";

/**
 * Niveau d'un flash d'après sa durée totale, seule info fiable des démos (flash_max_alpha vaut toujours 255).
 * Seuils empiriques : les durées se groupent sous 1 s (dos ou loin) et au-delà de 3 s (pris en face).
 */
export function flashLevel(seconds: number): FlashLevel {
  return seconds >= 3 ? "blanc" : seconds >= 1 ? "flashé" : "léger";
}

/** Libellé affiché d'un niveau de flash, dans la langue courante (les valeurs de FlashLevel restent des clés). */
export function flashLevelLabel(level: FlashLevel): string {
  return m(level === "blanc" ? "flashWhite" : level === "flashé" ? "flashFlashed" : "flashLight");
}

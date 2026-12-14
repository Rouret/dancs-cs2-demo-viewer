// Erreurs de jeu calculées à partir des événements de la démo (kills, aveuglements). Un type d'erreur =
// une entrée de ERROR_KINDS + sa détection dans matchErrors ; les suivants (stuff mal placé, placement)
// s'ajoutent de la même façon.
import type { Kill, MatchInfo } from "./types.ts";
import { m } from "../i18n/lib.ts";

/** s : marge après la fin de l'aveuglement, le joueur n'a pas encore retrouvé la vue. */
export const FLASH_DEATH_GRACE = 0.5;
/** s : flash alliée trop longue, même seuil que le « blanc » de flashLevel. */
export const LONG_FLASH = 3;

/** Kill du joueur aveuglé à `tick` pendant `dur` s, survenu pendant l'aveuglement ou dans les FLASH_DEATH_GRACE s après. */
export function deathUnderFlash(kills: Kill[], victim: number, tick: number, dur: number, tickrate: number): Kill | undefined {
  const end = tick + (dur + FLASH_DEATH_GRACE) * tickrate;
  return kills.find((k) => k.victim === victim && k.tick >= tick && k.tick <= end);
}

export type ErrorKind = "flashDeath" | "longFlash" | "teamKill";
// Getters : les textes sont lus dans la langue courante à chaque rendu.
export const ERROR_KINDS: { key: ErrorKind; label: string; title: string }[] = [
  {
    key: "flashDeath",
    get label() { return m("flashDeath"); },
    get title() { return m("flashDeathTitle", { grace: FLASH_DEATH_GRACE }); },
  },
  { key: "longFlash", get label() { return m("longFlash"); }, get title() { return m("longFlashTitle", { s: LONG_FLASH }); } },
  { key: "teamKill", get label() { return m("teamKill"); }, get title() { return m("teamKillTitle"); } },
];

export interface MatchError {
  kind: ErrorKind;
  round: number;
  tick: number;
  /** Joueur fautif. */
  author: number;
  victim: number;
  /** Durée d'aveuglement (s) pour une flash, arme pour un kill. */
  detail: number | string;
}

/** Toutes les erreurs du match, triées dans le temps. `teamOf` : équipe (clan) de chaque joueur, "" si inconnue. */
export function matchErrors(info: MatchInfo, teamOf: string[]): MatchError[] {
  const mate = (a: number | null, b: number | null) =>
    a !== null && a >= 0 && b !== null && a !== b && teamOf[a] !== "" && teamOf[a] === teamOf[b];
  const roundAt = (t: number) => info.rounds.findIndex((r) => t >= r.startTick && t <= r.officialEndTick);
  const out: MatchError[] = [];
  const b = info.blinds ?? [];
  for (let i = 0; i < b.length; i += 4) {
    const [tick, victim, author, dur] = [b[i], b[i + 1], b[i + 2], b[i + 3]];
    if (!mate(author, victim)) continue;
    const death = deathUnderFlash(info.kills, victim, tick, dur, info.tickrate);
    // Une flash mortelle n'est listée qu'une fois, comme mort, même si elle était aussi longue.
    if (death) out.push({ kind: "flashDeath", round: death.round, tick, author, victim, detail: dur });
    else if (dur >= LONG_FLASH) out.push({ kind: "longFlash", round: roundAt(tick), tick, author, victim, detail: dur });
  }
  for (const k of info.kills) {
    if (mate(k.attacker, k.victim)) out.push({ kind: "teamKill", round: k.round, tick: k.tick, author: k.attacker!, victim: k.victim!, detail: k.weapon });
  }
  return out.sort((x, y) => x.tick - y.tick);
}

/** Self-check de la fenêtre « mort pendant / juste après la flash » (lancé en dev). */
export function selfCheck() {
  const kill = (tick: number, victim: number) => ({ tick, victim }) as Kill;
  const ks = [kill(100, 1), kill(500, 2), kill(1000, 3)];
  // tickrate 64, flash de 2 s à 400 : fenêtre [400, 400 + 2.5 * 64 = 560]
  console.assert(deathUnderFlash(ks, 2, 400, 2, 64)?.tick === 500, "mort pendant la flash");
  console.assert(deathUnderFlash(ks, 2, 380, 1.5, 64)?.tick === 500, "mort dans la demi-seconde après");
  console.assert(deathUnderFlash(ks, 2, 380, 1, 64) === undefined, "mort trop tard");
  console.assert(deathUnderFlash(ks, 1, 200, 3, 64) === undefined, "mort avant la flash");
  console.assert(deathUnderFlash(ks, 3, 400, 2, 64) === undefined, "autre joueur");
}
if (import.meta.env?.DEV) selfCheck();

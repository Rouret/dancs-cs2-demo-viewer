import { MatchInfo, Round } from "./types";
import { m } from "../i18n/lib";

const ROUND_TIME = 115; // 1:55
const BOMB_TIME = 40;

export function fmt(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface RoundClock {
  phase: "freeze" | "live" | "bomb" | "over";
  label: string;
  seconds: number;
}

/** Horloge du round telle qu'affichée en jeu. */
export function roundClock(info: MatchInfo, r: Round, tick: number): RoundClock {
  const tr = info.tickrate;
  if (tick >= r.endTick) return { phase: "over", label: m("roundOver"), seconds: 0 };
  if (tick < r.freezeEndTick) {
    const s = (r.freezeEndTick - tick) / tr;
    return { phase: "freeze", label: fmt(s), seconds: s };
  }
  const plant = info.bomb.find((b) => b.kind === "plant" && b.tick >= r.freezeEndTick && b.tick <= tick && b.tick <= r.endTick);
  if (plant) {
    const s = BOMB_TIME - (tick - plant.tick) / tr;
    return { phase: "bomb", label: fmt(s), seconds: s };
  }
  const s = ROUND_TIME - (tick - r.freezeEndTick) / tr;
  return { phase: "live", label: fmt(s), seconds: s };
}

/** Temps écoulé depuis le début de l'action (fin du freeze), pour le kill feed. */
export function sinceFreeze(info: MatchInfo, r: Round, tick: number): string {
  return fmt(ROUND_TIME - (tick - r.freezeEndTick) / info.tickrate);
}

/** « Round 4 à 1:48 » : numéro du round et horloge du jeu à ce moment. */
export function when(info: MatchInfo, round: number, tick: number): string {
  return m("when", { round: round + 1, time: sinceFreeze(info, info.rounds[round], tick) });
}

// Getters : textes lus dans la langue courante.
export const REASONS: Record<string, string> = {
  get ct_killed() { return m("ctKilled"); },
  get t_killed() { return m("tKilled"); },
  get bomb_exploded() { return m("bombExploded"); },
  get bomb_defused() { return m("bombDefused"); },
  get time_ran_out() { return m("timeRanOut"); },
  get target_saved() { return m("timeRanOut"); },
  get t_surrender() { return m("tSurrender"); },
  get ct_surrender() { return m("ctSurrender"); },
};

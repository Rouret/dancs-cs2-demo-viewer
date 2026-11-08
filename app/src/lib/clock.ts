import { MatchInfo, Round } from "./types";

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
  if (tick >= r.endTick) return { phase: "over", label: "Fin du round", seconds: 0 };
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
  return `Round ${round + 1} à ${sinceFreeze(info, info.rounds[round], tick)}`;
}

export const REASONS: Record<string, string> = {
  ct_killed: "CT éliminés",
  t_killed: "T éliminés",
  bomb_exploded: "Bombe explosée",
  bomb_defused: "Bombe désamorcée",
  time_ran_out: "Temps écoulé",
  target_saved: "Temps écoulé",
  t_surrender: "Abandon T",
  ct_surrender: "Abandon CT",
};

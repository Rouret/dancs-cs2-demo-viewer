// Type d'achat d'une équipe sur un round. Mêmes seuils que scripts/patterns.py (buy_type).
import type { Round, Side } from "./types.ts";

export const BUY_TYPES = ["pistol", "eco", "force", "full"] as const;
export type BuyType = (typeof BUY_TYPES)[number];

const ECO_MAX = 6000;
const FULL_MIN = 18000;
const PISTOL_ROUNDS = new Set([0, 12]); // MR12 : 1er round de chaque mi-temps

/** Type d'achat d'un camp sur le round d'index `ri` ; null si la démo vient d'un ancien cache sans valeur d'équipement. */
export function buyType(round: Round, ri: number, side: Side): BuyType | null {
  if (PISTOL_ROUNDS.has(ri)) return "pistol";
  const value = side === "CT" ? round.equipCt : round.equipT;
  if (!value) return null;
  return value < ECO_MAX ? "eco" : value >= FULL_MIN ? "full" : "force";
}

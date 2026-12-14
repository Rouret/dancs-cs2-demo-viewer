// Lignes du kill feed d'un round, à partir des événements de la démo. Aucun texte ni affichage ici.
import type { Kill, MatchInfo } from "./types.ts";
import { DMG_UTIL } from "./utility.ts";

const MERGE_S = 8; // s : les dégâts d'une même molotov / HE sur une victime forment une seule ligne

/** Ligne du kill feed : un kill, ou en mode détail des dégâts d'utilitaire / un flash. */
export type FeedItem =
  | { type: "kill"; tick: number; k: Kill }
  | { type: "util"; tick: number; attacker: number | null; victim: number; weapon: string; dmg: number; team: boolean }
  | { type: "flash"; tick: number; attacker: number; victim: number; dur: number };

/** Le round a des dégâts d'utilitaire ou des flashs à montrer en mode détail. */
export function hasUtility(info: MatchInfo, round: number): boolean {
  const r = info.rounds[round];
  const inRound = (t: number) => t >= r.startTick && t <= r.officialEndTick;
  if (info.damages.some((d) => DMG_UTIL.has(d.weapon) && d.victim !== null && inRound(d.tick))) return true;
  const b = info.blinds ?? [];
  for (let i = 0; i < b.length; i += 4) if (inRound(b[i]) && b[i + 2] >= 0) return true;
  return false;
}

/** Lignes du round dans l'ordre ; `detail` ajoute les dégâts d'utilitaire et les flashs. */
export function roundFeed(info: MatchInfo, round: number, detail: boolean): FeedItem[] {
  const r = info.rounds[round];
  const out: FeedItem[] = info.kills.filter((k) => k.round === round).map((k) => ({ type: "kill", tick: k.tick, k }));
  if (!detail) return out;
  const inRound = (t: number) => t >= r.startTick && t <= r.officialEndTick;
  const open = new Map<string, Extract<FeedItem, { type: "util" }>>();
  for (const d of info.damages) {
    if (!DMG_UTIL.has(d.weapon) || d.victim === null || !inRound(d.tick)) continue;
    const key = `${d.attacker}:${d.victim}:${d.weapon === "hegrenade" ? "he" : "fire"}`;
    const cur = open.get(key);
    if (cur && d.tick - cur.tick <= MERGE_S * info.tickrate) {
      cur.dmg += d.dmg;
      continue;
    }
    const it = { type: "util" as const, tick: d.tick, attacker: d.attacker, victim: d.victim, weapon: d.weapon, dmg: d.dmg, team: d.team };
    open.set(key, it);
    out.push(it);
  }
  const b = info.blinds ?? [];
  for (let i = 0; i < b.length; i += 4) {
    if (!inRound(b[i]) || b[i + 2] < 0) continue;
    out.push({ type: "flash", tick: b[i], attacker: b[i + 2], victim: b[i + 1], dur: b[i + 3] });
  }
  return out.sort((x, y) => x.tick - y.tick);
}

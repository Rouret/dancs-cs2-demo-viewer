// Highlights du match, calculés à partir des événements de la démo, comme lib/errors.
import type { Damage, Kill, MatchInfo, Nade } from "./types";
import { m } from "../i18n/lib";

/** s : écart max entre deux kills d'une même série « d'un coup ». */
export const BURST_GAP = 6;
/** Kills minimum dans une série. */
export const BURST_MIN = 3;
/** Dégâts minimum d'une seule grenade, sur au moins deux ennemis. */
export const UTIL_DMG_MIN = 60;

export type HighlightKind = "multiKill" | "utilDamage";
export const HIGHLIGHT_KINDS: { key: HighlightKind; label: string; title: string }[] = [
  // Getters : textes lus dans la langue courante.
  { key: "multiKill", get label() { return m("multiKill"); }, get title() { return m("multiKillTitle", { min: BURST_MIN, gap: BURST_GAP }); } },
  { key: "utilDamage", get label() { return m("utilDamage"); }, get title() { return m("utilDamageTitle", { dmg: UTIL_DMG_MIN }); } },
];

export interface Highlight {
  kind: HighlightKind;
  round: number;
  tick: number;
  player: number;
  /** Victimes (tuées ou touchées). */
  victims: number[];
  /** Nombre de kills, ou dégâts totaux de la grenade. */
  value: number;
  /** Durée de la série (s), arme de la grenade. */
  detail: number | string;
}

/** Séries de kills rapides d'un même joueur sur des ennemis, dans un même round. */
export function killBursts(kills: Kill[], tickrate: number, mate: (a: number, b: number) => boolean): Highlight[] {
  const out: Highlight[] = [];
  const by = new Map<string, Kill[]>();
  for (const k of kills) {
    if (k.attacker === null || k.victim === null || k.attacker === k.victim || mate(k.attacker, k.victim)) continue;
    const key = `${k.round}:${k.attacker}`;
    by.set(key, [...(by.get(key) ?? []), k]);
  }
  for (const ks of by.values()) {
    ks.sort((a, b) => a.tick - b.tick);
    let start = 0;
    for (let i = 1; i <= ks.length; i++) {
      if (i < ks.length && ks[i].tick - ks[i - 1].tick <= BURST_GAP * tickrate) continue;
      const run = ks.slice(start, i);
      if (run.length >= BURST_MIN) {
        out.push({
          kind: "multiKill", round: run[0].round, tick: run[0].tick, player: run[0].attacker!,
          victims: run.map((k) => k.victim!), value: run.length, detail: (run[run.length - 1].tick - run[0].tick) / tickrate,
        });
      }
      start = i;
    }
  }
  return out;
}

const NADE_WEAPONS: Record<string, string[]> = { he: ["hegrenade"], molotov: ["inferno", "molotov", "incgrenade"] };

/** HE et molotovs qui ont fait au moins UTIL_DMG_MIN dégâts à au moins deux ennemis. */
export function nadeDamage(nades: Nade[], damages: Damage[], tickrate: number): Highlight[] {
  const out: Highlight[] = [];
  for (const n of nades) {
    const weapons = NADE_WEAPONS[n.kind];
    if (!weapons || n.thrower === null || n.detonateTick === null) continue;
    // Une HE touche tout le monde au même tick ; une molotov brûle jusqu'à son extinction (+ 1 s de marge).
    const from = n.detonateTick - 2;
    const to = n.kind === "he" ? n.detonateTick + 2 : (n.endTick ?? n.detonateTick + 7 * tickrate) + tickrate;
    const hits = damages.filter(
      (d) => d.attacker === n.thrower && !d.team && d.victim !== null && d.victim !== n.thrower &&
        d.tick >= from && d.tick <= to && weapons.includes(d.weapon),
    );
    const total = hits.reduce((s, d) => s + d.dmg, 0);
    const victims = [...new Set(hits.map((d) => d.victim!))];
    if (total >= UTIL_DMG_MIN && victims.length >= 2) {
      out.push({ kind: "utilDamage", round: n.round, tick: n.detonateTick, player: n.thrower, victims, value: total, detail: n.kind });
    }
  }
  return out;
}

/** Tous les highlights du match, triés dans le temps. `teamOf` : équipe (clan) de chaque joueur, "" si inconnue. */
export function matchHighlights(info: MatchInfo, teamOf: string[]): Highlight[] {
  const mate = (a: number, b: number) => teamOf[a] !== "" && teamOf[a] === teamOf[b];
  return [...killBursts(info.kills, info.tickrate, mate), ...nadeDamage(info.nades, info.damages, info.tickrate)].sort(
    (x, y) => x.tick - y.tick,
  );
}

/** Self-check des seuils (lancé en dev). */
export function selfCheck() {
  const no = () => false;
  const k = (tick: number, victim: number, attacker = 0, round = 0) => ({ tick, victim, attacker, round }) as Kill;
  // 64 ticks/s : 3 kills à 2 s d'écart = une série ; un 4e kill 10 s plus tard n'en fait pas partie.
  const b = killBursts([k(0, 1), k(128, 2), k(256, 3), k(256 + 640, 4)], 64, no);
  console.assert(b.length === 1 && b[0].value === 3, "série de 3 kills");
  console.assert(killBursts([k(0, 1), k(128, 2), k(1000, 3)], 64, no).length === 0, "kills trop espacés");
  console.assert(killBursts([k(0, 1), k(1, 2, 0, 1), k(2, 3)], 64, no).length === 0, "rounds différents");
  const he = { kind: "he", thrower: 0, round: 0, detonateTick: 100, endTick: null } as Nade;
  const d = (victim: number, dmg: number, tick = 100) => ({ tick, attacker: 0, victim, dmg, weapon: "hegrenade", team: false }) as Damage;
  console.assert(nadeDamage([he], [d(1, 40), d(2, 30)], 64).length === 1, "HE à 70 sur deux ennemis");
  console.assert(nadeDamage([he], [d(1, 70)], 64).length === 0, "un seul ennemi touché");
  console.assert(nadeDamage([he], [d(1, 40), d(2, 30, 400)], 64).length === 0, "dégâts d'une autre grenade");
}
if (import.meta.env?.DEV) selfCheck();

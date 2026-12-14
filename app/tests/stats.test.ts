// Stats des joueurs, utilitaires et kill feed sur un mini-match écrit à la main.
// Lancer :  node --test app/tests/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchErrors } from "../src/lib/errors.ts";
import { hasUtility, roundFeed } from "../src/lib/feed.ts";
import { blindAt, computeStats, duel, duelEvents, playerRounds, scoreBefore, totals } from "../src/lib/stats.ts";
import type { Kill, MatchInfo, Nade, NadeKind } from "../src/lib/types.ts";
import { incidentTotals, nadeGrid, severity, utilityIncidents } from "../src/lib/utility.ts";

// joueurs 0-1 : A (CT au round 0, T au round 1) ; joueurs 2-3 : B
const teamOf = ["A", "A", "B", "B"];
const round = (i: number, ctTeam: string, tTeam: string, winner: string) => ({
  num: i + 1, startTick: i * 10000, freezeEndTick: i * 10000 + 100, endTick: i * 10000 + 8000, officialEndTick: i * 10000 + 9999,
  winner, reason: "", ctTeam, tTeam, scoreCt: 0, scoreT: 0,
});
const kill = (round: number, tick: number, attacker: number | null, victim: number, more: Partial<Kill> = {}): Kill => ({
  tick, round, attacker, victim, assister: null, weapon: "ak47", headshot: false, wallbang: false, throughSmoke: false,
  noscope: false, attackerBlind: false, flashAssist: false, attackerPos: [0, 0, 0], victimPos: [1, 1, 0], ...more,
});
const nade = (kind: NadeKind, thrower: number | null, round: number, x: number): Nade => ({
  kind, thrower, round, throwTick: 0, detonateTick: 1, endTick: 2, x, y: 1713, z: 0, path: [],
});
const info: MatchInfo = {
  id: "a.dem", fileName: "a.dem", map: "de_mirage", tickrate: 64, frameStep: 2, playerFields: 17, invSlots: 8, server: "", items: [""],
  players: ["p0", "p1", "p2", "p3"].map((name) => ({ steamid: name, name })),
  rounds: [round(0, "A", "B", "CT"), round(1, "B", "A", "CT")],
  kills: [
    kill(0, 1000, 2, 1, { headshot: true, assister: 3 }), // premier duel ; 0 reste seul contre 2
    kill(0, 1100, 0, 2), // dans les 5 s : 1 est vengé
    kill(0, 3000, 0, 3), // clutch 1v2 gagné
    kill(1, 11000, 0, 1, { weapon: "inferno" }), // coéquipier : ni kill ni premier duel
    kill(1, 12000, 2, 0),
  ],
  damages: [
    { tick: 1100, attacker: 0, victim: 2, dmg: 100, weapon: "ak47", team: false },
    { tick: 2000, attacker: 0, victim: 3, dmg: 20, weapon: "inferno", team: false },
    { tick: 2100, attacker: 0, victim: 3, dmg: 10, weapon: "inferno", team: false },
    { tick: 10900, attacker: 0, victim: 1, dmg: 30, weapon: "inferno", team: true },
    { tick: 10950, attacker: 0, victim: 1, dmg: 25, weapon: "inferno", team: true },
  ],
  blinds: [500, 3, 0, 2, 600, 1, 0, 3.5, 700, 2, 0, 0.5],
  nades: [nade("smoke", 0, 0, -3230), nade("smoke", 0, 1, -3230), nade("smoke", 2, 0, -3230 + 5 * 32), nade("decoy", 0, 0, -3230), nade("smoke", null, 0, 99999)],
  bomb: [], sounds: [], smokeShots: [],
};

test("stats par round : trade, clutch, premiers duels, KAST", () => {
  const rs = playerRounds(info, teamOf);
  const p0 = totals(0, rs[0]);
  assert.deepEqual([p0.k, p0.d, p0.adr, p0.kast, p0.trades, p0.multi], [2, 1, 65, 0.5, 1, 1]);
  assert.deepEqual(rs[0][0].clutch, { vs: 2, won: true });
  assert.equal(p0.ef, 1); // la flash de 0,5 s et celle du coéquipier ne comptent pas
  assert.equal(rs[1][0].traded, true);
  assert.deepEqual([rs[2][0].fk, rs[1][0].fd, rs[2][1].fk, rs[0][1].fd], [true, true, true, true]);
  assert.equal(totals(2, rs[2]).hs, 0.5);
  assert.equal(totals(3, rs[3]).a, 1);
  assert.equal(totals(0, []).adr, 0);
  assert.deepEqual(duel(rs[0], 2), [1, 1]);
  assert.deepEqual(duelEvents(rs[0]).map((e) => e.mark), ["trade", "kill", "untraded"]);
});

test("stats jusqu'à l'instant affiché", () => {
  const at = (round: number, tick: number, scope: "round" | "match") => {
    const l = computeStats(info, round, tick, scope)[0];
    return [l.kills, l.deaths, l.dmg, l.utilDmg];
  };
  assert.deepEqual(at(0, 1500, "round"), [1, 0, 100, 0]);
  assert.deepEqual(at(0, 2050, "round"), [1, 0, 120, 20]);
  assert.deepEqual(at(1, 12000, "match"), [3, 1, 130, 30]); // dégâts alliés ignorés
  assert.equal(blindAt(info, 1, 600 + 3.5 * 64), true);
  assert.equal(blindAt(info, 1, 601 + 3.5 * 64), false);
  assert.deepEqual([scoreBefore(info.rounds, 0, "A"), scoreBefore(info.rounds, 1, "A"), scoreBefore(info.rounds, 2, "B")], [0, 1, 1]);
});

test("erreurs d'utilitaires : dégâts regroupés, gravité, totaux", () => {
  const l = utilityIncidents(info, teamOf)[0];
  assert.deepEqual(l.map((i) => [i.kind, i.value, i.round]), [["flash", 3.5, 0], ["dmg", 55, 1], ["kill", 1, 1]]);
  assert.deepEqual(l.map((i) => severity(i, 0)), [3, 3, 3]);
  assert.deepEqual(incidentTotals(l), { flashes: 1, white: 1, flashSec: 3.5, dmg: 55, kills: 1 });
  assert.deepEqual(matchErrors(info, teamOf).map((e) => e.kind), ["longFlash", "teamKill"]);
});

test("grille des grenades : équipe, côté, hors carte", () => {
  const all = nadeGrid(info, teamOf, { kind: "smoke", team: "all", side: "all" });
  assert.deepEqual([all.nades.length, all.rounds, [...all.cells.keys()]], [4, 2, [0, 1]]);
  const ct = nadeGrid(info, teamOf, { kind: "all", team: "A", side: "CT" });
  assert.deepEqual([ct.nades.length, ct.rounds], [1, 1]);
});

test("kill feed : le détail ajoute dégâts regroupés et flashs", () => {
  assert.equal(hasUtility(info, 0), true);
  assert.deepEqual(roundFeed(info, 0, false).map((i) => i.tick), [1000, 1100, 3000]);
  const items = roundFeed(info, 0, true);
  assert.deepEqual(items.map((i) => i.type), ["flash", "flash", "flash", "kill", "kill", "util", "kill"]);
  assert.equal(items.find((i) => i.type === "util")?.dmg, 30);
});

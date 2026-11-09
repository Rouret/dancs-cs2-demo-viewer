// veto et rapport d'un côté sur une mini-démo écrite à la main.
// Lancer :  node --test app/tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { sideReport, veto, type ScoutDemo } from "../src/lib/scouting.ts";

const round = (i: number, ctTeam: string, tTeam: string, winner: string) => ({
  num: i + 1, startTick: i * 1000, freezeEndTick: i * 1000 + 100, endTick: i * 1000 + 900, officialEndTick: i * 1000 + 999,
  winner, reason: "", ctTeam, tTeam, scoreCt: 0, scoreT: 0,
});
const kill = (round: number, tick: number, attacker: number, victim: number) => ({
  tick, round, attacker, victim, assister: null, weapon: "ak47", headshot: false, wallbang: false, throughSmoke: false,
  noscope: false, attackerBlind: false, flashAssist: false, attackerPos: [attacker * 10, 0, 0] as [number, number, number],
  victimPos: [victim * 10, 0, 0] as [number, number, number],
});
// joueurs 0-1 : Vitality (T aux rounds 0-1, CT au round 2) ; joueurs 2-3 : MOUZ
const demo: ScoutDemo = {
  id: "a.dem", map: "de_mirage", tickrate: 64, players: [], clans: ["Vitality", "Vitality", "MOUZ", "MOUZ"],
  rounds: [round(0, "MOUZ", "Vitality", "T"), round(1, "MOUZ", "Vitality", "CT"), { ...round(2, "Vitality", "MOUZ", "CT"), scoreCt: 13, scoreT: 9 }],
  kills: [kill(0, 500, 0, 2), kill(0, 400, 1, 3), kill(1, 300, 2, 0), kill(1, 200, 3, 3) /* suicide ignoré */],
  nades: [
    { throwTick: 300, detonateTick: 740, kind: "smoke", thrower: 0, round: 0, x: 0, y: 0 }, { throwTick: 1300, detonateTick: 1740, kind: "smoke", thrower: 1, round: 1, x: 50, y: 0 },
    { throwTick: 0, detonateTick: null, kind: "flash", thrower: 1, round: 0, x: 9, y: 9 }, { throwTick: 0, detonateTick: null, kind: "decoy", thrower: 1, round: 0, x: 9, y: 9 } /* non suivie */,
    { throwTick: 0, detonateTick: null, kind: "smoke", thrower: 2, round: 0, x: 0, y: 0 } /* MOUZ */, { throwTick: 0, detonateTick: null, kind: "smoke", thrower: 0, round: 2, x: 0, y: 0 } /* côté CT */,
  ],
  bomb: [
    { kind: "plant", tick: 600, player: 0, x: 5, y: 5, z: 0, site: "B" },
    { kind: "plant", tick: 1600, player: 1, x: 500, y: 500, z: 0, site: "" } /* ancien cache : site inconnu */,
  ],
};

test("rapport côté T : sites, premiers duels, spots", () => {
  const r = sideReport([demo], "Vitality", "T");
  assert.equal(r.rounds, 2);
  assert.equal(r.won, 1);
  assert.deepEqual(r.sites, [{ site: "B", n: 1 }]); // le plant sans site compte dans plants, pas dans sites
  assert.equal(r.plants.length, 2);
  assert.equal(r.openingKillRounds, 1); // round 0 : premier kill au tick 400, par le joueur 1
  assert.deepEqual(r.openingKills.map(({ x, y, ev }) => [x, y, ev]), [[10, 0, { demo: "a.dem", round: 0, tick: 400, player: 1 }]]);
  assert.equal(r.openingDeathRounds, 1); // round 1 : le suicide du tick 200 ne compte pas
  assert.equal(r.wonAfterOpening, 1);
  assert.equal(r.utility.smoke.points.length, 2);
  assert.deepEqual(r.utility.flash.points.map((p) => p.ev), [{ demo: "a.dem", round: 0, tick: 0, start: 0, player: 1 }]);
  assert.equal(r.utility.he.points.length, 0);
  assert.equal(r.utility.smoke.spots.length, 1);
  assert.equal(r.utility.smoke.spots[0].pct, 1);
  // le spot liste un événement par round compté dans son %
  assert.deepEqual(r.utility.smoke.spots[0].events.map((e) => e.round), [0, 1]);
});

test("veto : match gagné, rounds par côté", () => {
  assert.deepEqual(veto([demo], "Vitality"), [{ map: "de_mirage", matches: 1, wins: 1, ctWon: 1, ctPlayed: 1, tWon: 1, tPlayed: 2 }]);
});

test("plage de temps : ne garde que les actions dedans, spots recalculés", () => {
  // freeze end à 100 et 1100 ; 64 ticks par seconde : kill à 4,7 s, plants à 7,8 s, smokes éclatées à 10 s
  const late = sideReport([demo], "Vitality", "T", [5, 10]);
  assert.equal(late.rounds, 2); // les compteurs restent sur tout le round
  assert.equal(late.openingKills.length, 0);
  assert.equal(late.plants.length, 2);
  assert.equal(late.utility.smoke.spots[0].pct, 1);
  assert.equal(late.utility.smoke.points[0].t, 10);
  const early = sideReport([demo], "Vitality", "T", [0, 5]);
  assert.equal(early.openingKills.length, 1);
  assert.equal(early.plants.length, 0);
  assert.deepEqual(early.utility.smoke.spots, []);
});

test("type d'achat : ne garde que les rounds de ce type, compteurs compris", () => {
  // round 0 : pistol ; round 1 : Vitality côté T avec 20 000 $ d'équipement, donc full
  const d = { ...demo, rounds: demo.rounds.map((r, i) => (i === 1 ? { ...r, equipT: 20000 } : r)) };
  const full = sideReport([d], "Vitality", "T", undefined, "full");
  assert.equal(full.rounds, 1);
  assert.equal(full.utility.smoke.points.length, 1);
  assert.deepEqual(full.plants.map((p) => p.ev.round), [1]);
  assert.equal(sideReport([d], "Vitality", "T", undefined, "pistol").rounds, 1);
  assert.equal(sideReport([d], "Vitality", "T", undefined, "eco").rounds, 0);
});

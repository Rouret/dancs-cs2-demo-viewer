// le regroupement des smokes porté en TS donne les mêmes spots que scripts/smokes.py (sklearn).
// Lancer :  node --test app/tests/cluster.test.ts
// Référence : smokes d'une vraie démo (NRG vs FlyQuest, Mirage), étiquetées par sklearn 1.9 (DBSCAN eps 150).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dbscan } from "../src/lib/cluster.ts";

const ref = JSON.parse(readFileSync(new URL("./smokes-reference.json", import.meta.url), "utf8"));

test("dbscan = sklearn sur une démo de référence", () => {
  assert.deepEqual(dbscan(ref.points, ref.eps, ref.minSamples), ref.labels);
});

test("dbscan : bruit, point de bord, deux groupes", () => {
  const pts: [number, number][] = [[0, 0], [10, 0], [20, 0], [500, 0], [1000, 0], [1005, 0]];
  assert.deepEqual(dbscan(pts, 12, 3), [0, 0, 0, -1, -1, -1]);
  assert.deepEqual(dbscan(pts, 12, 2), [0, 0, 0, -1, 1, 1]);
});

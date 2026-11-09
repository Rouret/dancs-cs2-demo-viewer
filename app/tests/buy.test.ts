// type d'achat, mêmes seuils que scripts/patterns.py.
// Valeurs réelles : aurora-vs-vitality-m3-mirage, identiques au calcul Python sur la même démo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buyType } from "../src/lib/buy.ts";
import type { Round } from "../src/lib/types.ts";

const r = (equipCt: number, equipT: number) => ({ equipCt, equipT }) as Round;

test("rounds 1, 2, 3 et 13 de aurora-vs-vitality-m3-mirage", () => {
  assert.equal(buyType(r(4250, 4850), 0, "CT"), "pistol");
  assert.equal(buyType(r(13100, 19950), 1, "CT"), "force");
  assert.equal(buyType(r(13100, 19950), 1, "T"), "full");
  assert.equal(buyType(r(2850, 21550), 2, "CT"), "eco");
  assert.equal(buyType(r(4200, 4250), 12, "T"), "pistol");
});

test("seuils et ancien cache", () => {
  assert.equal(buyType(r(5999, 0), 3, "CT"), "eco");
  assert.equal(buyType(r(6000, 0), 3, "CT"), "force");
  assert.equal(buyType(r(18000, 0), 3, "CT"), "full");
  assert.equal(buyType({} as Round, 3, "T"), null);
});

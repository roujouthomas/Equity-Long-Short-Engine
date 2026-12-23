// Tests du profil de risque, de la recommandation et des chiffres du rapport client (issue #11).
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { parseReturnsCsv } from "../strategies/demo/csv.ts"
import { lossExceeded, recommend, riskProfile, type ClientAnswers } from "./profile.ts"
import { annualisedVolatility, eurPerYear, positiveShare, reportStats, worstMonth } from "./stats.ts"

const close = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected} ± ${tolerance}`)

const answers = (horizonYears: number, maxLossPct: number, objective: ClientAnswers["objective"] = "balanced"): ClientAnswers =>
  ({ horizonYears, maxLossPct, objective })
// Max drawdowns de rets_v3.csv (A −10,5 %, B −6,9 %).
const dd = { A: -0.105, B: -0.069 }

test("profil prudent : horizon court ou perte acceptable faible, même avec un objectif de performance", () => {
  assert.equal(riskProfile(answers(2, 30, "performance")), "prudent")
  assert.equal(riskProfile(answers(10, 8, "performance")), "prudent")
  assert.equal(riskProfile(answers(2.9, 10)), "prudent")
})

test("profil dynamique : les trois critères sont nécessaires", () => {
  assert.equal(riskProfile(answers(5, 20, "performance")), "dynamique")
  assert.equal(riskProfile(answers(4, 20, "performance")), "equilibre")
  assert.equal(riskProfile(answers(5, 19, "performance")), "equilibre")
  assert.equal(riskProfile(answers(5, 20, "balanced")), "equilibre")
})

test("profil équilibré : bornes du prudent exclues", () => {
  assert.equal(riskProfile(answers(3, 10)), "equilibre")
  assert.equal(riskProfile(answers(7, 15, "preservation")), "equilibre")
})

test("recommandation : prudent et équilibré → B, dynamique → A", () => {
  assert.equal(recommend(answers(1, 5), dd).strategy, "B")
  assert.equal(recommend(answers(4, 15), dd).strategy, "B")
  assert.equal(recommend(answers(8, 30, "performance"), dd).strategy, "A")
  assert.ok(recommend(answers(1, 5), dd).reasons.length >= 2)
})

test("raisons : chiffres tirés des données, pas écrits en dur", () => {
  assert.match(recommend(answers(4, 15), dd).reasons.at(-1)!, /−10,5 % pour A, −6,9 % pour B/)
  assert.match(recommend(answers(1, 5), dd, 10).reasons.at(-1)!, /cible de 10 %/)
  assert.doesNotMatch(recommend(answers(1, 5), dd).reasons.join(" "), /cible/)
})

test("avertissement quand la perte acceptable est plus faible que le max drawdown historique", () => {
  assert.equal(lossExceeded(10, -0.135), true)
  assert.equal(lossExceeded(13.5, -0.135), false)
  assert.equal(lossExceeded(14, -0.135), false)
  assert.equal(lossExceeded(10, Number.NaN), false)
  assert.equal(recommend(answers(8, 20, "performance"), dd).lossExceeded, false) // A : −10,5 %
  assert.equal(recommend(answers(1, 6), dd).lossExceeded, true) // B : −6,9 % dépasse 6 %
  assert.equal(recommend(answers(1, 7), dd).lossExceeded, false)
})

test("volatilité annualisée, pire mois et part de mois positifs", () => {
  // Écart-type (n − 1) de [0,01 ; −0,01] = 0,01414… ; × √12.
  close(annualisedVolatility([0.01, -0.01]), Math.SQRT2 * 0.01 * Math.sqrt(12), 1e-12)
  assert.equal(worstMonth([0.02, -0.03, 0.01]), -0.03)
  assert.equal(positiveShare([0.02, -0.03, 0.01, 0]), 0.5)
})

test("chiffres du rapport sur rets_v3.csv : max drawdown de A et B", () => {
  const table = parseReturnsCsv(readFileSync(new URL("../../long_short_stoxx600/resultats/rets_v3.csv", import.meta.url), "utf8"))
  const a = reportStats(table.A, table.RF)
  const b = reportStats(table.B, table.RF)
  close(a.maxDrawdown, -0.105, 0.001)
  close(b.maxDrawdown, -0.0686, 0.001)
  assert.ok(b.volatility < a.volatility)
  close(a.cumulative, (1 + a.annualReturn) ** (table.A.length / 12) - 1, 1e-9)
})

test("frais en EUR par an recalculés pour le montant du client", () => {
  // Total de B : 0,976 % du capital par an (API, scénario par défaut).
  close(eurPerYear(0.9764094305759161, 1_000_000), 9764.094305759161, 1e-6)
  close(eurPerYear(0.9764094305759161, 100e6), 976409.4305759162, 1e-6)
})

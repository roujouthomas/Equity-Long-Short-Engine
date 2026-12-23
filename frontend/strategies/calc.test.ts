// Tests des calculs côté client. Lancés par `npm test` (node --test, types retirés nativement par Node 24).
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import {
  annualisedReturn, baseValue, calendarYearReturns, drawdown, linearTicks, logTicks, maxDrawdown,
  percentToMillions, previousMonth, rollingBeta, sortino, sharpe,
} from "./calc.ts"
import { parseReturnsCsv } from "./demo/csv.ts"

const close = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected} ± ${tolerance}`)

test("mois précédent", () => {
  assert.equal(previousMonth("2011-01"), "2010-12")
  assert.equal(previousMonth("2026-11"), "2026-10")
})

test("valeur base 100 : point de départ puis capitalisation", () => {
  const values = baseValue([0.1, -0.5, 1])
  assert.equal(values.length, 4)
  assert.deepEqual(values.map((v) => Number(v.toFixed(10))), [100, 110, 55, 110])
})

test("drawdown depuis le plus haut, en décimal", () => {
  assert.deepEqual(drawdown([100, 120, 90, 130, 65]), [0, 0, -0.25, 0, -0.5])
  assert.equal(maxDrawdown([100, 120, 90]), -0.25)
  assert.equal(maxDrawdown([100, 101]), 0)
})

test("rendements par année civile composés, année partielle gardée", () => {
  const rows = calendarYearReturns(["2025-11", "2025-12", "2026-01"], [0.1, 0.1, -0.2])
  assert.equal(rows.length, 2)
  close(rows[0]!.value, 0.21, 1e-12)
  assert.equal(rows[0]!.months, 2)
  close(rows[1]!.value, -0.2, 1e-12)
  assert.equal(rows[1]!.months, 1)
})

test("bêta glissant : exact sur une relation linéaire, null avant la fenêtre", () => {
  const market = Array.from({ length: 40 }, (_, i) => Math.sin(i) / 20)
  const rf = market.map(() => 0.001)
  const strategy = market.map((r, i) => rf[i]! + 0.003 - 0.4 * (r - rf[i]!))
  const beta = rollingBeta(strategy, market, rf, 36)
  assert.equal(beta[34], null)
  close(beta[35]!, -0.4, 1e-9)
  close(beta[39]!, -0.4, 1e-9)
})

test("conversion % du capital par an → M€", () => {
  assert.equal(percentToMillions(2.23, 100), 2.23)
  close(percentToMillions(0.98, 250), 2.45, 1e-12)
})

test("Sortino : seuls les mois sous le taux sans risque comptent dans le risque", () => {
  // Excès 2 %, −1 %, 2 %, −1 % : moyenne 0,5 %, volatilité baissière √(0,0002 ÷ 4).
  const returns = [0.021, -0.009, 0.021, -0.009], rf = [0.001, 0.001, 0.001, 0.001]
  close(sortino(returns, rf), 0.005 * 12 / (Math.sqrt(0.0002 / 4) * Math.sqrt(12)), 1e-9)
  assert.ok(Number.isNaN(sortino([0.02, 0.03], [0, 0])))
})

test("graduations des axes", () => {
  assert.deepEqual(logTicks(70, 2400), [100, 200, 400, 800, 1600])
  assert.deepEqual(logTicks(40, 120), [50, 100])
  assert.deepEqual(linearTicks(-0.3, 0), [-0.3, -0.2, -0.1, 0])
  assert.deepEqual(linearTicks(-0.283, 0), [-0.3, -0.2, -0.1, 0])
  assert.deepEqual(linearTicks(-0.12, 0.55), [-0.2, 0, 0.2, 0.4, 0.6])
})

test("sur rets_v3.csv, les calculs retrouvent les chiffres du moteur", () => {
  const csv = readFileSync(new URL("../../long_short_stoxx600/resultats/rets_v3.csv", import.meta.url), "utf8")
  const data = parseReturnsCsv(csv)
  assert.equal(data.months.length, 191)
  assert.equal(data.months[0], "2011-01")
  assert.equal(data.months.at(-1), "2026-11")
  // Valeurs finales (A et B du 23 décembre 2026) : 604, 528, indice maison 330, ETF 345 (dividendes réinvestis) ; indice de prix : 232.
  close(baseValue(data.A).at(-1)!, 603.6, 0.5)
  close(baseValue(data.B).at(-1)!, 528.4, 0.5)
  close(baseValue(data.BENCH!).at(-1)!, 330.2, 0.5)
  close(baseValue(data.STOXX600).at(-1)!, 345, 1)
  close(baseValue(data.STOXX600_PRIX).at(-1)!, 232, 1)
  // Résumé : drawdown −10,5 % (A) et −6,9 % (B), rendement 12,0 % et 11,0 %/an, Sharpe 1,65 et 1,77.
  close(maxDrawdown(baseValue(data.A)), -0.105, 0.001)
  close(maxDrawdown(baseValue(data.B)), -0.069, 0.001)
  close(annualisedReturn(data.A), 0.12, 0.001)
  close(annualisedReturn(data.B), 0.11, 0.001)
  close(sharpe(data.A, data.RF), 1.647, 0.005)
  close(sharpe(data.B, data.RF), 1.768, 0.005)
  // A : 2020 −1,3 %, 2022 +1,0 % ; B : 2023 +4,4 %.
  const yearsA = calendarYearReturns(data.months, data.A)
  close(yearsA.find((y) => y.year === 2020)!.value, -0.013, 0.0006)
  close(yearsA.find((y) => y.year === 2022)!.value, 0.01, 0.0006)
  assert.equal(yearsA.find((y) => y.year === 2026)!.months, 11)
  close(calendarYearReturns(data.months, data.B).find((y) => y.year === 2023)!.value, 0.044, 0.0006)
  // Pire mois de A : novembre 2020, −7,9 %.
  close(data.A[data.months.indexOf("2020-11")]!, -0.0791, 0.0005)
  // Bêta 36 mois contre l'indice maison : premier point en décembre 2013, dans [−0,6 ; 0,6] comme le graphique (minimum −0,52 en 2014).
  const beta = rollingBeta(data.A, data.BENCH!, data.RF)
  assert.equal(data.months[beta.findIndex((b) => b !== null)], "2013-12")
  assert.ok(beta.every((b) => b === null || Math.abs(b) < 0.6))
})

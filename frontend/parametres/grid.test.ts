// Tests des calculs de la grille des candidats. Lancés par `npm test` (node --test).
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { GridResponse } from "../types.ts"
import {
  availableAtCap, betaOk, capOptions, choiceOf, exactStats, criteriaOf, findWeights, heatmap, indexGrid, inService, neighbours, options, previousOf, previousRows, pillarsOf, pickA, pickB, rank, returnAtSpread, rowOf, scoresOf, sharpeAtSpread,
  strategyOf, structureIndex, weightBounds, weightsIndex,
} from "./grid.ts"

const close = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected} ± ${tolerance}`)

// Grille minuscule : 2 structures × 3 jeux de poids × 2 règles = 12 candidats.
function tiny(): GridResponse {
  const weights = [
    { lowRisk: 10, dividendYield: 40, momentum: 50 },
    { lowRisk: 15, dividendYield: 40, momentum: 45 },
    { lowRisk: 50, dividendYield: 40, momentum: 10 },
  ]
  const structures = [
    { volDefinition: "bêta", momentumDefinition: "12-1", weighting: "invvol", minHoldMonths: 0 },
    { volDefinition: "1y", momentumDefinition: "3m", weighting: "equal", minHoldMonths: 3 },
  ]
  const c = { key: [] as string[], structure: [] as number[], weights: [] as number[], riskReduction: [] as number[], sharpe: [] as number[], annualReturn: [] as number[],
    volatility: [] as number[], maxDrawdown: [] as number[], beta: [] as number[], turnover: [] as number[], sharpeFirstHalf: [] as number[], sharpeSecondHalf: [] as number[] }
  for (let rr = 0; rr < 2; rr++) for (let s = 0; s < 2; s++) for (let w = 0; w < 3; w++) {
    c.key.push(`s${s}.w${w}.${rr ? "vt6" : "none"}`); c.structure.push(s); c.weights.push(w); c.riskReduction.push(rr)
    c.sharpe.push(1 + 0.1 * w - 0.5 * s + 0.05 * rr)
    c.annualReturn.push(0.1); c.volatility.push(rr ? 0.08 : 0.16); c.maxDrawdown.push(rr ? -0.12 : -0.3)
    c.beta.push(s === 0 && w === 2 && rr === 0 ? 0.3 : 0.02); c.turnover.push(20); c.sharpeFirstHalf.push(1); c.sharpeSecondHalf.push(0.5)
  }
  return {
    engine: "monthly-approx", count: 12,
    source: { provider: "test", extractedOn: "2026-12-09", engine: "test" }, units: {}, limits: [],
    period: { start: "2011-01", end: "2026-11", months: 191, halfSplit: "2019-01" },
    rules: { spreadBps: 4, hedgeSpreadBps: 1, repoBps: 40, repoAddsEster: true, indexDividendPct: 3.5, betaTolerance: 0.1, drawdownTarget: -0.2,
      maxWeightPct: 10, longCount: 20, shortCount: 20, convertToEur: false, hedgeHorizonDays: 5, hedgeShrink: 0 },
    dimensions: { structures, weights, riskReductions: ["aucune", "vol cible 6%"], riskRules: ["none", "vt6"] },
    candidates: c,
    selected: { A: 1, B: 7 },
    walkForward: {
      A: { sharpe: 0.42, annualReturn: 0.079, maxDrawdown: -0.49, months: 131, start: "2016-01", end: "2026-11", inSampleSharpeSameMonths: 0.88 },
      B: { sharpe: 0.5, annualReturn: 0.074, maxDrawdown: -0.23, months: 131, start: "2016-01", end: "2026-11", inSampleSharpeSameMonths: 0.81 },
    },
  }
}

test("index des candidats : aller-retour ligne → choix → ligne", () => {
  const g = tiny()
  const index = indexGrid(g)
  for (let row = 0; row < g.candidates.sharpe.length; row++) assert.equal(rowOf(index, choiceOf(g, row)), row)
  assert.equal(rowOf(index, { structure: 9, weights: 0, riskReduction: 0 }), undefined)
})

test("structure et jeu de poids retrouvés par leurs valeurs", () => {
  const g = tiny()
  assert.equal(structureIndex(g, { volDefinition: "1y", momentumDefinition: "3m", weighting: "equal", minHoldMonths: 3 }), 1)
  assert.equal(structureIndex(g, { volDefinition: "1y", momentumDefinition: "3m", weighting: "equal", minHoldMonths: 0 }), -1)
  assert.equal(weightsIndex(g, 15, 40), 1)
  assert.equal(weightsIndex(g, 20, 40), -1)
  assert.deepEqual(options(g, "minHoldMonths"), [0, 3])
  assert.deepEqual(weightBounds(g), { min: 10, max: 50, step: 5 })
})

test("critère et pilier ajoutés par le moteur : pris en compte sans changer le front", () => {
  const g = tiny()
  g.dimensions.structures = g.dimensions.structures.flatMap((s) => [{ ...s, sectorCapPct: 20 }, { ...s, sectorCapPct: 30 }])
  assert.ok(criteriaOf(g).includes("sectorCapPct"))
  assert.equal(structureIndex(g, { ...g.dimensions.structures[3]! }), 3)
  // Quatre piliers : qualité au milieu, momentum reste le dernier.
  const w = (lowRisk: number, dividendYield: number, quality: number) => {
    const { momentum, ...first } = { lowRisk, dividendYield, quality, momentum: 100 - lowRisk - dividendYield - quality }
    return { ...first, momentum }
  }
  g.dimensions.weights = [w(20, 30, 10), w(20, 30, 20), w(25, 30, 20)]
  assert.deepEqual(pillarsOf(g), ["lowRisk", "dividendYield", "quality", "momentum"])
  assert.equal(findWeights(g, w(20, 30, 20)), 1)
  assert.equal(findWeights(g, w(20, 35, 20)), -1)
  const rows = (current: Record<string, number>) => heatmap(g, 0, 0, current).cells.flat().filter((c) => c.row !== null).map((c) => c.row)
  assert.deepEqual(rows(w(20, 30, 10)), [0])
  assert.deepEqual(rows(w(20, 30, 20)), [1, 2])
  assert.equal(neighbours(g, 1).count, 1)
})

test("matrice élargie : classement sur le Sharpe corrigé, anciennes A et B distinctes de celles en service", () => {
  const g = tiny()
  assert.equal(inService(g), false)
  assert.equal(previousOf(g, 1), "A") // la grille du notebook ne connaît que les anciennes
  g.previous = { A: 0, B: 3 }
  g.candidates.sharpeCorrected = g.candidates.sharpe.map((s, i) => i === 2 ? 0.1 : s)
  assert.equal(inService(g), true)
  assert.deepEqual(previousRows(g), { A: 0, B: 3 })
  assert.equal(strategyOf(g, 1), "A")
  assert.equal(previousOf(g, 1), null)
  assert.equal(previousOf(g, 3), "B")
  assert.equal(strategyOf(g, 3), null)
  assert.equal(scoresOf(g)[2], 0.1)
  assert.deepEqual(rank(g, 2), { rank: 6, total: 6 }) // premier avec le Sharpe brut
  close(heatmap(g, 0, 0).min, 0.1, 1e-12)
})

test("matrice élargie réelle : A et B sont les stratégies en service", () => {
  const g = JSON.parse(readFileSync(new URL("../../long_short_stoxx600/resultats/grille_v4.json", import.meta.url), "utf8")) as GridResponse
  assert.equal(inService(g), true)
  assert.equal(g.candidates.sharpeCorrected!.length, g.count)
  const api = readFileSync(new URL("../../backend/strategies.py", import.meta.url), "utf8")
  for (const id of ["A", "B"] as const) assert.ok(api.includes(`"${id}": "${g.candidates.key[g.selected[id]]}"`), id)
})

test("Sharpe et rendement recalculés pour un autre spread", () => {
  // Sharpe 1,2 et vol 10 % : rendement moyen en excès 12 %. Turnover 30 × capital : 2 bps de plus coûtent 0,6 point.
  close(sharpeAtSpread(1.2, 0.1, 30, 4, 6), (0.12 - 0.006) / 0.1, 1e-12)
  close(sharpeAtSpread(1.2, 0.1, 30, 4, 4), 1.2, 1e-12)
  close(sharpeAtSpread(1.2, 0.1, 30, 4, 0), (0.12 + 0.012) / 0.1, 1e-12)
  assert.ok(Number.isNaN(sharpeAtSpread(1, 0, 30, 4, 6)))
  close(returnAtSpread(0.1, 30, 4, 10), 0.1 - 0.018, 1e-12)
})

test("tolérance de bêta, bornes incluses", () => {
  assert.equal(betaOk(0.1, 0.1), true)
  assert.equal(betaOk(-0.1, 0.1), true)
  assert.equal(betaOk(0.11, 0.1), false)
})

test("voisins : même structure et même règle, poids à un pas au plus", () => {
  const g = tiny()
  // Ligne 1 (10/40/50 → 15/40/45) : seul voisin à ±5 points = ligne 0 ; 50/40/10 est trop loin.
  const n = neighbours(g, 1)
  assert.equal(n.count, 1)
  close(n.mean, g.candidates.sharpe[0]!, 1e-12)
  close(n.worst, g.candidates.sharpe[0]!, 1e-12)
})

test("rang du Sharpe dans le groupe de la même règle", () => {
  const g = tiny()
  // Règle 0 : Sharpe 1,0 1,1 1,2 (structure 0) et 0,5 0,6 0,7 (structure 1). La ligne 2 (1,2) est première.
  assert.deepEqual(rank(g, 2), { rank: 1, total: 6 })
  assert.deepEqual(rank(g, 3), { rank: 6, total: 6 })
})

test("carte de chaleur : momentum = le reste, cases hors grille vides", () => {
  const g = tiny()
  const h = heatmap(g, 0, 0)
  assert.deepEqual(h.axis, [10, 15, 20, 25, 30, 35, 40, 45, 50])
  const cell = h.cells[0]![6]! // faible risque 10, dividende 40
  assert.equal(cell.momentum, 50)
  assert.equal(cell.row, 0)
  close(cell.sharpe!, 1, 1e-12)
  assert.equal(h.cells[1]![1]!.row, null) // 15/15/70 : pas dans la grille
  close(h.min, 1, 1e-12)
  close(h.max, 1.2, 1e-12)
})

test("règles de choix de A et de B", () => {
  const g = tiny()
  // A : la ligne 2 a le meilleur Sharpe mais un bêta de 0,3, hors tolérance → ligne 1.
  assert.equal(pickA(g), 1)
  // B : drawdown ≥ −20 % seulement avec la règle 1 ; meilleur Sharpe = ligne 8 (structure 0, poids 2).
  assert.equal(pickB(g), 8)
  assert.equal(strategyOf(g, 1), "A")
  assert.equal(strategyOf(g, 7), "B")
  assert.equal(strategyOf(g, 0), null)
})

// Grille réelle exportée du notebook v3 : les règles du front doivent retrouver A et B du notebook.
test("grille réelle : A et B du notebook retrouvés, paramètres de la fiche", () => {
  const g = JSON.parse(readFileSync(new URL("../../long_short_stoxx600/resultats/grille_v3.json", import.meta.url), "utf8")) as GridResponse
  const n = g.candidates.sharpe.length
  for (const field of Object.keys(g.candidates) as (keyof GridResponse["candidates"])[]) assert.equal(g.candidates[field]!.length, n, field)
  assert.equal(g.count, n)
  assert.equal(g.candidates.key.length, n)
  assert.equal(new Set(g.candidates.key).size, n)
  // Clés de backend/API.md (issue #16).
  assert.equal(g.candidates.key[g.selected.A], "beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.cb4")
  assert.equal(g.candidates.key[g.selected.B], "beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.vt10_cb4")
  assert.equal(n, g.dimensions.structures.length * g.dimensions.weights.length * g.dimensions.riskReductions.length)
  assert.equal(pickA(g), g.selected.A)
  assert.equal(pickB(g), g.selected.B)
  const a = choiceOf(g, g.selected.A), b = choiceOf(g, g.selected.B)
  assert.deepEqual(g.dimensions.weights[a.weights], { lowRisk: 25, dividendYield: 30, momentum: 45 })
  assert.equal(g.dimensions.structures[a.structure]!.volDefinition, "bêta")
  assert.equal(g.dimensions.structures[a.structure]!.shortCapPct, 10)
  assert.equal(g.dimensions.riskReductions[a.riskReduction], "coupe-circuit 4%")
  assert.equal(b.structure, a.structure)
  assert.equal(b.weights, a.weights)
  assert.match(g.dimensions.riskReductions[b.riskReduction]!, /vol cible 10% \+ coupe-circuit 4%/)
  // Approximation mensuelle du notebook (section 24) ; moteur exact : 1,11 et 1,15.
  close(g.candidates.sharpe[g.selected.A]!, 1.11, 0.0005)
  close(g.candidates.sharpe[g.selected.B]!, 1.154, 0.0005)
  close(g.walkForward.A.sharpe, 0.376, 0.005)
  close(g.walkForward.B.sharpe, 0.42, 0.005)
})

test("plafond par titre : chiffres exacts pour A et B seulement", () => {
  const g = tiny()
  assert.deepEqual(capOptions(g), [10])
  assert.equal(exactStats(g, g.selected.A, 10), null)
  assert.ok(availableAtCap(g, 0, 10))
  const one = { sharpe: 1.2, annualReturn: 0.22, volatility: 0.17, maxDrawdown: -0.28, beta: 0, turnover: 29, totalCostPct: 2.2 }
  g.dailyExact = { engine: "daily-exact", source: "test", capsPct: [5, 10], referenceCapPct: 10,
    stats: { A: [{ ...one, sharpe: 1.3 }, one], B: [{ ...one, sharpe: 1.1 }, { ...one, sharpe: 1.23 }] } }
  assert.deepEqual(capOptions(g), [5, 10])
  assert.equal(exactStats(g, g.selected.A, 5)?.sharpe, 1.3)
  assert.equal(exactStats(g, g.selected.B, 10)?.sharpe, 1.23)
  assert.equal(exactStats(g, g.selected.A, 15), null)
  assert.equal(exactStats(g, 0, 5), null)
  assert.ok(availableAtCap(g, g.selected.A, 5))
  assert.ok(!availableAtCap(g, 0, 5))
  assert.ok(availableAtCap(g, 0, 10))
})

test("grille réelle : moteur quotidien exact au plafond de 10 % (1,11 / 1,15)", (t) => {
  let g: GridResponse
  try {
    g = JSON.parse(readFileSync(new URL("../../long_short_stoxx600/resultats/grille_v3.json", import.meta.url), "utf8")) as GridResponse
  } catch {
    t.skip("grille_v3.json absent")
    return
  }
  assert.ok(g.dailyExact, "bloc dailyExact absent : lancer export_plafonds_v3.py")
  assert.equal(g.dailyExact.referenceCapPct, g.rules.maxWeightPct)
  for (const id of ["A", "B"] as const) assert.equal(g.dailyExact.stats[id].length, g.dailyExact.capsPct.length)
  close(exactStats(g, g.selected.A, 10)!.sharpe, 1.111, 0.005)
  close(exactStats(g, g.selected.B, 10)!.sharpe, 1.147, 0.005)
  // Turnover des jambes (notebook §26) : 27,8 et 19,9 × capital par an.
  close(exactStats(g, g.selected.A, 10)!.turnover, 27.78, 0.05)
  close(exactStats(g, g.selected.B, 10)!.turnover, 19.86, 0.05)
})


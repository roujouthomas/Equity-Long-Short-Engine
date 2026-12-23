// Tests des calculs de l’onglet Portefeuille. Lancés par `npm test`.
// Les valeurs de novembre 2020 sont celles de l’API (test/test_strategies_api.py, PositionsTests).
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { Holding } from "../types.ts"
import { attributionOf, compound, expandMonth, relative, shortRisk, trimmedIntraMonth, compositionToken, type CompactPositions } from "./calc.ts"

const close = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected} ± ${tolerance}`)

const data = JSON.parse(readFileSync(new URL("../../long_short_stoxx600/resultats/positions_v3.json", import.meta.url), "utf8")) as CompactPositions

test("démo : novembre 2020 de A reproduit l’API (Vallourec, plus grosse perte)", () => {
  const p = expandMonth(data, "A", "2020-11")
  assert.equal(p.rebalanceDate, "2020-10-31")
  assert.equal(p.summary.count, 120)
  // Short réduit au bêta de la jambe longue : rien à couvrir par le future.
  close(p.summary.longPct, 100, 0.01)
  close(p.summary.shortPct, 42.719, 0.01)
  close(p.hedge.notionalPct, 0, 1e-3)
  const vk = p.holdings.find((h) => h.ticker === "VK.PA")!
  assert.equal(vk.side, "short")
  assert.equal(vk.monthsHeld, 9)
  close(vk.weightPct, 0.5556, 1e-4)
  close(vk.returnEur, 1.3524, 1e-4)
  close(vk.contribution, -0.007511, 1e-6)
  assert.equal(p.entered.length, p.exited.length)
})

test("démo : premier mois, tout est entré, rien n’est sorti", () => {
  const p = expandMonth(data, "B", "2011-01")
  assert.equal(p.entered.length, 120)
  assert.equal(p.exited.length, 0)
  assert.ok(p.holdings.every((h) => h.monthsHeld === 1))
  assert.throws(() => expandMonth(data, "A", "2030-01"))
})

test("attribution : les postes et le total se bouclent sur les 191 mois", () => {
  for (const id of ["A", "B"] as const) {
    const a = data.strategies[id].attribution
    a.returns.forEach((ret, k) => {
      const { lines, total, gap } = attributionOf(a, ret, k)
      assert.equal(lines.length, 6)
      assert.equal(total, ret)
      close(gap, 0, 1e-5)
    })
  }
  const a = data.strategies.A.attribution
  const k = data.strategies.A.months.indexOf("2025-07")
  const { lines } = attributionOf(a, a.returns[k]!, k)
  close(lines.find((l) => l.key === "short")!.value, -0.016095, 1e-6)
  close(lines.find((l) => l.key === "long")!.value, 0.007703, 1e-6)
  assert.ok(lines.find((l) => l.key === "repo")!.value <= 0, "le repo coûte")
  assert.ok(lines.find((l) => l.key === "costs")!.value <= 0, "les frais coûtent")
})

const holding = (ticker: string, side: "long" | "short", weightPct: number, contribution: number): Holding => ({
  ticker, name: ticker, sector: "", country: "", currency: "EUR", side, weightPct, score: 0,
  pillarScores: { lowRisk: 0, dividendYield: 0, momentum: 0 }, returnEur: 0, contribution, monthsHeld: 1,
})

test("alerte shorts : seuil de 2 points, plus gros short, perte s’il double", () => {
  const r = shortRisk([
    holding("L", "long", 9, -0.05), // un long qui perd ne déclenche pas l’alerte shorts
    holding("S1", "short", 4, -0.019),
    holding("S2", "short", 3, -0.021),
    holding("S3", "short", 2, -0.3),
    holding("S4", "short", 1, 0.01), holding("S5", "short", 1, 0), holding("S6", "short", 0.5, 0),
  ])
  assert.deepEqual(r.losers.map((h) => h.ticker), ["S3", "S2"])
  assert.equal(r.largest?.ticker, "S1")
  close(r.lossIfLargestDoubles, -0.04, 1e-12)
  close(r.top5Pct, 11, 1e-12)
  assert.deepEqual(shortRisk([]), { losers: [], largest: null, lossIfLargestDoubles: 0, top5Pct: 0 })

  // 60 titres par jambe : même en novembre 2020, aucun short ne coûte 2 points de capital.
  const november = shortRisk(expandMonth(data, "A", "2020-11").holdings)
  assert.deepEqual(november.losers, [])
})

test("performance relative et rendement composé", () => {
  const rel = relative([100, 120, 90], [100, 100, 100])
  close(rel[1]!, 0.2, 1e-12)
  close(rel[2]!, -0.1, 1e-12)
  close(compound([0.1, 0.1, -0.5], 0, 1), 0.21, 1e-12)
  close(compound([0.1, 0.1, -0.5], 1, 2), -0.45, 1e-12)
})

test("sortis nommés et lignes rognées au plafond", () => {
  const p = expandMonth(data, "A", "2025-07")
  assert.ok(p.exited.length > 0 && p.exited.every((m) => m.name && m.name !== ""))
  assert.ok(!p.holdings.some((h) => trimmedIntraMonth(h)), "aucune ligne au plafond")
  // Abivax en juillet 2025 dans l’ancienne A : 1,77 % en short, +864 %, rogné au plafond.
  assert.ok(trimmedIntraMonth({ ...holding("ABVX.PA", "short", 1.7686, -0.141305), returnEur: 8.638554 }))
})

test("segment de composition écrit comme {x:g} en Python", () => {
  assert.equal(compositionToken({ spreadBps: 4, capPct: 10 }), "s4-c10")
  assert.equal(compositionToken({ spreadBps: 2.5, capPct: 7.5 }), "s2.5-c7.5")
  assert.equal(compositionToken({ spreadBps: 0.1 + 0.2, capPct: 100 }), "s0.3-c100")
})

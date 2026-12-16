// Calculs de l’onglet Portefeuille. Fonctions pures, testées dans calc.test.ts.
// Conventions : rendements, poids et contributions en décimal (0,01 = 1 %), sauf les champs en `Pct` (20 = 20 %).
import type { Attribution, Holding, PositionsResponse, StrategyId } from "../types.ts"

// --- Lecture de positions_v3.json (export_positions_v3.py), même logique que backend/strategies.py ---

/** Une ligne : [titre, poids signé, rendement du titre, contribution, score, faible risque, dividende, momentum]. */
export type CompactRow = [number, number, number, number, number | null, number | null, number | null, number | null]

export type CompactPositions = {
  source: { provider: string; extractedOn: string; engine: string }
  units: Record<string, string>
  benchmark: string
  stocks: { ticker: string[]; name: (string | null)[]; sector: (string | null)[]; country: (string | null)[]; currency: (string | null)[] }
  strategies: Record<StrategyId, {
    key: string
    months: string[]
    rebalanceDates: string[]
    exposure: number[]
    hedge: { beta: number[]; kappa: number[]; notional: number[] }
    /** Avec `returns` : rendement net du mois recalculé par le moteur, pour vérifier la somme. */
    attribution: Attribution & { returns: number[] }
    holdings: CompactRow[][]
  }>
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4
const sidesOf = (rows: CompactRow[]) => new Map(rows.map((r) => [r[0], r[1] > 0 ? "long" as const : "short" as const]))

/** Réponse PositionsResponse d’un mois, sans l’enveloppe (source, units, limits). */
export function expandMonth(data: CompactPositions, id: StrategyId, month: string): Omit<PositionsResponse, "source" | "units" | "limits"> {
  const s = data.strategies[id]
  const k = s.months.indexOf(month)
  if (k < 0) throw new Error(`Mois inconnu : ${month}.`)
  const st = data.stocks
  const rows = s.holdings[k]!
  const sides = sidesOf(rows)
  const history = s.holdings.map(sidesOf)
  const before = k > 0 ? history[k - 1]! : new Map()
  const monthsHeld = (j: number) => {
    let n = 1
    for (let i = k - 1; i >= 0 && history[i]!.get(j) === sides.get(j); i--) n++
    return n
  }
  const holdings: Holding[] = rows.map(([j, w, ret, contribution, score, lv, dy, mo]) => ({
    ticker: st.ticker[j]!, name: st.name[j] ?? st.ticker[j]!, sector: st.sector[j] ?? "—", country: st.country[j] ?? "—",
    currency: st.currency[j] ?? "—", side: sides.get(j)!, weightPct: round4(Math.abs(w) * 100),
    score: score ?? Number.NaN, pillarScores: { lowRisk: lv ?? Number.NaN, dividendYield: dy ?? Number.NaN, momentum: mo ?? Number.NaN },
    returnEur: ret, contribution, monthsHeld: monthsHeld(j),
  }))
  const moves = (a: Map<number, "long" | "short">, b: Map<number, "long" | "short">) =>
    [...a].filter(([j, side]) => b.get(j) !== side).map(([j, side]) => ({ ticker: st.ticker[j]!, name: st.name[j] ?? st.ticker[j]!, side }))
      .sort((x, y) => x.ticker.localeCompare(y.ticker))
  const longPct = holdings.filter((h) => h.side === "long").reduce((a, h) => a + h.weightPct, 0)
  const shortPct = holdings.filter((h) => h.side === "short").reduce((a, h) => a + h.weightPct, 0)
  return {
    strategy: id, month, rebalanceDate: s.rebalanceDates[k]!, holdings,
    entered: moves(sides, before), exited: moves(before, sides),
    hedge: { beta: s.hedge.beta[k]!, kappa: s.hedge.kappa[k]!, notionalPct: round4(s.hedge.notional[k]! * 100) },
    exposure: s.exposure[k]!,
    summary: { longPct: round4(longPct), shortPct: round4(shortPct), grossPct: round4(longPct + shortPct), netPct: round4(longPct - shortPct), count: holdings.length },
  }
}

// --- Attribution du mois ---

export type AttributionLine = { key: keyof Attribution | "gap"; label: string; value: number }

/**
 * Postes du mois k, en décimal du capital, avec le signe de leur effet sur le rendement
 * (repo et frais négatifs), puis le total (rendement net du mois) et l’écart total − somme des postes (arrondis).
 */
export function attributionOf(a: Attribution, total: number, k: number): { lines: AttributionLine[]; total: number; gap: number } {
  const lines: AttributionLine[] = [
    { key: "long", label: "Jambe longue", value: a.long[k]! },
    { key: "short", label: "Jambe short", value: a.short[k]! },
    { key: "hedge", label: "Couverture (future STOXX 600)", value: a.hedge[k]! },
    { key: "riskFree", label: "Taux sans risque sur le capital", value: a.riskFree[k]! },
    { key: "repo", label: "Repo du short (ESTER + 40 bps)", value: -a.repo[k]! },
    { key: "costs", label: "Frais (spread des titres et du future)", value: -a.costs[k]! },
  ]
  return { lines, total, gap: total - lines.reduce((sum, l) => sum + l.value, 0) }
}

// --- Alerte sur les shorts ---

/** Seuil d’alerte : un short qui coûte plus de 2 points de capital dans le mois. */
export const SHORT_LOSS_ALERT = 0.02

export type ShortRisk = {
  /** Shorts qui ont coûté plus que le seuil ce mois-ci, du pire au moins pire. */
  losers: Holding[]
  /** Short le plus lourd et perte, en décimal du capital, si son cours doublait (poids × 100 %). */
  largest: Holding | null
  lossIfLargestDoubles: number
  /** Poids des 5 plus gros shorts, en % du capital. */
  top5Pct: number
}

export function shortRisk(holdings: Holding[], threshold = SHORT_LOSS_ALERT): ShortRisk {
  const shorts = holdings.filter((h) => h.side === "short").sort((a, b) => b.weightPct - a.weightPct)
  const largest = shorts[0] ?? null
  return {
    losers: shorts.filter((h) => h.contribution <= -threshold).sort((a, b) => a.contribution - b.contribution),
    largest,
    lossIfLargestDoubles: largest ? -largest.weightPct / 100 : 0,
    top5Pct: shorts.slice(0, 5).reduce((a, h) => a + h.weightPct, 0),
  }
}

// --- Plafond par titre en cours de mois ---

/**
 * Vrai si la contribution s’écarte de poids × rendement de plus de `tolerance` (décimal du capital).
 * Le moteur suit les poids jour par jour et rachète (ou vend) dès qu’une ligne dépasse le plafond par titre :
 * un short qui s’envole est rogné, sa perte n’est plus poids × rendement (Abivax, juillet 2025 : −26,6 points, pas −30,6).
 */
export function trimmedIntraMonth(h: Holding, tolerance = 0.002): boolean {
  const naive = (h.side === "long" ? 1 : -1) * h.weightPct / 100 * h.returnEur
  return Math.abs(h.contribution - naive) > tolerance
}

// --- Performance face au STOXX 600 ---

/** Performance relative en décimal : valeur de la stratégie ÷ valeur de l’indice − 1, mois par mois (séries base 100). */
export const relative = (strategy: readonly number[], index: readonly number[]) =>
  strategy.map((v, i) => v / index[i]! - 1)

/** Rendement composé des mois [from, to] inclus, en décimal. */
export const compound = (returns: readonly number[], from: number, to: number) =>
  returns.slice(from, to + 1).reduce((acc, r) => acc * (1 + r), 1) - 1

/**
 * Segment `s{spread}-c{plafond}` de la route de composition figée, écrit comme `{x:g}` en Python
 * (backend/compositions.py, `token`) : `s4-c10`, `s2.5-c7.5`. C’est aussi le nom du fichier statique de la démo.
 */
export const compositionToken = (c: { spreadBps: number; capPct: number }) =>
  `s${Number(c.spreadBps.toPrecision(6))}-c${Number(c.capPct.toPrecision(6))}`

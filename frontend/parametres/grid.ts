// Calculs sur la grille des candidats (onglet Paramètres). Fonctions pures, testées dans grid.test.ts.
// Unités : celles de GridResponse (types.ts) — décimaux annuels, Sharpe annualisé, turnover × capital / an, poids en %.
import type { ExactStats, GridResponse, GridStructure, StrategyId } from "../types.ts"

export type Choice = { structure: number; weights: number; riskReduction: number }

export type CandidateStats = {
  row: number
  sharpe: number
  annualReturn: number
  volatility: number
  maxDrawdown: number
  beta: number
  turnover: number
  sharpeFirstHalf: number
  sharpeSecondHalf: number
}

const key = (c: Choice) => `${c.structure}|${c.weights}|${c.riskReduction}`

/** Index des lignes par (structure, poids, réduction du risque). */
export function indexGrid(grid: GridResponse): Map<string, number> {
  const { structure, weights, riskReduction } = grid.candidates
  const map = new Map<string, number>()
  for (let i = 0; i < structure.length; i++) map.set(key({ structure: structure[i]!, weights: weights[i]!, riskReduction: riskReduction[i]! }), i)
  return map
}

export const choiceOf = (grid: GridResponse, row: number): Choice => ({
  structure: grid.candidates.structure[row]!,
  weights: grid.candidates.weights[row]!,
  riskReduction: grid.candidates.riskReduction[row]!,
})

export const rowOf = (index: Map<string, number>, choice: Choice): number | undefined => index.get(key(choice))

export function statsOf(grid: GridResponse, row: number): CandidateStats {
  const c = grid.candidates
  return {
    row,
    sharpe: c.sharpe[row]!, annualReturn: c.annualReturn[row]!, volatility: c.volatility[row]!, maxDrawdown: c.maxDrawdown[row]!,
    beta: c.beta[row]!, turnover: c.turnover[row]!, sharpeFirstHalf: c.sharpeFirstHalf[row]!, sharpeSecondHalf: c.sharpeSecondHalf[row]!,
  }
}

/** Index de la structure dans dimensions.structures, ou -1. */
export const structureIndex = (grid: GridResponse, s: GridStructure) => grid.dimensions.structures.findIndex((x) =>
  [...new Set([...Object.keys(x), ...Object.keys(s)])].every((k) => k === "shortCapPct" ? (x[k] ?? 10) === (s[k] ?? 10) : x[k] === s[k]))

/** Critères de structure présents dans la grille (mesures, pondération, plafonds…), dans l’ordre de l’export. */
export const criteriaOf = (grid: GridResponse): string[] => [...new Set(grid.dimensions.structures.flatMap((s) => Object.keys(s)))]

/** Piliers de la grille, dans l’ordre de l’export ; le dernier est « le reste » à 100 %. */
export const pillarsOf = (grid: GridResponse): string[] => Object.keys(grid.dimensions.weights[0] ?? {})

/** Index du jeu de poids identique sur tous les piliers, ou -1. */
export const findWeights = (grid: GridResponse, weights: Record<string, number>) =>
  grid.dimensions.weights.findIndex((w) => Object.keys(w).every((k) => w[k] === weights[k]))

/** Index du jeu de poids (lowRisk, dividendYield ; momentum = le reste), ou -1 s’il n’est pas dans la grille. */
export const weightsIndex = (grid: GridResponse, lowRisk: number, dividendYield: number) =>
  grid.dimensions.weights.findIndex((w) => w.lowRisk === lowRisk && w.dividendYield === dividendYield)

/** Valeurs distinctes et triées d’un champ des structures (pour les listes du formulaire). */
export function options<K extends keyof GridStructure>(grid: GridResponse, field: K): GridStructure[K][] {
  return [...new Set(grid.dimensions.structures.map((s) => s[field]))].sort((a, b) =>
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "fr"))
}

/** Bornes de la grille des poids, en % (min, max, pas). */
export function weightBounds(grid: GridResponse) {
  const values = [...new Set(grid.dimensions.weights.flatMap((w) => Object.values(w)))].sort((a, b) => a - b)
  const step = values.length > 1 ? Math.min(...values.slice(1).map((v, i) => v - values[i]!)) : 5
  return { min: values[0] ?? 0, max: values.at(-1) ?? 100, step }
}

export const betaOk = (beta: number, tolerance: number) => Math.abs(beta) <= tolerance + 1e-12

/**
 * Sharpe recalculé pour un autre spread : le rendement moyen en excès baisse de (spread − spread de référence) × turnover,
 * la volatilité est supposée inchangée. Approximation, exacte pour la moyenne dans le modèle mensuel du notebook.
 */
export function sharpeAtSpread(sharpe: number, volatility: number, turnover: number, referenceBps: number, spreadBps: number) {
  if (!(volatility > 0)) return Number.NaN
  return (sharpe * volatility - ((spreadBps - referenceBps) / 1e4) * turnover) / volatility
}

/** Rendement annuel approché pour un autre spread : même décalage que le rendement moyen. */
export const returnAtSpread = (annualReturn: number, turnover: number, referenceBps: number, spreadBps: number) =>
  annualReturn - ((spreadBps - referenceBps) / 1e4) * turnover

/** Lignes d’une même structure et d’une même règle de réduction du risque (les jeux de poids varient). */
export function sameStructureRows(grid: GridResponse, structure: number, riskReduction: number): number[] {
  const c = grid.candidates
  const rows: number[] = []
  for (let i = 0; i < c.structure.length; i++) if (c.structure[i] === structure && c.riskReduction[i] === riskReduction) rows.push(i)
  return rows
}

/** Robustesse : Sharpe des jeux de poids voisins (chaque poids à ±1 pas au plus), à structure et règle fixes. */
export function neighbours(grid: GridResponse, row: number) {
  const { step } = weightBounds(grid)
  const w0 = grid.dimensions.weights[grid.candidates.weights[row]!]!
  const near = sameStructureRows(grid, grid.candidates.structure[row]!, grid.candidates.riskReduction[row]!).filter((r) => {
    if (r === row) return false
    const w = grid.dimensions.weights[grid.candidates.weights[r]!]!
    return Object.keys(w0).every((k) => Math.abs(w[k]! - w0[k]!) <= step + 1e-9)
  })
  const sharpes = near.map((r) => scoresOf(grid)[r]!)
  return {
    count: near.length,
    mean: sharpes.length ? sharpes.reduce((a, b) => a + b, 0) / sharpes.length : Number.NaN,
    worst: sharpes.length ? Math.min(...sharpes) : Number.NaN,
  }
}

/** Rang (1 = meilleur Sharpe) parmi les candidats de la même règle de réduction du risque ; et taille de ce groupe. */
export function rank(grid: GridResponse, row: number) {
  const c = grid.candidates
  const rr = c.riskReduction[row]!
  const scores = scoresOf(grid)
  const s = scores[row]!
  let better = 0, total = 0
  for (let i = 0; i < c.sharpe.length; i++) {
    if (c.riskReduction[i] !== rr) continue
    total++
    if (scores[i]! > s) better++
  }
  return { rank: better + 1, total }
}

export type HeatCell = { lowRisk: number; dividendYield: number; momentum: number; row: number | null; sharpe: number | null }

/**
 * Carte de chaleur : Sharpe selon le poids des deux premiers piliers (lignes, colonnes) ; le dernier est le reste.
 * S’il y a plus de trois piliers, ceux du milieu sont tenus à leur valeur dans `current`.
 */
export function heatmap(grid: GridResponse, structure: number, riskReduction: number, current?: Record<string, number>) {
  const [rowKey, columnKey, ...others] = pillarsOf(grid) as [string, string, ...string[]]
  const held = others.slice(0, -1)
  const { min, max, step } = weightBounds(grid)
  const axis: number[] = []
  for (let v = min; v <= max + 1e-9; v += step) axis.push(Math.round(v))
  const byWeights = new Map<number, number>()
  for (const r of sameStructureRows(grid, structure, riskReduction)) byWeights.set(grid.candidates.weights[r]!, r)
  const cells: HeatCell[][] = axis.map((lowRisk) => axis.map((dividendYield) => {
    const w = grid.dimensions.weights.findIndex((x) => x[rowKey] === lowRisk && x[columnKey] === dividendYield && held.every((k) => x[k] === current?.[k]))
    const row = w >= 0 ? byWeights.get(w) ?? null : null
    return { lowRisk, dividendYield, momentum: 100 - lowRisk - dividendYield, row, sharpe: row === null ? null : scoresOf(grid)[row]! }
  }))
  const values = cells.flat().map((c) => c.sharpe).filter((v): v is number => v !== null)
  return { axis, cells, min: Math.min(...values), max: Math.max(...values) }
}

/** Tolérance de bêta appliquée au choix de A ou de B (élargie par le notebook si trop peu de candidats passent). */
export const betaToleranceOf = (grid: GridResponse, id: StrategyId) => grid.rules.betaToleranceUsed?.[id] ?? grid.rules.betaTolerance

/** Règles permises pour A : aucune réduction du risque, ou coupe-circuit seul. */
export const allowedForA = (rule: string) => rule === "none" || /^cb\d+$/.test(rule)

/** Règle de choix de A dans le notebook : meilleur Sharpe sans réduction du risque (coupe-circuit seul permis), bêta réalisé dans la tolérance. */
export function pickA(grid: GridResponse) {
  const c = grid.candidates
  const ok = grid.dimensions.riskRules.map(allowedForA)
  const tol = betaToleranceOf(grid, "A")
  let best = -1
  for (let i = 0; i < c.sharpe.length; i++) {
    if (!ok[c.riskReduction[i]!] || !betaOk(c.beta[i]!, tol)) continue
    if (best < 0 || c.sharpe[i]! > c.sharpe[best]!) best = i
  }
  return best
}

/** Règle de choix de B : meilleur Sharpe avec bêta dans la tolérance et max drawdown au-dessus de la cible, toutes règles confondues. */
export function pickB(grid: GridResponse, drawdownTarget = grid.rules.drawdownTarget) {
  const c = grid.candidates
  let best = -1
  const tol = betaToleranceOf(grid, "B")
  for (let i = 0; i < c.sharpe.length; i++) {
    if (!betaOk(c.beta[i]!, tol) || c.maxDrawdown[i]! < drawdownTarget) continue
    if (best < 0 || c.sharpe[i]! > c.sharpe[best]!) best = i
  }
  return best
}

/** A ou B si la ligne est l’une des deux stratégies retenues. */
export const strategyOf = (grid: GridResponse, row: number): StrategyId | null =>
  grid.selected.A === row ? "A" : grid.selected.B === row ? "B" : null

/** Vrai si A et B de cette grille sont les stratégies en service (matrice élargie) ; faux pour la grille du notebook, qui ne connaît que les anciennes. */
export const inService = (grid: GridResponse) => grid.previous !== undefined

/** Lignes des anciennes A et B. */
export const previousRows = (grid: GridResponse) => grid.previous ?? grid.selected

/** A ou B si la ligne est une ancienne stratégie, et non une stratégie en service. */
export const previousOf = (grid: GridResponse, row: number): StrategyId | null => {
  const old = previousRows(grid)
  return old.A === row ? "A" : old.B === row ? "B" : null
}

/** Sharpe servant à classer et comparer : net du biais du survivant quand la grille le donne, brut sinon. */
export const scoresOf = (grid: GridResponse) => grid.candidates.sharpeCorrected ?? grid.candidates.sharpe

/** Plafonds par titre proposés au PM, en % ; à défaut, seulement celui de la grille. */
export function capOptions(grid: GridResponse): number[] {
  return grid.dailyExact?.capsPct ?? [grid.rules.maxWeightPct]
}

/**
 * Chiffres du moteur quotidien exact pour la ligne `row` si c’est A ou B et que le plafond a été simulé ; null sinon.
 * Les autres candidats n’existent qu’en approximation mensuelle, au plafond de la grille.
 */
export function exactStats(grid: GridResponse, row: number, capPct: number): ExactStats | null {
  const id = strategyOf(grid, row)
  const d = grid.dailyExact
  if (!id || !d) return null
  const i = d.capsPct.indexOf(capPct)
  return i < 0 ? null : d.stats[id][i] ?? null
}

/** Vrai si le candidat est calculable au plafond demandé : celui de la grille pour tous, les autres pour A et B seulement. */
export function availableAtCap(grid: GridResponse, row: number, capPct: number): boolean {
  return capPct === grid.rules.maxWeightPct || exactStats(grid, row, capPct) !== null
}

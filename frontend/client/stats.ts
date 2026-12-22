// Statistiques du rapport client, calculées à partir des rendements mensuels. Fonctions pures, testées dans stats.test.ts.
// Convention : rendements mensuels en décimal (0,01 = 1 %) ; résultats en décimaux annuels, sauf mention.
import { annualisedReturn, baseValue, maxDrawdown, sharpe, sortino } from "../strategies/calc.ts"

/** Volatilité annualisée : écart-type mensuel (n − 1) × √12, en décimal. */
export function annualisedVolatility(returns: readonly number[]): number {
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length
  const variance = returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length - 1)
  return Math.sqrt(variance * 12)
}

/** Pire rendement mensuel, en décimal. */
export const worstMonth = (returns: readonly number[]) => Math.min(...returns)

/** Part des mois à rendement strictement positif, en décimal. */
export const positiveShare = (returns: readonly number[]) => returns.filter((r) => r > 0).length / returns.length

export type ReportStats = {
  /** Performance cumulée sur la période, en décimal. */
  cumulative: number
  annualReturn: number
  volatility: number
  sharpe: number
  sortino: number
  maxDrawdown: number
  worstMonth: number
  positiveShare: number
}

export function reportStats(returns: readonly number[], riskFree: readonly number[]): ReportStats {
  return {
    cumulative: baseValue(returns, 1).at(-1)! - 1,
    annualReturn: annualisedReturn(returns),
    volatility: annualisedVolatility(returns),
    sharpe: sharpe(returns, riskFree),
    sortino: sortino(returns, riskFree),
    maxDrawdown: maxDrawdown(baseValue(returns)),
    worstMonth: worstMonth(returns),
    positiveShare: positiveShare(returns),
  }
}

/** Frais en % du capital par an → EUR par an pour un capital donné en EUR. */
export const eurPerYear = (pctPerYear: number, capitalEur: number) => pctPerYear / 100 * capitalEur

/** Montant en EUR → texte en € arrondi (100 000 000 → « 100 000 000 € »). */
export const euros = (value: number) => Number.isFinite(value)
  ? `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(value).replace("-", "−")} €`
  : "—"

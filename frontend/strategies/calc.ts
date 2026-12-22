// Calculs faits côté client pour l’onglet Stratégies. Fonctions pures, testées dans calc.test.ts.
// Convention : les rendements sont des rendements mensuels en décimal (0,01 = 1 %).

/** Mois précédent au format AAAA-MM. */
export function previousMonth(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number]
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, "0")}`
}

/** Valeur base 100 : un point de départ (100) puis un point par mois, soit n + 1 valeurs. */
export function baseValue(returns: readonly number[], base = 100): number[] {
  const values = [base]
  for (const r of returns) values.push(values[values.length - 1]! * (1 + r))
  return values
}

/** Perte depuis le plus haut, en décimal (≤ 0), pour chaque point d’une série de valeurs. */
export function drawdown(values: readonly number[]): number[] {
  let peak = -Infinity
  return values.map((value) => {
    peak = Math.max(peak, value)
    return value / peak - 1
  })
}

export const maxDrawdown = (values: readonly number[]) => Math.min(0, ...drawdown(values))

/** Rendement composé par année civile ; une année partielle garde ses seuls mois (2026 = janvier à novembre). */
export function calendarYearReturns(months: readonly string[], returns: readonly number[]) {
  const years = new Map<number, { growth: number; months: number }>()
  months.forEach((month, i) => {
    const year = Number(month.slice(0, 4))
    const entry = years.get(year) ?? { growth: 1, months: 0 }
    entry.growth *= 1 + returns[i]!
    entry.months += 1
    years.set(year, entry)
  })
  return [...years].map(([year, { growth, months }]) => ({ year, value: growth - 1, months }))
}

/**
 * Bêta glissant : cov(excès stratégie, excès marché) / var(excès marché) sur `window` mois,
 * excès = rendement − taux sans risque. null tant que la fenêtre n’est pas pleine.
 */
export function rollingBeta(
  strategy: readonly number[], market: readonly number[], riskFree: readonly number[], window = 36,
): (number | null)[] {
  const x = market.map((r, i) => r - riskFree[i]!)
  const y = strategy.map((r, i) => r - riskFree[i]!)
  return x.map((_, end) => {
    if (end + 1 < window) return null
    const start = end + 1 - window
    let mx = 0, my = 0
    for (let i = start; i <= end; i++) { mx += x[i]!; my += y[i]! }
    mx /= window; my /= window
    let cov = 0, variance = 0
    for (let i = start; i <= end; i++) {
      cov += (x[i]! - mx) * (y[i]! - my)
      variance += (x[i]! - mx) ** 2
    }
    return variance === 0 ? null : cov / variance
  })
}

/** Rendement annualisé composé, en décimal. */
export function annualisedReturn(returns: readonly number[]): number {
  const growth = returns.reduce((acc, r) => acc * (1 + r), 1)
  return growth ** (12 / returns.length) - 1
}

/** Sharpe annualisé sur l’excès au taux sans risque (moyenne × 12 / (écart-type × √12)). */
export function sharpe(returns: readonly number[], riskFree: readonly number[]): number {
  const excess = returns.map((r, i) => r - riskFree[i]!)
  const mean = excess.reduce((a, b) => a + b, 0) / excess.length
  const variance = excess.reduce((a, b) => a + (b - mean) ** 2, 0) / (excess.length - 1)
  return (mean * 12) / (Math.sqrt(variance) * Math.sqrt(12))
}

/**
 * Sortino annualisé : moyenne de l’excès au taux sans risque × 12, divisée par la volatilité baissière,
 * soit la racine de la moyenne des min(excès, 0)² sur tous les mois, × √12. NaN sans aucun mois sous le taux sans risque.
 */
export function sortino(returns: readonly number[], riskFree: readonly number[]): number {
  const excess = returns.map((r, i) => r - riskFree[i]!)
  const mean = excess.reduce((a, b) => a + b, 0) / excess.length
  const downside = Math.sqrt(excess.reduce((a, b) => a + Math.min(b, 0) ** 2, 0) / excess.length)
  return downside > 0 ? (mean * 12) / (downside * Math.sqrt(12)) : Number.NaN
}

/** Frais en % du capital par an → M€ par an pour un capital donné en M€. */
export const percentToMillions = (percentPerYear: number, capitalMillions: number) =>
  percentPerYear / 100 * capitalMillions

/** Graduations d’un axe logarithmique : puissances de 2 fois 100 (50, 100, 200, 400…) dans [min, max]. */
export function logTicks(min: number, max: number): number[] {
  const ticks: number[] = []
  let tick = 100 * 2 ** Math.floor(Math.log2(min / 100))
  while (tick <= max * 1.0001) {
    if (tick >= min * 0.9999) ticks.push(tick)
    tick *= 2
  }
  return ticks
}

/** Graduations régulières d’un axe linéaire (pas de 1, 2 ou 5 × 10^k) qui couvrent [min, max]. */
export function linearTicks(min: number, max: number, count = 5): number[] {
  const span = max - min || 1
  const raw = span / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((k) => k * power).find((s) => s >= raw)!
  const ticks: number[] = []
  const first = Math.floor(min / step + 1e-9), last = Math.ceil(max / step - 1e-9)
  for (let k = first; k <= last; k++) ticks.push(Number((k * step).toFixed(10)))
  return ticks
}

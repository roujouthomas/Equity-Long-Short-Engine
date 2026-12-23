// Profil de risque du client et règle de recommandation (issue #11). Fonctions pures, testées dans profile.test.ts.
//
// Règle (validée avec l’équipe) :
//   prudent    : horizon < 3 ans OU perte maximale acceptable < 10 %                         → B (cible de volatilité)
//   dynamique  : horizon ≥ 5 ans ET perte acceptable ≥ 20 % ET objectif « performance »       → A
//   équilibré  : tous les autres cas                                                          → B
// Le profil prudent est testé en premier : une contrainte de prudence l’emporte sur l’objectif.
// Avertissement si la perte acceptable est plus faible que le max drawdown historique de la stratégie retenue.
import type { StrategyId } from "../types.ts"

export type Objective = "preservation" | "balanced" | "performance"
export type RiskProfile = "prudent" | "equilibre" | "dynamique"

export type ClientAnswers = {
  /** Horizon de placement, en années. */
  horizonYears: number
  /** Perte maximale acceptable depuis un plus haut, en % du capital (positive : 15 = −15 %). */
  maxLossPct: number
  objective: Objective
}

export const RULE = {
  prudentHorizonYears: 3,
  prudentMaxLossPct: 10,
  dynamicHorizonYears: 5,
  dynamicMaxLossPct: 20,
} as const

export const PROFILE_LABELS: Record<RiskProfile, string> = {
  prudent: "Prudent",
  equilibre: "Équilibré",
  dynamique: "Dynamique",
}

export const OBJECTIVE_LABELS: Record<Objective, string> = {
  preservation: "Préserver le capital",
  balanced: "Rendement régulier, peu corrélé aux actions",
  performance: "Rechercher la performance",
}

export const STRATEGY_FOR_PROFILE: Record<RiskProfile, StrategyId> = {
  prudent: "B",
  equilibre: "B",
  dynamique: "A",
}

export function riskProfile(a: ClientAnswers): RiskProfile {
  if (a.horizonYears < RULE.prudentHorizonYears || a.maxLossPct < RULE.prudentMaxLossPct) return "prudent"
  if (a.horizonYears >= RULE.dynamicHorizonYears && a.maxLossPct >= RULE.dynamicMaxLossPct && a.objective === "performance") return "dynamique"
  return "equilibre"
}

export type Recommendation = {
  profile: RiskProfile
  strategy: StrategyId
  /** Raisons lisibles par le client, dans l’ordre de la règle. */
  reasons: string[]
  /** Vrai si la perte acceptable est inférieure au max drawdown historique de la stratégie. */
  lossExceeded: boolean
}

const fr = (value: number, digits = 1) =>
  new Intl.NumberFormat("fr-FR", { maximumFractionDigits: digits }).format(value).replace("-", "−")

/**
 * @param maxDrawdowns max drawdown historique de chaque stratégie, en décimal (≤ 0, −0,135 = −13,5 %).
 * @param volTargetPct cible de volatilité de B, en % par an ; null si elle n’en a pas.
 */
export function recommend(a: ClientAnswers, maxDrawdowns: Record<StrategyId, number>, volTargetPct: number | null = null): Recommendation {
  const profile = riskProfile(a)
  const strategy = STRATEGY_FOR_PROFILE[profile]
  const reasons: string[] = []
  const drawdowns = `Perte maximale passée : ${fr(maxDrawdowns.A * 100)} % pour A, ${fr(maxDrawdowns.B * 100)} % pour B.`
  if (profile === "prudent") {
    if (a.horizonYears < RULE.prudentHorizonYears) reasons.push(`Horizon de ${fr(a.horizonYears)} an${a.horizonYears >= 2 ? "s" : ""}, inférieur à ${RULE.prudentHorizonYears} ans.`)
    if (a.maxLossPct < RULE.prudentMaxLossPct) reasons.push(`Perte acceptable de ${fr(a.maxLossPct)} %, inférieure à ${RULE.prudentMaxLossPct} %.`)
    reasons.push(volTargetPct === null ? drawdowns : `La stratégie B réduit son exposition quand la volatilité dépasse sa cible de ${fr(volTargetPct)} %/an.`)
  } else if (profile === "dynamique") {
    reasons.push(`Horizon d’au moins ${RULE.dynamicHorizonYears} ans, perte acceptable d’au moins ${RULE.dynamicMaxLossPct} % et objectif de performance.`)
    reasons.push(`La stratégie A est choisie pour son Sharpe, sans limite de drawdown. ${drawdowns}`)
  } else {
    reasons.push(`Ni contrainte de prudence (horizon ≥ ${RULE.prudentHorizonYears} ans, perte acceptable ≥ ${RULE.prudentMaxLossPct} %), ni ensemble des critères dynamiques.`)
    reasons.push(drawdowns)
  }
  return { profile, strategy, reasons, lossExceeded: lossExceeded(a.maxLossPct, maxDrawdowns[strategy]) }
}

/** Vrai si la perte acceptable (en %, positive) est plus faible que le max drawdown (décimal, négatif). */
export const lossExceeded = (maxLossPct: number, maxDrawdown: number) =>
  Number.isFinite(maxDrawdown) && maxLossPct < -maxDrawdown * 100

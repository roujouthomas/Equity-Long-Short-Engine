// DONNÉES DE DÉMONSTRATION — à retirer quand l’API du moteur (agent-backend/moteur-api) est fusionnée.
// Pour les retirer : supprimer ce dossier et l’import de `loadDemo` dans ../api.ts.
// Séries : long_short_stoxx600/resultats/rets_v3.csv. Frais et turnover : fiche PDF, page 5 et 6
// (scénario par défaut : spread 4 bps, repo ESTER + 40 bps, aucun dividende ajouté à l’indice, déjà dividendes réinvestis).
// Sharpe en validation glissante, frais et turnover : notebook v3, sections 24 et 26, relancé le 21 décembre 2026
// (indice maison, plafond short et coupe-circuit dans la grille).
import csv from "../../../long_short_stoxx600/resultats/rets_v3.csv?raw"
import type {
  ApiEnvelope, CostsResponse, SeriesResponse, StrategiesResponse, StrategyId, StrategyParams, UniverseResponse,
} from "../../types.ts"
import { annualisedReturn, baseValue, maxDrawdown, rollingBeta, sharpe } from "../calc.ts"
import { parseReturnsCsv } from "./csv.ts"

const table = parseReturnsCsv(csv)

const envelope: ApiEnvelope = {
  source: { provider: "Yahoo Finance", extractedOn: "2026-12-09", engine: "long_short_engine_v3.ipynb, sections 21 à 29" },
  units: { returns: "rendement mensuel en décimal", costs: "% du capital par an", amounts: "EUR par an", turnover: "× capital par an" },
  limits: [],
}

const common: Omit<StrategyParams, "volTargetPct"> = {
  pillarWeights: { lowRisk: 25, dividendYield: 30, momentum: 45 },
  longCount: 20,
  shortCount: 20,
  weighting: "inverse de la volatilité",
  maxWeightPct: 10,
  rebalancing: "mensuel",
  hedge: "future sur l’indice",
  circuitBreakerPct: 4,
  shortMaxWeightPct: 10,
}

// Fiche, page 5 : % du capital par an. Page 6 : turnover des jambes.
const fiche = {
  A: { spread: 1.11, repoMargin: 0.37, repoEster: 0.55, hedge: 0.04, total: 2.07, turnover: 27.8, walkForwardSharpe: 0.38 },
  B: { spread: 0.79, repoMargin: 0.27, repoEster: 0.4, hedge: 0.03, total: 1.49, turnover: 19.9, walkForwardSharpe: 0.42 },
}

const returnsOf = (id: StrategyId) => table[id]

export function demoStrategies(): StrategiesResponse {
  return {
    ...envelope,
    strategies: (["A", "B"] as const).map((id) => ({
      id,
      key: `beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.${id === "A" ? "cb4" : "vt10_cb4"}`,
      name: id === "A" ? "Stratégie A (Sharpe)" : "Stratégie B (Sharpe + drawdown limité)",
      params: { ...common, volTargetPct: id === "B" ? 10 : null },
      stats: {
        sharpe: sharpe(returnsOf(id), table.RF),
        annualReturn: annualisedReturn(returnsOf(id)),
        volatility: Number.NaN,
        maxDrawdown: maxDrawdown(baseValue(returnsOf(id))),
        beta: Number.NaN,
        turnover: fiche[id].turnover,
        totalCostPct: fiche[id].total,
        walkForwardSharpe: fiche[id].walkForwardSharpe,
      },
    })),
  }
}

export function demoSeries(id: StrategyId): SeriesResponse {
  return {
    ...envelope,
    strategy: id,
    months: table.months,
    returns: returnsOf(id),
    rollingBeta36m: rollingBeta(returnsOf(id), table.BENCH ?? table.STOXX600, table.RF),
    stoxx600: table.STOXX600_PRIX,
    stoxx600Tr: table.STOXX600,
    ...(table.BENCH ? { benchmark: table.BENCH } : {}),
    riskFree: table.RF,
  }
}

export function demoCosts(id: StrategyId, capitalEur: number): CostsResponse {
  const f = fiche[id]
  const line = (pct: number) => ({ pctPerYear: pct, eurPerYear: pct / 100 * capitalEur })
  return {
    ...envelope,
    strategy: id,
    params: { spreadBps: 4, repoBps: 40, indexDivPct: 0, capitalEur },
    costs: {
      spread: line(f.spread), repoMargin: line(f.repoMargin), repoEster: line(f.repoEster),
      hedge: line(f.hedge), total: line(f.total),
    },
    turnover: f.turnover,
    sharpe: sharpe(returnsOf(id), table.RF),
    annualReturn: annualisedReturn(returnsOf(id)),
  }
}

export const demoUniverse = (): UniverseResponse => ({ ...envelope, available: false })

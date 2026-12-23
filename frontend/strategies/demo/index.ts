// DONNÉES DE DÉMONSTRATION — à retirer quand l’API du moteur (agent-backend/moteur-api) est fusionnée.
// Pour les retirer : supprimer ce dossier et l’import de `loadDemo` dans ../api.ts.
// Séries : long_short_stoxx600/resultats/rets_v3.csv. Frais et turnover : module moteur
// (scénario par défaut : spread 4 bps, repo ESTER + 40 bps, aucun dividende ajouté à l’indice, déjà dividendes réinvestis).
// Sharpe en validation glissante, net du biais du survivant : resultats/analyse_criteres_v4.txt.
import csv from "../../../long_short_stoxx600/resultats/rets_v3.csv?raw"
import type {
  ApiEnvelope, CostsResponse, SeriesResponse, StrategiesResponse, StrategyId, StrategyParams, UniverseResponse,
} from "../../types.ts"
import { annualisedReturn, baseValue, maxDrawdown, rollingBeta, sharpe } from "../calc.ts"
import { parseReturnsCsv } from "./csv.ts"

const table = parseReturnsCsv(csv)

const envelope: ApiEnvelope = {
  source: { provider: "Yahoo Finance", extractedOn: "2026-12-09", engine: "long_short_stoxx600/engine (moteur quotidien exact)" },
  units: { returns: "rendement mensuel en décimal", costs: "% du capital par an", amounts: "EUR par an", turnover: "× capital par an" },
  limits: [],
}

const common: Omit<StrategyParams, "volTargetPct"> = {
  pillarWeights: { lowRisk: 35, dividendYield: 30, momentum: 35 },
  longCount: 60,
  shortCount: 60,
  weighting: "inverse de la volatilité",
  maxWeightPct: 10,
  rebalancing: "mensuel",
  hedge: "short au bêta de la jambe longue, future sur l’indice pour l’écart restant",
  circuitBreakerPct: null,
  shortMaxWeightPct: 10,
  sectorNeutral: true,
  minCapBn: 1,
  shortExposure: "beta",
}

// Module moteur (23 décembre 2026) : % du capital par an ; turnover des jambes, × capital par an.
const fiche = {
  A: { spread: 0.6, repoMargin: 0.19, repoEster: 0.27, hedge: 0, total: 1.06, turnover: 15, walkForwardSharpe: 0.89 },
  B: { spread: 0.54, repoMargin: 0.17, repoEster: 0.24, hedge: 0, total: 0.95, turnover: 13.5, walkForwardSharpe: 0.73 },
}

const returnsOf = (id: StrategyId) => table[id]

export function demoStrategies(): StrategiesResponse {
  return {
    ...envelope,
    strategies: (["A", "B"] as const).map((id) => ({
      id,
      key: `beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.${id === "A" ? "none" : "vt6"}.n60.sec.cap1.xb`,
      name: id === "A" ? "Stratégie A (Sharpe)" : "Stratégie B (Sharpe + drawdown limité)",
      params: { ...common, volTargetPct: id === "B" ? 6 : null },
      stats: {
        sharpe: sharpe(returnsOf(id), table.RF),
        annualReturn: annualisedReturn(returnsOf(id)),
        volatility: Number.NaN,
        maxDrawdown: maxDrawdown(baseValue(returnsOf(id))),
        beta: Number.NaN,
        turnover: fiche[id].turnover,
        totalCostPct: fiche[id].total,
        walkForwardSharpe: fiche[id].walkForwardSharpe,
        ...(table[`${id}_corr`] ? { sharpeCorrected: sharpe(table[`${id}_corr`]!, table.RF) } : {}),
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

// Accès à l’API du moteur. Si l’API ne répond pas, bascule sur les données de démonstration (./demo).
import type { CostsResponse, PositionsResponse, SeriesResponse, StrategiesResponse, StrategyId, UniverseResponse } from "../types.ts"
import { demoCosts, demoSeries, demoStrategies, demoUniverse } from "./demo/index.ts"

/** live : API locale, recalcul possible ; prerecorded : JSON statiques du build ; demo : rets_v3.csv embarqué. */
export type Mode = "live" | "prerecorded" | "demo"

export type CostParams = { spreadBps: number; repoBps: number; indexDivPct: number; capitalEur: number }

export const costBounds = {
  spreadBps: { min: 0, max: 10, step: 0.5, initial: 4 },
  repoBps: { min: 30, max: 100, step: 5, initial: 40 },
  indexDivPct: { min: 0, max: 6, step: 0.1, initial: 0 },
} as const

const url = (path: string) => new URL(path, document.baseURI)

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url(path), { signal })
  if (response.ok) return await response.json() as T
  // Démo Pages : les JSON statiques portent l’extension .json et ignorent la requête.
  if (response.status === 404 && !path.split("?")[0]!.endsWith(".json")) {
    const fallback = await fetch(url(`${path.split("?")[0]}.json`), { signal })
    if (fallback.ok) return await fallback.json() as T
  }
  const body = await response.json().catch(() => null) as { error?: string } | null
  throw new Error(body?.error ?? `HTTP ${response.status}`)
}

export type Loaded = {
  mode: Mode
  strategies: StrategiesResponse
  series: Record<StrategyId, SeriesResponse>
  universe: UniverseResponse
}

export async function loadStrategies(): Promise<Loaded> {
  try {
    const strategies = await getJson<StrategiesResponse>("api/strategies")
    if (!Array.isArray(strategies.strategies)) throw new Error("Réponse inattendue")
    const [A, B, universe] = await Promise.all([
      getJson<SeriesResponse>("api/strategies/A/series"),
      getJson<SeriesResponse>("api/strategies/B/series"),
      getJson<UniverseResponse>("api/universe").catch((): UniverseResponse => ({ ...strategies, available: false })),
    ])
    const prerecorded = [strategies, A, B].some((r) => r.prerecorded)
    return { mode: prerecorded ? "prerecorded" : "live", strategies, series: { A, B }, universe }
  } catch {
    return { mode: "demo", strategies: demoStrategies(), series: { A: demoSeries("A"), B: demoSeries("B") }, universe: demoUniverse() }
  }
}

let shared: Promise<Loaded> | undefined
/** Chargement unique, partagé par les onglets Stratégies et Portefeuille. */
export const strategiesData = () => shared ??= loadStrategies()

/** Positions d’un mois de détention : API locale, JSON statique du build, ou démo (positions_v3.json embarqué). */
export async function loadPositions(mode: Mode, id: StrategyId, month: string, signal?: AbortSignal): Promise<PositionsResponse> {
  if (mode === "demo") return (await import("./demo/positions.ts")).demoPositions(id, month)
  if (mode === "prerecorded") return getJson<PositionsResponse>(`api/strategies/${id}/positions/${month}.json`, signal)
  return getJson<PositionsResponse>(`api/strategies/${id}/positions?month=${encodeURIComponent(month)}`, signal)
}

/** Candidat de la grille calculé à la demande par le module moteur (backend local seulement). */
export type CandidateRef = { key: string; spreadBps: number; capPct: number }
const candidatePath = (c: CandidateRef, resource: string, extra: Record<string, string> = {}) =>
  `api/strategies/${encodeURIComponent(c.key)}/${resource}?${new URLSearchParams({ ...extra, spread_bps: String(c.spreadBps), cap_pct: String(c.capPct) })}`
export const loadCandidateSeries = (c: CandidateRef, signal?: AbortSignal) =>
  getJson<SeriesResponse>(candidatePath(c, "series"), signal)
export const loadCandidatePositions = (c: CandidateRef, month: string, signal?: AbortSignal) =>
  getJson<PositionsResponse>(candidatePath(c, "positions", { month }), signal)

export async function loadCosts(mode: Mode, id: StrategyId, params: CostParams, signal?: AbortSignal): Promise<CostsResponse> {
  if (mode === "demo") return demoCosts(id, params.capitalEur)
  const query = new URLSearchParams({
    spread_bps: String(params.spreadBps),
    repo_bps: String(params.repoBps),
    index_div_pct: String(params.indexDivPct),
    capital_eur: String(params.capitalEur),
  })
  return getJson<CostsResponse>(`api/strategies/${id}/costs?${query}`, signal)
}

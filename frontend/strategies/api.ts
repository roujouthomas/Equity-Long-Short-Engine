// Accès à l’API du moteur. Si l’API ne répond pas, bascule sur les données de démonstration (./demo).
import { compositionToken } from "../portfolio/calc.ts"
import type { CompositionResponse, CostsResponse, PositionsResponse, SeriesResponse, StrategiesResponse, StrategyId, UniverseResponse } from "../types.ts"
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
    const ids = strategies.strategies.map((s) => s.id)
    const [list, universe] = await Promise.all([
      Promise.all(ids.map((id) => getJson<SeriesResponse>(`api/strategies/${id}/series`))),
      getJson<UniverseResponse>("api/universe").catch((): UniverseResponse => ({ ...strategies, available: false })),
    ])
    const series = Object.fromEntries(ids.map((id, i) => [id, list[i]!])) as Record<StrategyId, SeriesResponse>
    const prerecorded = [strategies, ...list].some((r) => r.prerecorded)
    return { mode: prerecorded ? "prerecorded" : "live", strategies, series, universe }
  } catch {
    return { mode: "demo", strategies: demoStrategies(), series: { A: demoSeries("A"), B: demoSeries("B") }, universe: demoUniverse() }
  }
}

let shared: Promise<Loaded> | undefined
/** Chargement unique, partagé par toutes les pages. */
export const strategiesData = () => shared ??= loadStrategies()

/** Positions d’un mois de détention : API locale, JSON statique du build, ou démo (positions_v3.json embarqué). */
export async function loadPositions(mode: Mode, id: StrategyId, month: string, signal?: AbortSignal): Promise<PositionsResponse> {
  if (mode === "demo") return (await import("./demo/positions.ts")).demoPositions(id, month)
  if (mode === "prerecorded") return getJson<PositionsResponse>(`api/strategies/${id}/positions/${month}.json`, signal)
  return getJson<PositionsResponse>(`api/strategies/${id}/positions?month=${encodeURIComponent(month)}`, signal)
}

/** Candidat figé dans l’onglet Paramètres : clé de la grille, spread en bps, plafond par titre en %. */
export type CandidateRef = { key: string; spreadBps: number; capPct: number }

/**
 * Composition complète (série, attribution, positions des 191 mois) chargée en une fois.
 * Backend local : fichier figé ou module moteur ; démo publiée : JSON statique, si le candidat a été figé.
 */
export const loadComposition = (c: CandidateRef, signal?: AbortSignal) =>
  getJson<CompositionResponse>(`api/strategies/${encodeURIComponent(c.key)}/composition/${compositionToken(c)}`, signal)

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

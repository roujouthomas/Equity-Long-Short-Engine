// Candidat choisi dans l’onglet Paramètres, partagé avec le reste de l’app (Stratégies, portefeuille, rapport client).
// Conservé dans localStorage ; les autres onglets lisent getSelection() ou écoutent onSelection().
import type { CandidateKey, GridStructure, GridWeights, StrategyId } from "./types.ts"

export type Selection = {
  /** Ligne dans la grille (GridResponse.candidates). */
  row: number
  /** Vrai si le candidat vient de la matrice élargie (GET /api/grid/extended). */
  extended?: boolean
  /** Clé du candidat, utilisable dans /api/strategies/{clé}/… (backend/API.md). */
  key: CandidateKey
  /** A ou B si le candidat est l’une des deux stratégies retenues, null sinon. */
  strategy: StrategyId | null
  structure: GridStructure
  weights: GridWeights
  riskReduction: string
  /** Statistiques en échantillon au spread de référence (décimaux annuels, Sharpe annualisé). */
  stats: { sharpe: number; annualReturn: number; volatility: number; maxDrawdown: number; beta: number; turnover: number }
  /** Spread de frais choisi par le PM, en bps par notionnel échangé. */
  spreadBps: number
  /** Plafond par titre, en % du capital. */
  capPct: number
  /** Moteur des statistiques : quotidien exact (A, B) ou approximation mensuelle (grille). */
  engine: "daily-exact" | "monthly-approx"
  chosenAt: string
}

const KEY = "workshop.selection.v3"
const EVENT = "workshop:selection"

export function getSelection(): Selection | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? JSON.parse(raw) as Selection : null
  } catch {
    return null
  }
}

export function setSelection(selection: Selection) {
  try { localStorage.setItem(KEY, JSON.stringify(selection)) } catch { /* stockage indisponible : la sélection reste en mémoire pour l’événement */ }
  dispatchEvent(new CustomEvent<Selection>(EVENT, { detail: selection }))
}

export function onSelection(listener: (selection: Selection) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<Selection>).detail)
  addEventListener(EVENT, handler)
  return () => removeEventListener(EVENT, handler)
}

// Chargement de la grille des candidats : API du moteur si elle répond (GET api/grid/extended ou api/grid), sinon l’export embarqué au build.
import extendedGridUrl from "../../long_short_stoxx600/resultats/grille_v4.json?url"
import gridUrl from "../../long_short_stoxx600/resultats/grille_v3.json?url"
import type { GridResponse } from "../types.ts"

/** live : API du moteur ; prerecorded : export du moteur (long_short_stoxx600/resultats/grille_v4.json ou grille_v3.json). */
export type GridMode = "live" | "prerecorded"

const isGrid = (value: unknown): value is GridResponse =>
  typeof value === "object" && value !== null && Array.isArray((value as GridResponse).candidates?.sharpe)

async function fetchGrid(url: URL): Promise<GridResponse> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = await response.json() as unknown
  if (!isGrid(body)) throw new Error("Réponse inattendue")
  return body
}

async function load(route: string, bundled: string): Promise<{ mode: GridMode; grid: GridResponse }> {
  try {
    return { mode: "live", grid: await fetchGrid(new URL(route, document.baseURI)) }
  } catch {
    return { mode: "prerecorded", grid: await fetchGrid(new URL(bundled, document.baseURI)) }
  }
}

/** Matrice élargie, qui contient A et B en service. */
export const loadExtendedGrid = () => load("api/grid/extended", extendedGridUrl)
/** Grille du notebook, avec les anciennes A et B. */
export const loadGrid = () => load("api/grid", gridUrl)

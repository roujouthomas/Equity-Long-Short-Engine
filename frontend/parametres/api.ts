// Chargement de la grille des candidats : API du moteur si elle répond (GET api/grid), sinon l’export du notebook embarqué au build.
import gridUrl from "../../long_short_stoxx600/resultats/grille_v3.json?url"
import type { GridResponse } from "../types.ts"

/** live : API du moteur ; prerecorded : export du notebook (long_short_stoxx600/resultats/grille_v3.json). */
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

export async function loadGrid(): Promise<{ mode: GridMode; grid: GridResponse }> {
  try {
    return { mode: "live", grid: await fetchGrid(new URL("api/grid", document.baseURI)) }
  } catch {
    return { mode: "prerecorded", grid: await fetchGrid(new URL(gridUrl, document.baseURI)) }
  }
}

const extendedUrl = () => new URL("api/grid/extended", document.baseURI)

/** Matrice élargie : servie par le moteur local seulement ; absente de la démo publiée. */
export const extendedAvailable = () => fetch(extendedUrl(), { method: "HEAD" })
  .then((r) => r.ok && (r.headers.get("content-type") ?? "").includes("json"), () => false)
export const loadExtendedGrid = async (): Promise<{ mode: GridMode; grid: GridResponse }> => ({ mode: "live", grid: await fetchGrid(extendedUrl()) })

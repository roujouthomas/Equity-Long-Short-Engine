// Libellés français des valeurs renvoyées par l’API et les CSV. Une valeur inconnue est affichée telle quelle :
// un critère ajouté au moteur apparaît donc sans modifier le front.
import type { GridWeights } from "./types.ts"

export const PILLAR_LABELS: Record<string, string> = {
  lowRisk: "Faible risque", dividendYield: "Rendement du dividende", momentum: "Momentum",
}
export const pillarLabel = (key: string) => PILLAR_LABELS[key] ?? key

/** « 25 / 30 / 45 % », dans l’ordre des piliers de l’API. */
export const weightsLabel = (weights: GridWeights) => `${Object.values(weights).join(" / ")} %`
/** « faible risque / rendement du dividende / momentum ». */
export const pillarNames = (weights: GridWeights) => Object.keys(weights).map((key) => pillarLabel(key).toLowerCase()).join(" / ")

const SECTORS: Record<string, string> = {
  "Basic Materials": "Matériaux", "Communication Services": "Communication", "Consumer Cyclical": "Consommation cyclique",
  "Consumer Defensive": "Consommation de base", "Energy": "Énergie", "Financial Services": "Finance", "Healthcare": "Santé",
  "Industrials": "Industrie", "Real Estate": "Immobilier", "Technology": "Technologie", "Utilities": "Services aux collectivités",
}
export const sectorLabel = (sector: string | null) => sector === null ? "Non classé" : SECTORS[sector] ?? sector

const french = new Intl.DisplayNames("fr-FR", { type: "region" })
let englishToFrench: Map<string, string> | undefined

/** Pays en français, depuis un code ISO (« FR ») ou un nom anglais (« France »). */
export function countryLabel(country: string | null) {
  if (!country) return "Non classé"
  if (/^[A-Z]{2}$/.test(country)) return french.of(country) ?? country
  if (!englishToFrench) {
    const english = new Intl.DisplayNames("en-GB", { type: "region", fallback: "none" })
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]
    englishToFrench = new Map(letters.flatMap((a) => letters.flatMap((b) => {
      const name = english.of(a + b)
      return name ? [[name, french.of(a + b)!] as [string, string]] : []
    })))
  }
  return englishToFrench.get(country) ?? country
}

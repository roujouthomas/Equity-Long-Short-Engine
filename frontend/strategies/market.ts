// Série de comparaison d’une stratégie : indice maison (mêmes titres, même biais du survivant), sinon l’ETF, sinon l’indice de prix.
import type { SeriesResponse } from "../types.ts"

export function marketOf(s: SeriesResponse): { returns: number[]; label: string; detail: string } {
  if (s.benchmark) return { returns: s.benchmark, label: "Indice maison", detail: "titres actuels du STOXX 600, capitalisation reconstituée depuis 2010" }
  if (s.stoxx600Tr) return { returns: s.stoxx600Tr, label: "STOXX 600", detail: "dividendes réinvestis, ETF" }
  return { returns: s.stoxx600, label: "STOXX 600", detail: "indice de prix, hors dividendes" }
}

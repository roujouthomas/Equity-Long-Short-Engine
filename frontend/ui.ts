// Formats français et petits blocs HTML partagés par les pages du projet long/short.
import { escape } from "./format.ts"
import type { ApiEnvelope } from "./types.ts"

export type Digits = 0 | 1 | 2
const decimal = (digits: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const fmt = [decimal(0), decimal(1), decimal(2)] as const
const minus = (text: string) => text.replace("-", "−")

export const num = (value: number, digits: Digits = 2, signed = false) =>
  Number.isFinite(value) ? `${signed && value > 0 ? "+" : ""}${minus(fmt[digits].format(value))}` : "—"
/** Décimal → texte en % (0,123 → « 12,3 % »). */
export const pct = (value: number, digits: Digits = 1, signed = false) =>
  Number.isFinite(value) ? `${num(value * 100, digits, signed)} %` : "—"
/** Sans décimale inutile : 4 → « 4 », 7,5 → « 7,5 ». */
export const short = (value: number) => num(value, Number.isInteger(value) ? 0 : 1)
export const tone = (value: number) => value > 0 ? "up" : value < 0 ? "down" : ""

const dayFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" })
export const day = (iso: string) => Number.isFinite(Date.parse(iso)) ? dayFormat.format(new Date(iso)) : iso

/** Classe de couleur d’une stratégie : elle suit la stratégie partout, jamais son rang. */
export const strategyTone = (id: string) => id === "B" ? "s-b" : "s-a"

/** Unités et provenance, repliées sous chaque graphique (AGENTS.md : les indiquer dans les résultats). */
export function provenance(source: ApiEnvelope["source"], units: string, demo: boolean) {
  return `<details class="provenance"><summary>Unités et source${demo ? ' <span class="demo-tag">données de démonstration</span>' : ""}</summary>
    <p><b>Unités</b> ${units}</p>
    <p><b>Données</b> ${escape(source.provider)}, extraites le ${escape(day(source.extractedOn))}</p>
    <p><b>Moteur</b> ${escape(source.engine)}</p></details>`
}

export type LegendItem = { label: string; tone: string; dashed?: boolean; marker?: boolean; note?: string }
export const legend = (items: LegendItem[]) => `<ul class="legend">${items.map((s) =>
  `<li><i class="key ${s.tone}${s.dashed ? " dashed" : ""}${s.marker ? " diamond" : ""}" aria-hidden="true"></i>${escape(s.label)}${s.note ? ` <span class="muted">${escape(s.note)}</span>` : ""}</li>`).join("")}</ul>`

export type Stat = { name: string; value: string; detail?: string; tone?: string }
/** Chiffres clés ; `name`, `value` et `detail` sont du HTML déjà échappé. */
export const stats = (items: Stat[]) => items.map((s) =>
  `<div class="metric${s.tone ? ` ${s.tone}` : ""}"><dt>${s.name}</dt><dd>${s.value}</dd>${s.detail ? `<dd class="metric-detail">${s.detail}</dd>` : ""}</div>`).join("")

export const pageHeading = (title: string, subtitle: string, actions = "") =>
  `<div class="heading"><div><h1>${title}</h1><p>${subtitle}</p></div>${actions}</div>`

export const skeleton = (message: string) =>
  `<div class="loading" role="status"><p>${message}</p><i></i><i></i><i></i></div>`

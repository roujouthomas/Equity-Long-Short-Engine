// Graphiques SVG faits main (pas de dépendance) : courbes (échelle linéaire ou log) et barres groupées.
import { escape } from "../format.ts"
import { linearTicks, logTicks } from "./calc.ts"

export type LineSeries = {
  label: string
  /** Une valeur par mois de `months` ; null = pas de point. */
  values: (number | null)[]
  /** Classe CSS de couleur (série) : s-a, s-b, s-index, s-universe. */
  tone: string
  dashed?: boolean
  /** Nom court écrit au bout de la courbe. */
  end?: string
}

export type LineChartOptions = {
  width: number
  height: number
  months: string[]
  series: LineSeries[]
  log?: boolean
  /** Bande horizontale (ex. cible de bêta ±0,10). */
  band?: [number, number]
  domain?: [number, number]
  zero?: boolean
  /** Index d’un mois à repérer par une ligne verticale (mois choisi). */
  marker?: number
  format: (value: number) => string
  label: string
  /** Remplit l’aire entre les courbes pleines et zéro (pertes). */
  area?: boolean
}

const margin = { top: 12, right: 14, bottom: 26, left: 50 }

function yearTicks(months: string[], plotWidth: number) {
  const years = [...new Set(months.map((m) => m.slice(0, 4)))]
  const every = plotWidth < 340 ? 4 : plotWidth < 640 ? 2 : 1
  return years
    .map((year) => ({ year, index: months.indexOf(`${year}-01`) }))
    .filter(({ year, index }) => index >= 0 && Number(year) % every === 0)
}

const path = (points: ([number, number] | null)[]) => {
  let d = ""
  let pen = false
  for (const point of points) {
    if (!point) { pen = false; continue }
    d += `${pen ? "L" : "M"}${point[0].toFixed(1)},${point[1].toFixed(1)}`
    pen = true
  }
  return d
}

export function lineChart(o: LineChartOptions): string {
  const right = o.series.some((s) => s.end) ? 14 + 7 * Math.max(...o.series.map((s) => s.end?.length ?? 0)) : margin.right
  const plotW = Math.max(60, o.width - margin.left - right)
  const plotH = o.height - margin.top - margin.bottom
  const all = o.series.flatMap((s) => s.values.filter((v): v is number => v !== null && Number.isFinite(v)))
  let [min, max] = [Math.min(...all), Math.max(...all)]
  if (o.domain) { min = Math.min(min, o.domain[0]); max = Math.max(max, o.domain[1]) }
  if (o.band) { min = Math.min(min, o.band[0]); max = Math.max(max, o.band[1]) }
  if (o.zero) { min = Math.min(min, 0); max = Math.max(max, 0) }
  const ticks = o.log ? logTicks(min, max) : linearTicks(min, max)
  if (!o.log) { min = Math.min(min, ticks[0]!); max = Math.max(max, ticks.at(-1)!) }
  const scale = o.log ? Math.log : (v: number) => v
  const lo = scale(min), hi = scale(max)
  const y = (v: number) => margin.top + plotH - (scale(v) - lo) / (hi - lo || 1) * plotH
  const n = o.months.length
  const x = (i: number) => margin.left + i / Math.max(1, n - 1) * plotW

  const grid = ticks.map((t) => `<line class="grid" x1="${margin.left}" x2="${margin.left + plotW}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>
    <text class="tick" x="${margin.left - 6}" y="${y(t).toFixed(1)}" text-anchor="end" dominant-baseline="middle">${escape(o.format(t))}</text>`).join("")
  const xTicks = yearTicks(o.months, plotW).map(({ year, index }) =>
    `<line class="grid faint" x1="${x(index).toFixed(1)}" x2="${x(index).toFixed(1)}" y1="${margin.top}" y2="${margin.top + plotH}"/>
    <text class="tick" x="${x(index).toFixed(1)}" y="${margin.top + plotH + 17}" text-anchor="middle">${year}</text>`).join("")
  const band = o.band ? `<rect class="band" x="${margin.left}" width="${plotW}" y="${y(o.band[1]).toFixed(1)}" height="${(y(o.band[0]) - y(o.band[1])).toFixed(1)}"/>` : ""
  const zero = o.zero && !o.log ? `<line class="axis" x1="${margin.left}" x2="${margin.left + plotW}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>` : ""
  const mark = o.marker === undefined || o.marker < 0 || o.marker >= n ? ""
    : `<line class="month-mark" x1="${x(o.marker).toFixed(1)}" x2="${x(o.marker).toFixed(1)}" y1="${margin.top}" y2="${margin.top + plotH}"/>`
  const lines = o.series.map((s) => {
    const points = s.values.map((v, i): [number, number] | null => v === null || !Number.isFinite(v) ? null : [x(i), y(v)])
    const fill = o.area && !s.dashed ? `<path class="area ${s.tone}" d="${path(points)}L${x(n - 1).toFixed(1)},${y(0).toFixed(1)}L${x(0).toFixed(1)},${y(0).toFixed(1)}Z"/>` : ""
    return `${fill}<path class="line ${s.tone}${s.dashed ? " dashed" : ""}" d="${path(points)}"/>`
  }).join("")
  // Étiquettes en bout de courbe, écartées d’au moins une ligne de texte.
  const ends = o.series.flatMap((s) => {
    const last = s.values.at(-1)
    return s.end && last != null && Number.isFinite(last) ? [{ text: s.end, tone: s.tone, y: y(last), at: y(last) }] : []
  }).sort((a, b) => a.y - b.y)
  ends.forEach((e, i) => { if (i) e.at = Math.max(e.at, ends[i - 1]!.at + 15) })
  const overflow = ends.length ? Math.max(0, ends.at(-1)!.at - (margin.top + plotH)) : 0
  const endLabels = ends.map((e) => `<circle class="end ${e.tone}" cx="${x(n - 1).toFixed(1)}" cy="${e.y.toFixed(1)}" r="4"/>
    <text class="end-label" x="${(x(n - 1) + 9).toFixed(1)}" y="${(e.at - overflow).toFixed(1)}" dominant-baseline="middle">${escape(e.text)}</text>`).join("")

  return `<svg class="chart" viewBox="0 0 ${o.width} ${o.height}" width="${o.width}" height="${o.height}" role="img" tabindex="0" aria-label="${escape(o.label)}"
    data-left="${margin.left}" data-plot-width="${plotW}" data-top="${margin.top}" data-plot-height="${plotH}">
    ${band}${grid}${xTicks}${zero}${mark}${lines}${endLabels}
    <line class="cursor" x1="0" x2="0" y1="${margin.top}" y2="${margin.top + plotH}" visibility="hidden"/>
    <rect class="hit" x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}"/>
  </svg>`
}

const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" })
export const monthName = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`))

/** Lecture au survol, au doigt ou aux flèches du clavier : ligne verticale et infobulle du mois le plus proche. */
export function attachReadout(figure: HTMLElement, months: string[], series: LineSeries[], format: (v: number) => string) {
  const svg = figure.querySelector<SVGSVGElement>("svg.chart")
  if (!svg) return
  const left = Number(svg.dataset.left), plotW = Number(svg.dataset.plotWidth)
  const cursor = svg.querySelector<SVGLineElement>(".cursor")!
  const last = months.length - 1
  const frame = document.createElement("div")
  frame.className = "chart-frame"
  svg.replaceWith(frame)
  const tip = document.createElement("div")
  tip.className = "tooltip"
  tip.setAttribute("role", "status")
  tip.hidden = true
  frame.append(svg, tip)
  let index = last
  const show = (i: number) => {
    index = Math.min(last, Math.max(0, i))
    const cx = left + index / Math.max(1, last) * plotW
    cursor.setAttribute("x1", String(cx))
    cursor.setAttribute("x2", String(cx))
    cursor.setAttribute("visibility", "visible")
    tip.innerHTML = `<strong>${escape(monthName(months[index]!))}</strong>` + series.map((s) => {
      const v = s.values[index]
      return `<span><i class="key ${s.tone}${s.dashed ? " dashed" : ""}" aria-hidden="true"></i><b>${v == null ? "—" : escape(format(v))}</b> ${escape(s.label)}</span>`
    }).join("")
    tip.hidden = false
    const px = cx * (svg.getBoundingClientRect().width / svg.viewBox.baseVal.width)
    const room = frame.clientWidth - tip.offsetWidth
    tip.style.left = `${Math.max(0, Math.min(room, px + 14 + tip.offsetWidth > frame.clientWidth ? px - 14 - tip.offsetWidth : px + 14))}px`
  }
  const hide = () => { cursor.setAttribute("visibility", "hidden"); tip.hidden = true }
  const point = (event: Event) => {
    const box = svg.getBoundingClientRect()
    const px = ((event as PointerEvent).clientX - box.left) * (svg.viewBox.baseVal.width / box.width)
    show(Math.round((px - left) / plotW * last))
  }
  const hit = svg.querySelector(".hit")!
  hit.addEventListener("pointermove", point)
  hit.addEventListener("pointerdown", point)
  hit.addEventListener("pointerleave", hide)
  svg.addEventListener("blur", hide)
  svg.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
    if (!step) return
    event.preventDefault()
    show(tip.hidden ? index : index + step)
  })
}

export type BarGroup = { year: number; bars: { tone: string; label: string; value: number }[]; markers: { tone: string; label: string; value: number }[] }

export function barChart(o: { width: number; height: number; groups: BarGroup[]; format: (v: number) => string; label: string }): string {
  const plotW = Math.max(60, o.width - margin.left - margin.right)
  const plotH = o.height - margin.top - margin.bottom
  const values = o.groups.flatMap((g) => [...g.bars, ...g.markers].map((b) => b.value))
  const ticks = linearTicks(Math.min(0, ...values), Math.max(0, ...values))
  const min = ticks[0]!, max = ticks.at(-1)!
  const y = (v: number) => margin.top + plotH - (v - min) / (max - min || 1) * plotH
  const slot = plotW / o.groups.length
  const every = slot < 22 ? 2 : 1
  const grid = ticks.map((t) => `<line class="grid" x1="${margin.left}" x2="${margin.left + plotW}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/>
    <text class="tick" x="${margin.left - 6}" y="${y(t).toFixed(1)}" text-anchor="end" dominant-baseline="middle">${escape(o.format(t))}</text>`).join("")
  const groups = o.groups.map((g, gi) => {
    const cx = margin.left + slot * (gi + 0.5)
    const barW = Math.min(18, slot * 0.7 / Math.max(1, g.bars.length))
    const bars = g.bars.map((b, bi) => {
      const bx = cx - barW * g.bars.length / 2 + bi * barW
      const top = Math.min(y(b.value), y(0))
      return `<rect class="bar ${b.tone}" x="${bx.toFixed(1)}" y="${top.toFixed(1)}" width="${(barW - 1).toFixed(1)}" height="${Math.max(0.5, Math.abs(y(b.value) - y(0))).toFixed(1)}"><title>${g.year} · ${escape(b.label)} : ${escape(o.format(b.value))}</title></rect>`
    }).join("")
    const markers = g.markers.map((m) => {
      const my = y(m.value), r = 3.6
      return `<path class="marker ${m.tone}" d="M${cx},${(my - r).toFixed(1)}L${cx + r},${my.toFixed(1)}L${cx},${(my + r).toFixed(1)}L${cx - r},${my.toFixed(1)}Z"><title>${g.year} · ${escape(m.label)} : ${escape(o.format(m.value))}</title></path>`
    }).join("")
    const label = gi % every === 0 ? `<text class="tick" x="${cx.toFixed(1)}" y="${margin.top + plotH + 17}" text-anchor="middle">${every > 1 || slot < 34 ? `’${String(g.year).slice(2)}` : g.year}</text>` : ""
    return bars + markers + label
  }).join("")
  return `<svg class="chart" viewBox="0 0 ${o.width} ${o.height}" width="${o.width}" height="${o.height}" role="img" aria-label="${escape(o.label)}">
    ${grid}<line class="axis" x1="${margin.left}" x2="${margin.left + plotW}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>${groups}
  </svg>`
}

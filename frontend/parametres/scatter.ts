// Nuage Sharpe contre max drawdown des candidats, dessiné sur un canvas (des dizaines de milliers de points : trop pour du SVG).
import { linearTicks } from "../strategies/calc.ts"

export type ScatterPoint = { row: number; x: number; y: number; layer: "out" | "ok" | "family" }
export type ScatterMark = { row: number; x: number; y: number; tone: "a" | "b" | "selected"; label: string }

export type ScatterOptions = {
  width: number
  height: number
  points: ScatterPoint[]
  marks: ScatterMark[]
  xLabel: (v: number) => string
  yLabel: (v: number) => string
}

const margin = { top: 10, right: 14, bottom: 34, left: 46 }

export type ScatterHandle = { nearest: (clientX: number, clientY: number) => number | null }

export function drawScatter(canvas: HTMLCanvasElement, o: ScatterOptions): ScatterHandle {
  const ratio = window.devicePixelRatio || 1
  canvas.width = Math.round(o.width * ratio)
  canvas.height = Math.round(o.height * ratio)
  canvas.style.width = `${o.width}px`
  canvas.style.height = `${o.height}px`
  const ctx = canvas.getContext("2d")!
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, o.width, o.height)

  const css = getComputedStyle(canvas)
  const color = (name: string) => css.getPropertyValue(name).trim() || "#888"
  const all = [...o.points, ...o.marks]
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y)
  const xt = linearTicks(Math.min(0, ...xs), Math.max(...xs)), yt = linearTicks(Math.min(...ys), Math.max(...ys))
  const [x0, x1, y0, y1] = [xt[0]!, xt.at(-1)!, yt[0]!, yt.at(-1)!]
  const plotW = o.width - margin.left - margin.right, plotH = o.height - margin.top - margin.bottom
  const sx = (v: number) => margin.left + ((v - x0) / (x1 - x0 || 1)) * plotW
  const sy = (v: number) => margin.top + (1 - (v - y0) / (y1 - y0 || 1)) * plotH

  ctx.font = `12px ${color("--sans")}`
  ctx.lineWidth = 1
  ctx.strokeStyle = color("--rule")
  ctx.fillStyle = color("--muted")
  ctx.textAlign = "right"; ctx.textBaseline = "middle"
  for (const t of yt) { ctx.beginPath(); ctx.moveTo(margin.left, sy(t)); ctx.lineTo(o.width - margin.right, sy(t)); ctx.stroke(); ctx.fillText(o.yLabel(t), margin.left - 6, sy(t)) }
  ctx.textAlign = "center"; ctx.textBaseline = "top"
  for (const t of xt) { ctx.beginPath(); ctx.moveTo(sx(t), margin.top); ctx.lineTo(sx(t), margin.top + plotH); ctx.stroke(); ctx.fillText(o.xLabel(t), sx(t), margin.top + plotH + 6) }

  const dot = (p: { x: number; y: number }, r: number) => { ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), r, 0, Math.PI * 2); ctx.fill() }
  const layers: [ScatterPoint["layer"], string, number, number][] = [["out", "--comparison", 0.12, 1.4], ["ok", "--comparison", 0.35, 1.6], ["family", "--accent", 0.9, 2.4]]
  for (const [layer, tone, alpha, r] of layers) {
    ctx.fillStyle = color(tone); ctx.globalAlpha = alpha
    // Des carrés pour les nuages denses : même rendu à cette taille, bien plus rapides que des arcs.
    if (layer === "family") { for (const p of o.points) if (p.layer === layer) dot(p, r) }
    else for (const p of o.points) if (p.layer === layer) ctx.fillRect(sx(p.x) - r, sy(p.y) - r, 2 * r, 2 * r)
  }
  ctx.globalAlpha = 1
  const markTone = { a: "--series-a", b: "--series-b", selected: "--text" }
  const labels: { x: number; y: number; w: number }[] = []
  for (const m of o.marks) {
    ctx.strokeStyle = color(markTone[m.tone]); ctx.lineWidth = m.tone === "selected" ? 2 : 2.5
    ctx.beginPath(); ctx.arc(sx(m.x), sy(m.y), m.tone === "selected" ? 9 : 6, 0, Math.PI * 2); ctx.stroke()
    if (m.tone !== "selected") {
      ctx.fillStyle = color(markTone[m.tone]); ctx.font = `600 14px ${color("--sans")}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom"
      // Première place libre : à droite au-dessus, à droite en dessous, à gauche au-dessus, à gauche en dessous.
      const w = ctx.measureText(m.label).width, left = sx(m.x) - 8 - w, right = sx(m.x) + 8, top = sy(m.y) - 4, low = sy(m.y) + 22
      const places = [[right, top], [right, low], [left, top], [left, low]] as const
      const free = places.find(([x, y]) => x >= margin.left && x + w <= o.width && labels.every((l) => x + w < l.x || l.x + l.w < x || Math.abs(y - l.y) > 16)) ?? places[0]
      labels.push({ x: free[0], y: free[1], w })
      // Liseré couleur du fond : lisible par-dessus le nuage.
      ctx.strokeStyle = color("--canvas"); ctx.lineWidth = 4; ctx.lineJoin = "round"
      ctx.strokeText(m.label, free[0], free[1])
      ctx.fillText(m.label, free[0], free[1])
    }
  }

  return {
    nearest(clientX, clientY) {
      const box = canvas.getBoundingClientRect()
      const px = clientX - box.left, py = clientY - box.top
      let best: number | null = null, dist = 10 * 10
      for (const p of o.points) {
        const d = (sx(p.x) - px) ** 2 + (sy(p.y) - py) ** 2
        if (d < dist) { dist = d; best = p.row }
      }
      return best
    },
  }
}

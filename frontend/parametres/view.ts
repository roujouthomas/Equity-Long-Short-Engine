// Onglet « Paramètres » : le PM règle les paramètres de son client et choisit un candidat dans la grille du moteur.
// Formulaire (poids des piliers, mesures, pondération, détention, vol cible, frais), nuage Sharpe / drawdown,
// carte de chaleur des poids, robustesse et Sharpe en validation glissante à côté du Sharpe en échantillon.
import { escape } from "../format.ts"
import { getSelection, setSelection } from "../selection.ts"
import type { GridResponse, GridStructure, StrategyId } from "../types.ts"
import { loadGrid, type GridMode } from "./api.ts"
import {
  availableAtCap, betaOk, capOptions, choiceOf, exactStats, heatmap, indexGrid, neighbours, options, rank, returnAtSpread, rowOf, sharpeAtSpread, statsOf,
  strategyOf, structureIndex, weightBounds, weightsIndex, weightsLabel,
} from "./grid.ts"
import { drawScatter, type ScatterHandle, type ScatterMark, type ScatterPoint } from "./scatter.ts"

const decimal = (digits: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const fmt = { 0: decimal(0), 1: decimal(1), 2: decimal(2) }
const minus = (text: string) => text.replace("-", "−")
const pct = (v: number, d: 0 | 1 = 1) => Number.isFinite(v) ? `${minus(fmt[d].format(v * 100))} %` : "—"
const num = (v: number, d: 0 | 1 | 2 = 2) => Number.isFinite(v) ? minus(fmt[d].format(v)) : "—"
const int = new Intl.NumberFormat("fr-FR")

const VOL_LABELS: Record<string, string> = {
  "bêta": "bêta sur 1 an", "1y": "volatilité 1 an", "126d": "volatilité 6 mois", "60d+1y": "volatilité 3 mois + 1 an",
  "1y+bêta": "volatilité 1 an + bêta", "baissière": "volatilité baissière", "base": "volatilité 30 j + 1 an (départ)",
}
const MOM_LABELS: Record<string, string> = {
  "12-1": "12 mois hors dernier mois", "12-1 & retour 1m": "12-1, corrigé du retour 1 mois", "3m": "3 mois", "6m": "6 mois",
  "6m+12-1": "6 mois + 12-1", "base": "15 j + 3 mois (départ)",
}
const WEIGHTING_LABELS: Record<string, string> = { equal: "égale", invvol: "inverse de la volatilité" }
const labelOf = (map: Record<string, string>, value: string) => map[value] ? `${map[value]} (${value})` : value

type FormState = GridStructure & { lowRisk: number; dividendYield: number; riskReduction: number; spreadBps: number; capPct: number }

let teardown: (() => void) | undefined
let data: ReturnType<typeof loadGrid> | undefined

export function renderParametres(content: HTMLElement) {
  teardown?.()
  content.setAttribute("aria-busy", "true")
  content.innerHTML = '<p role="status">Chargement de la grille des candidats…</p>'
  data ??= loadGrid()
  void data.then(({ mode, grid }) => {
    if (!content.isConnected || location.hash.slice(1) !== "parametres") return
    mount(content, grid, mode)
  }).catch((error: unknown) => {
    data = undefined
    content.innerHTML = `<h1>Grille indisponible</h1><p role="alert">${escape(error instanceof Error ? error.message : String(error))}</p>`
  }).finally(() => content.setAttribute("aria-busy", "false"))
}

function select(id: string, label: string, values: (string | number)[], current: string | number, text: (v: string | number) => string) {
  return `<label class="control"><span>${label}</span><select id="${id}">${values.map((v) =>
    `<option value="${escape(String(v))}" ${v === current ? "selected" : ""}>${escape(text(v))}</option>`).join("")}</select></label>`
}

function mount(content: HTMLElement, grid: GridResponse, mode: GridMode) {
  const index = indexGrid(grid)
  const bounds = weightBounds(grid)
  const ref = grid.rules.spreadBps
  const n = grid.candidates.sharpe.length
  const perRule = grid.dimensions.structures.length * grid.dimensions.weights.length

  // État initial : candidat déjà choisi s’il existe, sinon A.
  const previous = getSelection()
  const startRow = previous && previous.row < n ? previous.row : grid.selected.A
  const start = choiceOf(grid, startRow)
  const s0 = grid.dimensions.structures[start.structure]!, w0 = grid.dimensions.weights[start.weights]!
  const state: FormState = { ...s0, lowRisk: w0.lowRisk, dividendYield: w0.dividendYield, riskReduction: start.riskReduction, spreadBps: previous?.spreadBps ?? ref,
    capPct: previous?.capPct ?? grid.rules.maxWeightPct }
  const caps = capOptions(grid)
  if (!caps.includes(state.capPct)) state.capPct = grid.rules.maxWeightPct
  let row: number | null = startRow

  const src = grid.source
  content.innerHTML = `
    <div class="heading"><div><h1>Paramètres</h1>
      <p>${int.format(perRule)} combinaisons × ${grid.dimensions.riskReductions.length} règles de réduction du risque = ${int.format(n)} candidats · ${escape(grid.period.start)} → ${escape(grid.period.end)} · en échantillon</p></div></div>
    ${mode === "prerecorded" ? `<p class="notice" role="note"><strong>Grille préenregistrée.</strong> L’API du moteur ne répond pas : export du notebook (<code>long_short_stoxx600/resultats/grille_v3.json</code>, produit par <code>export_grille_v3.py</code>).</p>` : ""}
    <p class="notice" role="note"><strong>Grille du notebook v3.</strong> A et B y désignent les stratégies en service jusqu’au 23 décembre 2026. Celles qui les remplacent, dans l’onglet Stratégies, ont des critères absents de cette grille.</p>
    <div class="strategy-layout">
      <div class="strategy-main">
        <section class="panel" aria-labelledby="form-title">
          <header class="panel-header panel-heading"><h2 id="form-title">Réglages du client</h2>
            <div class="segments" role="group" aria-label="Charger une stratégie retenue">
              <button type="button" data-load="A">Charger A</button><button type="button" data-load="B">Charger B</button></div></header>
          <form class="param-form" novalidate>
            <fieldset class="pillars"><legend>Poids des piliers <span class="unit">%, somme 100</span></legend>
              <label class="control"><span>Faible risque <output id="lowRisk-out"></output></span>
                <input id="lowRisk" type="range" min="${bounds.min}" max="${bounds.max}" step="${bounds.step}" value="${state.lowRisk}"></label>
              <label class="control"><span>Rendement du dividende <output id="dividendYield-out"></output></span>
                <input id="dividendYield" type="range" min="${bounds.min}" max="${bounds.max}" step="${bounds.step}" value="${state.dividendYield}"></label>
              <p class="control"><span>Momentum (le reste) <output id="momentum-out"></output></span></p>
              <p id="weights-error" class="field-error" role="alert" hidden></p>
            </fieldset>
            <div class="controls">
              ${select("volDefinition", "Mesure du faible risque", options(grid, "volDefinition"), state.volDefinition, (v) => labelOf(VOL_LABELS, String(v)))}
              ${select("momentumDefinition", "Mesure du momentum", options(grid, "momentumDefinition"), state.momentumDefinition, (v) => labelOf(MOM_LABELS, String(v)))}
              ${select("weighting", "Pondération dans une jambe", options(grid, "weighting"), state.weighting, (v) => WEIGHTING_LABELS[String(v)] ?? String(v))}
              ${select("minHoldMonths", "Détention minimale", options(grid, "minHoldMonths"), state.minHoldMonths, (v) => Number(v) ? `${v} mois` : "aucune")}
              ${state.shortCapPct === undefined ? "" : select("shortCapPct", "Plafond par titre de la jambe short", options(grid, "shortCapPct").filter((v): v is number => v !== undefined), state.shortCapPct, (v) => `${v} %`)}
              ${select("riskReduction", "Réduction du risque", grid.dimensions.riskReductions.map((_, i) => i), state.riskReduction, (v) => grid.dimensions.riskReductions[Number(v)]!)}
              <label class="control"><span>Spread bid-ask <output id="spread-out"></output></span>
                <input id="spreadBps" type="range" min="0" max="10" step="0.5" value="${state.spreadBps}">
                <span class="range-ends" aria-hidden="true"><span>0 bp</span><span>10 bps</span></span></label>
              ${select("capPct", "Plafond par titre", caps, state.capPct, (v) => `${num(Number(v), Number(v) % 1 ? 1 : 0)} %${Number(v) === grid.rules.maxWeightPct ? " (grille et fiche)" : " (A et B seulement)"}`)}
              <p class="control"><span>Jambes</span><b>${grid.rules.longCount} longs / ${grid.rules.shortCount} shorts <span class="muted">figé</span></b></p>
            </div>
          </form>
        </section>

        <dl class="metrics" id="cand-metrics" aria-live="polite"></dl>
        <div id="cand-warnings"></div>

        <section class="panel" aria-labelledby="robust-title">
          <header class="panel-header panel-heading"><h2 id="robust-title">Robustesse du candidat</h2><span class="unit">Sharpe sans unité, excès sur ESTER</span></header>
          <div id="robust"></div>
        </section>

        <div class="chart-grid grid-pair">
          <figure class="panel chart-panel" id="scatter-figure">
            <header class="panel-header"><h2>Sharpe et max drawdown des candidats</h2><p class="unit" id="scatter-unit"></p></header>
            <ul class="legend">
              <li><i class="dot faint" aria-hidden="true"></i>bêta hors tolérance</li>
              <li><i class="dot ok" aria-hidden="true"></i>bêta dans ±${num(grid.rules.betaTolerance)}</li>
              <li><i class="dot family" aria-hidden="true"></i>même structure que le candidat</li>
              <li><i class="ring s-a" aria-hidden="true"></i>A</li><li><i class="ring s-b" aria-hidden="true"></i>B</li><li><i class="ring sel" aria-hidden="true"></i>candidat</li>
            </ul>
            <p class="readout" id="scatter-readout">Cliquez un point pour choisir ce candidat.</p>
            <canvas class="scatter" role="img"></canvas>
            <figcaption class="provenance"><span><b>Unités</b> max drawdown en % (valeur absolue), Sharpe annualisé en excès d’ESTER, au spread choisi</span>
              <span><b>Moteur</b> ${escape(src.engine)}</span></figcaption>
          </figure>
          <figure class="panel chart-panel" id="heat-figure">
            <header class="panel-header"><h2>Sharpe selon les poids des piliers</h2><p class="unit">faible risque en ligne, dividende en colonne, momentum = le reste</p></header>
            <div id="heat"></div>
            <figcaption class="provenance"><span><b>Unités</b> Sharpe annualisé au spread choisi ; poids en %</span><span>Cliquez une case pour choisir ces poids.</span></figcaption>
          </figure>
        </div>

        <section class="panel use-panel" aria-labelledby="use-title">
          <header class="panel-header panel-heading"><h2 id="use-title">Utiliser ce candidat</h2></header>
          <p class="small">Clé : <code id="cand-key"></code></p>
          <p class="muted small">Le candidat choisi est enregistré pour les autres onglets ; l’onglet Stratégies le rappelle et l’onglet <a href="#portefeuille/choisi">Portefeuille</a> montre ses positions mois par mois.</p>
          <div class="use-row"><button type="button" id="use" class="primary">Choisir ce candidat</button><span id="use-status" role="status"></span></div>
        </section>
      </div>
      <aside class="limits" aria-labelledby="limits-title">
        <details open class="limits-box"><summary><h2 id="limits-title">À lire avant de choisir</h2></summary>
          <ul>
            <li><strong>Tous ces chiffres sont en échantillon.</strong> Les ${int.format(n)} candidats sont évalués sur l’historique qui sert aussi à les choisir : le meilleur Sharpe de la grille est optimiste par construction.</li>
            <li><strong>Validation glissante.</strong> En re-choisissant les paramètres chaque année avec le seul passé, le Sharpe tombe à ${num(grid.walkForward.A.sharpe)} (A) et ${num(grid.walkForward.B.sharpe)} (B), contre ${num(grid.walkForward.A.inSampleSharpeSameMonths)} et ${num(grid.walkForward.B.inSampleSharpeSameMonths)} en échantillon sur les mêmes ${grid.walkForward.A.months} mois. Elle n’est calculée que pour A et B.</li>
            <li><strong>Préférez un plateau à un pic.</strong> Un bon candidat garde un Sharpe proche quand on bouge un poids de ${bounds.step} points (voisins) et sur les deux moitiés de la période.</li>
            <li><strong>Biais du survivant.</strong> L’univers est la composition actuelle du STOXX 600.</li>
            <li><strong>Deux moteurs.</strong> La grille est en approximation mensuelle, au plafond de ${num(grid.rules.maxWeightPct, 0)} % : A et B y ont un Sharpe de ${num(grid.candidates.sharpe[grid.selected.A]!)} et ${num(grid.candidates.sharpe[grid.selected.B]!)}. Pour A et B, l’onglet affiche le moteur quotidien exact de la fiche (${grid.dailyExact ? `${num(grid.dailyExact.stats.A[grid.dailyExact.capsPct.indexOf(grid.dailyExact.referenceCapPct)]?.sharpe ?? NaN)} et ${num(grid.dailyExact.stats.B[grid.dailyExact.capsPct.indexOf(grid.dailyExact.referenceCapPct)]?.sharpe ?? NaN)}` : "voir la fiche"}), seul calculé pour les autres plafonds.</li>
          </ul>
        </details>
      </aside>
    </div>`

  const $ = <T extends HTMLElement>(sel: string) => content.querySelector<T>(sel)!
  const canvas = $<HTMLCanvasElement>("canvas.scatter")
  const scatterFigure = $("#scatter-figure")
  let scatter: ScatterHandle | undefined

  const adj = (r: number) => sharpeAtSpread(grid.candidates.sharpe[r]!, grid.candidates.volatility[r]!, grid.candidates.turnover[r]!, ref, state.spreadBps)
  const structureOfState = () => structureIndex(grid, state)

  function resolve() {
    const s = structureOfState()
    const w = weightsIndex(grid, state.lowRisk, state.dividendYield)
    const error = $("#weights-error")
    const momentum = 100 - state.lowRisk - state.dividendYield
    if (w < 0) {
      error.hidden = false
      error.textContent = `Momentum à ${momentum} % : chaque poids doit rester entre ${bounds.min} et ${bounds.max} %. Ajustez les deux curseurs.`
    } else error.hidden = true
    row = s >= 0 && w >= 0 ? rowOf(index, { structure: s, weights: w, riskReduction: state.riskReduction }) ?? null : null
  }

  function drawOutputs() {
    $("#lowRisk-out").textContent = `${state.lowRisk} %`
    $("#dividendYield-out").textContent = `${state.dividendYield} %`
    $("#momentum-out").textContent = `${100 - state.lowRisk - state.dividendYield} %`
    $("#spread-out").textContent = `${num(state.spreadBps, 1).replace(",0", "")} bps${state.spreadBps === ref ? " (référence)" : ""}`
  }

  function drawMetrics() {
    const box = $("#cand-metrics")
    if (row === null) { box.innerHTML = '<div class="metric"><dt>Candidat</dt><dd>—</dd><dd class="metric-detail">combinaison hors de la grille</dd></div>'; return }
    const id = strategyOf(grid, row)
    const wf = id ? grid.walkForward[id] : null
    const ex = exactStats(grid, row, state.capPct)
    if (!ex && !availableAtCap(grid, row, state.capPct)) {
      box.innerHTML = `<div class="metric"><dt>Candidat</dt><dd>—</dd><dd class="metric-detail">plafond de ${num(state.capPct, 1).replace(",0", "")} % calculé pour A et B seulement</dd></div>`
      return
    }
    const st = ex ?? statsOf(grid, row)
    const sharpe = ex ? sharpeAtSpread(ex.sharpe, ex.volatility, ex.turnover, ref, state.spreadBps) : adj(row)
    const ret = returnAtSpread(st.annualReturn, st.turnover, ref, state.spreadBps)
    const spreadTxt = `spread ${num(state.spreadBps, 1).replace(",0", "")} bps`
    const items: [string, string, string][] = [
      ["Sharpe en échantillon", num(sharpe), ex
        ? `moteur quotidien exact, plafond ${num(state.capPct, 1).replace(",0", "")} %, ${spreadTxt} ; grille mensuelle : ${num(adj(row))}`
        : `approximation mensuelle, 2011-2026, ${spreadTxt}`],
      ["Sharpe en validation glissante", wf ? num(wf.sharpe) : "non calculé",
        wf ? `${wf.start} → ${wf.end}, contre ${num(wf.inSampleSharpeSameMonths)} en échantillon` : `repère : A ${num(grid.walkForward.A.sharpe)}, B ${num(grid.walkForward.B.sharpe)}`],
      ["Rendement annuel", pct(ret), ex ? "composé" : "composé, approximation"],
      ["Max drawdown", pct(st.maxDrawdown), "depuis le plus haut"],
      ["Bêta réalisé", num(st.beta), `cible ±${num(grid.rules.betaTolerance)}`],
      ["Turnover", `${num(st.turnover, 1)} ×`, "capital par an"],
    ]
    box.innerHTML = items.map(([name, value, detail], i) =>
      `<div class="metric${i === 1 ? " metric-wf" : ""}"><dt>${name}</dt><dd>${value}</dd><dd class="metric-detail">${escape(detail)}</dd></div>`).join("")
  }

  function drawWarnings() {
    const box = $("#cand-warnings")
    if (row === null) { box.innerHTML = ""; return }
    const st = statsOf(grid, row)
    const id = strategyOf(grid, row)
    const notes: string[] = []
    if (!availableAtCap(grid, row, state.capPct)) notes.push(`<strong>Plafond ${num(state.capPct, 1).replace(",0", "")} %</strong> : seuls A et B ont été simulés avec ce plafond (moteur quotidien exact). Revenez à ${num(grid.rules.maxWeightPct, 0)} % ou chargez A ou B.`)
    if (id) notes.push(`<strong>Stratégie ${id}</strong> : candidat retenu par le notebook${id === "A" ? " (meilleur Sharpe, bêta dans la tolérance)" : ` (meilleur Sharpe avec max drawdown au-dessus de ${pct(grid.rules.drawdownTarget, 0)})`}.`)
    else if (availableAtCap(grid, row, state.capPct)) notes.push(`Ce candidat n’a pas de validation glissante : son Sharpe de ${num(adj(row))} est à lire comme un plafond, pas comme une prévision.`)
    if (!betaOk(st.beta, grid.rules.betaTolerance)) notes.push(`<strong>Bêta hors tolérance</strong> : ${num(st.beta)} contre ±${num(grid.rules.betaTolerance)}. Le portefeuille n’est pas neutre au marché.`)
    if (st.maxDrawdown < grid.rules.drawdownTarget) notes.push(`<strong>Drawdown</strong> : ${pct(st.maxDrawdown)}, sous la limite de ${pct(grid.rules.drawdownTarget, 0)} retenue pour B.`)
    box.innerHTML = `<ul class="notice cand-notes" role="note">${notes.map((t) => `<li>${t}</li>`).join("")}</ul>`
  }

  function drawRobust() {
    const box = $("#robust")
    if (row === null) { box.innerHTML = '<p class="muted">Aucun candidat pour ces réglages.</p>'; return }
    const st = statsOf(grid, row)
    const nb = neighbours(grid, row)
    const rk = rank(grid, row)
    const shift = (r: number) => adj(r) - grid.candidates.sharpe[r]!
    const d = shift(row)
    box.innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Robustesse du candidat">
      <table class="params-table"><thead><tr><th scope="col">Mesure</th><th scope="col" class="number">Valeur</th><th scope="col">Lecture</th></tr></thead><tbody>
        <tr><th scope="row">Sharpe ${escape(grid.period.start.slice(0, 4))}-${Number(grid.period.halfSplit.slice(0, 4)) - 1}</th><td class="number">${num(st.sharpeFirstHalf + d)}</td><td rowspan="2">${st.sharpeSecondHalf < 0.5 * st.sharpeFirstHalf ? "nettement plus faible sur la seconde moitié" : "comparable sur les deux moitiés"}</td></tr>
        <tr><th scope="row">Sharpe ${escape(grid.period.halfSplit.slice(0, 4))}-${escape(grid.period.end.slice(0, 4))}</th><td class="number">${num(st.sharpeSecondHalf + d)}</td></tr>
        <tr><th scope="row">Voisins à ±${bounds.step} points (${nb.count})</th><td class="number">${num(nb.mean + d)} <span class="muted">pire ${num(nb.worst + d)}</span></td><td>${nb.mean >= st.sharpe - 0.15 ? "plateau : le choix des poids compte peu" : "pic : le Sharpe dépend du réglage exact"}</td></tr>
        <tr><th scope="row">Rang dans la grille</th><td class="number">${int.format(rk.rank)} / ${int.format(rk.total)}</td><td>même règle de réduction du risque</td></tr>
      </tbody></table></div>
      <p class="muted small">Sharpe des deux moitiés et des voisins décalés du même écart de spread que le candidat (approximation).</p>`
  }

  function drawHeat() {
    const s = structureOfState()
    const box = $("#heat")
    if (s < 0) { box.innerHTML = '<p class="muted">Structure hors de la grille.</p>'; return }
    const h = heatmap(grid, s, state.riskReduction)
    const vals = h.cells.flat().filter((c) => c.row !== null).map((c) => adj(c.row!))
    const lo = Math.min(...vals), hi = Math.max(...vals)
    const tone = (v: number) => Math.round(8 + 82 * ((v - lo) / (hi - lo || 1)))
    box.innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Carte de chaleur du Sharpe">
      <table class="heat"><thead><tr><th scope="col"><span class="sr-only">Faible risque \\ dividende</span><span aria-hidden="true">FR \\ Div.</span></th>${h.axis.map((v) => `<th scope="col" class="number">${v}</th>`).join("")}</tr></thead>
      <tbody>${h.cells.map((line, i) => `<tr><th scope="row" class="number">${h.axis[i]}</th>${line.map((c) => {
        if (c.row === null) return '<td class="empty"></td>'
        const v = adj(c.row)
        const mark = strategyOf(grid, c.row)
        const selected = c.row === row
        return `<td><button type="button" data-lr="${c.lowRisk}" data-dy="${c.dividendYield}" style="--heat:${tone(v)}%" class="${selected ? "selected" : ""}${tone(v) > 55 ? " strong" : ""}"
          aria-pressed="${selected}" aria-label="Faible risque ${c.lowRisk} %, dividende ${c.dividendYield} %, momentum ${c.momentum} % : Sharpe ${num(v)}${mark ? `, stratégie ${mark}` : ""}">${num(v)}${mark ? `<sup>${mark}</sup>` : ""}</button></td>`
      }).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="muted small">Structure du formulaire, règle « ${escape(grid.dimensions.riskReductions[state.riskReduction]!)} ». Sharpe de ${num(lo)} à ${num(hi)} ; case vide = momentum hors de ${bounds.min}-${bounds.max} %.</p>`
    box.querySelectorAll<HTMLButtonElement>("button[data-lr]").forEach((b) => b.addEventListener("click", () => {
      state.lowRisk = Number(b.dataset.lr); state.dividendYield = Number(b.dataset.dy)
      syncForm(); update()
    }))
  }

  function drawScatterChart() {
    const width = Math.floor(scatterFigure.clientWidth)
    if (width <= 0) return
    const c = grid.candidates
    const s = structureOfState()
    const rr = state.riskReduction
    const points: ScatterPoint[] = []
    for (let i = 0; i < n; i++) {
      if (c.riskReduction[i] !== rr) continue
      const layer = c.structure[i] === s ? "family" : betaOk(c.beta[i]!, grid.rules.betaTolerance) ? "ok" : "out"
      points.push({ row: i, x: -c.maxDrawdown[i]! * 100, y: adj(i), layer })
    }
    points.sort((a, b) => (a.layer === "family" ? 1 : 0) - (b.layer === "family" ? 1 : 0))
    const marks: ScatterMark[] = (["A", "B"] as StrategyId[]).map((id) => {
      const r = grid.selected[id]
      return { row: r, x: -c.maxDrawdown[r]! * 100, y: adj(r), tone: id === "A" ? "a" : "b", label: c.riskReduction[r] === rr ? id : `${id}*` }
    })
    if (row !== null) marks.push({ row, x: -c.maxDrawdown[row]! * 100, y: adj(row), tone: "selected", label: "candidat" })
    scatter = drawScatter(canvas, {
      width, height: width < 520 ? 260 : 320, points, marks,
      xLabel: (v) => `${num(v, 0)} %`, yLabel: (v) => num(v, 1),
    })
    $("#scatter-unit").textContent = `règle « ${grid.dimensions.riskReductions[rr]} » · ${int.format(points.length)} candidats${marks.some((m) => m.label.endsWith("*")) ? " · * = autre règle de réduction du risque" : ""}`
    canvas.setAttribute("aria-label", `Nuage de ${points.length} candidats : Sharpe contre max drawdown. Candidat choisi : ${row === null ? "aucun" : `Sharpe ${num(adj(row))}, max drawdown ${pct(c.maxDrawdown[row]!)}`}.`)
  }

  function syncForm() {
    ;(["volDefinition", "momentumDefinition", "weighting", "minHoldMonths", "riskReduction", "capPct", "shortCapPct"] as const).forEach((k) => {
      const el = content.querySelector<HTMLSelectElement>(`#${k}`)
      if (el) el.value = String(state[k])
    })
    $<HTMLInputElement>("#lowRisk").value = String(state.lowRisk)
    $<HTMLInputElement>("#dividendYield").value = String(state.dividendYield)
    $<HTMLInputElement>("#spreadBps").value = String(state.spreadBps)
  }

  function update() {
    resolve()
    drawOutputs()
    drawMetrics()
    drawWarnings()
    drawRobust()
    drawHeat()
    drawScatterChart()
    $<HTMLButtonElement>("#use").disabled = row === null || !availableAtCap(grid, row, state.capPct)
    $("#cand-key").textContent = row === null ? "—" : grid.candidates.key[row]!
    const current = getSelection()
    $("#use-status").textContent = current && current.row === row && current.spreadBps === state.spreadBps && current.capPct === state.capPct ? "candidat actuellement transmis à l’app" : ""
  }

  function loadRow(r: number) {
    const ch = choiceOf(grid, r)
    const st = grid.dimensions.structures[ch.structure]!, w = grid.dimensions.weights[ch.weights]!
    Object.assign(state, st, { lowRisk: w.lowRisk, dividendYield: w.dividendYield, riskReduction: ch.riskReduction })
    syncForm(); update()
  }

  // Événements du formulaire.
  ;(["volDefinition", "momentumDefinition", "weighting", "minHoldMonths", "riskReduction", "capPct", "shortCapPct"] as const).forEach((k) => {
    content.querySelector<HTMLSelectElement>(`#${k}`)?.addEventListener("change", (e) => {
      const v = (e.target as HTMLSelectElement).value
      if (k === "minHoldMonths" || k === "riskReduction" || k === "capPct" || k === "shortCapPct") state[k] = Number(v)
      else state[k] = v
      update()
    })
  })
  ;(["lowRisk", "dividendYield", "spreadBps"] as const).forEach((k) => {
    $<HTMLInputElement>(`#${k}`).addEventListener("input", (e) => { state[k] = Number((e.target as HTMLInputElement).value); update() })
  })
  content.querySelectorAll<HTMLButtonElement>("[data-load]").forEach((b) => b.addEventListener("click", () => loadRow(grid.selected[b.dataset.load as StrategyId])))
  $("form.param-form").addEventListener("submit", (e) => e.preventDefault())

  canvas.addEventListener("click", (e) => { const r = scatter?.nearest(e.clientX, e.clientY); if (r != null) loadRow(r) })
  canvas.addEventListener("mousemove", (e) => {
    const r = scatter?.nearest(e.clientX, e.clientY)
    const out = $("#scatter-readout")
    if (r == null) { out.textContent = "Cliquez un point pour choisir ce candidat."; return }
    const st = grid.dimensions.structures[grid.candidates.structure[r]!]!
    out.innerHTML = `<strong>Sharpe ${num(adj(r))}</strong> · max DD ${pct(grid.candidates.maxDrawdown[r]!)} · bêta ${num(grid.candidates.beta[r]!)} · poids ${weightsLabel(grid.dimensions.weights[grid.candidates.weights[r]!]!)} · ${escape(st.volDefinition)}, ${escape(st.momentumDefinition)}, ${escape(WEIGHTING_LABELS[st.weighting] ?? st.weighting)}, détention ${st.minHoldMonths} mois`
  })

  $("#use").addEventListener("click", () => {
    if (row === null || !availableAtCap(grid, row, state.capPct)) return
    const ch = choiceOf(grid, row)
    const ex = exactStats(grid, row, state.capPct)
    const st = ex ?? statsOf(grid, row)
    setSelection({
      row, key: grid.candidates.key[row]!, strategy: null, // A et B de cette grille ne sont plus celles de l’onglet Stratégies
      structure: grid.dimensions.structures[ch.structure]!, weights: grid.dimensions.weights[ch.weights]!,
      riskReduction: grid.dimensions.riskReductions[ch.riskReduction]!,
      stats: { sharpe: ex ? sharpeAtSpread(ex.sharpe, ex.volatility, ex.turnover, ref, state.spreadBps) : adj(row), annualReturn: returnAtSpread(st.annualReturn, st.turnover, ref, state.spreadBps), volatility: st.volatility,
        maxDrawdown: st.maxDrawdown, beta: st.beta, turnover: st.turnover },
      spreadBps: state.spreadBps, capPct: state.capPct, engine: ex ? "daily-exact" : "monthly-approx", chosenAt: new Date().toISOString(),
    })
    update()
  })

  let lastWidth = 0
  const observer = new ResizeObserver(() => {
    const w = scatterFigure.clientWidth
    if (w !== lastWidth) { lastWidth = w; drawScatterChart() }
  })
  observer.observe(scatterFigure)
  teardown = () => observer.disconnect()

  update()
}

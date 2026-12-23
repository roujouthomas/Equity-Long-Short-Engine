// Onglet « Stratégies » : pilote le moteur long/short STOXX 600 (A ou B), graphiques, frais et limites.
import { escape } from "../format.ts"
import { getSelection } from "../selection.ts"
import type { ApiEnvelope, CostsResponse, StrategyId, StrategySummary } from "../types.ts"
import { costBounds, loadCosts, strategiesData, type CostParams, type Loaded } from "./api.ts"
import {
  annualisedReturn, baseValue, calendarYearReturns, drawdown, maxDrawdown, percentToMillions,
  previousMonth, rollingBeta, sharpe,
} from "./calc.ts"
import { attachReadout, barChart, lineChart, type LineSeries } from "./charts.ts"

export const UNIVERSE_LABEL = "Univers actuel équipondéré (biaisé par le survivant)"
const STOXX_TR_LABEL = "STOXX 600 (dividendes réinvestis, ETF)"
const STOXX_PRICE_LABEL = "STOXX 600 (indice de prix)"
const BENCH_LABEL = "Indice maison (titres actuels du STOXX 600, cap. 2010)"
const PRERECORDED_MESSAGE = "scénario préenregistré, recalcul disponible en local seulement"
// Le dividende de l’indice demande le notionnel de couverture du moteur (issue #7) : l’API renvoie 400 sinon.
const INDEX_DIV_LOCKED = true
const INDEX_DIV_MESSAGE = "Aucun dividende ajouté à l’indice : la série de couverture (ETF) les réinvestit déjà."

const decimal = (digits: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const fmt = { 0: decimal(0), 1: decimal(1), 2: decimal(2) }
const minus = (text: string) => text.replace("-", "−")
/** Décimal → texte en % (0,123 → « 12,3 % »). */
export const pct = (value: number, digits: 0 | 1 | 2 = 1, signed = false) =>
  Number.isFinite(value) ? `${signed && value > 0 ? "+" : ""}${minus(fmt[digits].format(value * 100))} %` : "—"
const num = (value: number, digits: 0 | 1 | 2 = 2) => Number.isFinite(value) ? minus(fmt[digits].format(value)) : "—"
const dayFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" })
const day = (iso: string) => Number.isFinite(Date.parse(iso)) ? dayFormat.format(new Date(iso)) : iso

type State = {
  id: StrategyId
  params: CostParams
  costs?: CostsResponse
  costsError?: string
  pending: boolean
}

let teardown: (() => void) | undefined

export function renderStrategies(content: HTMLElement) {
  teardown?.()
  content.setAttribute("aria-busy", "true")
  content.innerHTML = '<p role="status">Chargement des stratégies…</p>'
  void strategiesData().then((loaded) => {
    if (!content.isConnected || location.hash.slice(1) !== "strategies") return
    mount(content, loaded)
  }).finally(() => content.setAttribute("aria-busy", "false"))
}

function provenance(source: ApiEnvelope["source"], units: string, demo: boolean) {
  return `<figcaption class="provenance">
    <span><b>Unités</b> ${units}</span>
    <span><b>Données</b> ${escape(source.provider)}, extraites le ${escape(day(source.extractedOn))}</span>
    <span><b>Moteur</b> ${escape(source.engine)}</span>
    ${demo ? '<span class="demo-tag">données de démonstration</span>' : ""}
  </figcaption>`
}

const legend = (series: { label: string; tone: string; dashed?: boolean; marker?: boolean; note?: string }[]) =>
  `<ul class="legend">${series.map((s) => `<li><i class="key ${s.tone}${s.dashed ? " dashed" : ""}${s.marker ? " diamond" : ""}" aria-hidden="true"></i>${escape(s.label)}${s.note ? ` <span class="muted">${escape(s.note)}</span>` : ""}</li>`).join("")}</ul>`

function frozenParams(strategies: StrategySummary[]) {
  const rows: [string, (s: StrategySummary) => string][] = [
    ["Poids des piliers (faible risque / dividende / momentum)", (s) => `${s.params.pillarWeights.lowRisk} / ${s.params.pillarWeights.dividendYield} / ${s.params.pillarWeights.momentum} %`],
    ["Jambes", (s) => `${s.params.longCount} longs / ${s.params.shortCount} shorts`],
    ["Pondération", (s) => escape(s.params.weighting)],
    ["Plafond par titre", (s) => `${num(s.params.maxWeightPct, 0)} %`],
    ["Rebalancement", (s) => escape(s.params.rebalancing)],
    ["Neutralité bêta", (s) => escape(s.params.hedge)],
    ["Cible de volatilité", (s) => s.params.volTargetPct === null ? "aucune" : `${num(s.params.volTargetPct, 0)} %/an`],
    ["Coupe-circuit", (s) => s.params.circuitBreakerPct == null ? "aucun" : `exposition ÷ 2 après un mois sous −${num(s.params.circuitBreakerPct, 0)} %`],
  ]
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Paramètres figés">
    <table class="params-table"><thead><tr><th scope="col">Paramètre figé</th>${strategies.map((s) => `<th scope="col">${s.id}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(([name, value]) => `<tr><th scope="row">${name}</th>${strategies.map((s) => `<td>${value(s)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
}

function slider(name: keyof typeof costBounds, label: string, unit: (v: number) => string, value: number, disabled: boolean) {
  const b = costBounds[name]
  return `<label class="control"><span>${label} <output for="${name}">${unit(value)}</output></span>
    <input id="${name}" name="${name}" type="range" min="${b.min}" max="${b.max}" step="${b.step}" value="${value}" ${disabled ? "disabled" : ""}>
    <span class="range-ends" aria-hidden="true"><span>${unit(b.min)}</span><span>${unit(b.max)}</span></span></label>`
}

const sliderUnits = {
  spreadBps: (v: number) => `${num(v, 1).replace(",0", "")} bps`,
  repoBps: (v: number) => `ESTER + ${num(v, 0)} bps`,
  indexDivPct: (v: number) => `${num(v, 1)} %/an`,
}

function mount(content: HTMLElement, loaded: Loaded) {
  const { mode, strategies, series, universe } = loaded
  const demo = mode === "demo"
  const recalc = mode === "live"
  const source = strategies.source
  // Candidat choisi dans l’onglet Paramètres : A ou B est présélectionné ; un autre candidat est signalé.
  const chosen = getSelection()
  const state: State = {
    id: chosen?.strategy ?? "A",
    params: {
      spreadBps: costBounds.spreadBps.initial,
      repoBps: costBounds.repoBps.initial,
      indexDivPct: costBounds.indexDivPct.initial,
      capitalEur: 100e6,
    },
    pending: false,
  }

  const banner = demo
    ? `<p class="notice demo-notice" role="note"><strong>Données de démonstration.</strong> L’API du moteur ne répond pas : séries tirées de <code>long_short_stoxx600/resultats/rets_v3.csv</code>, frais et turnover de la fiche PDF (scénario par défaut).</p>`
    : mode === "prerecorded" ? `<p class="notice" role="note"><strong>Scénario préenregistré</strong> : JSON statiques produits au build.</p>` : ""

  const chosenNote = chosen && !chosen.strategy
    ? `<p class="notice selection-note" role="note"><strong>Candidat choisi dans <a href="#parametres">Paramètres</a></strong> : poids ${chosen.weights.lowRisk} / ${chosen.weights.dividendYield} / ${chosen.weights.momentum} %, ${escape(chosen.structure.volDefinition)}, ${escape(chosen.structure.momentumDefinition)}, réduction du risque ${escape(chosen.riskReduction)}. Ses séries mois par mois arriveront avec l’API du moteur : les graphiques ci-dessous montrent A et B.</p>`
    : ""

  content.innerHTML = `
    <div class="heading"><div><h1>Stratégies</h1><p>Long/short bêta-neutre sur le STOXX 600 · après frais · 2011-01 → 2026-11</p></div></div>
    ${banner}
    ${chosenNote}
    <div class="strategy-layout">
      <div class="strategy-main">
        <div class="strategy-bar">
          <div class="segments strategy-choice" role="group" aria-label="Stratégie">
            ${strategies.strategies.map((s) => `<button type="button" data-strategy="${s.id}" aria-pressed="${s.id === state.id}">${escape(s.name)}</button>`).join("")}
          </div>
        </div>
        <dl class="metrics" id="strategy-metrics"></dl>
        <section class="panel controls-panel" aria-labelledby="controls-title">
          <header class="panel-header panel-heading"><h2 id="controls-title">Scénario de frais</h2><span class="unit" id="recalc-status" role="status"></span></header>
          <div class="controls">
            ${slider("spreadBps", "Spread bid-ask", sliderUnits.spreadBps, state.params.spreadBps, !recalc)}
            ${slider("repoBps", "Coût du short (repo)", sliderUnits.repoBps, state.params.repoBps, !recalc)}
            ${slider("indexDivPct", "Dividende ajouté à l’indice (couverture)", sliderUnits.indexDivPct, state.params.indexDivPct, !recalc || INDEX_DIV_LOCKED)}
          </div>
          ${recalc ? "" : `<p class="notice compact" role="note">${PRERECORDED_MESSAGE}${demo ? " (l’API du moteur ne répond pas)" : ""}.</p>`}
          ${recalc && INDEX_DIV_LOCKED ? `<p class="notice compact" role="note">${INDEX_DIV_MESSAGE}</p>` : ""}
        </section>
        <div class="chart-grid">
          <figure class="panel chart-panel" id="value-figure"></figure>
          <figure class="panel chart-panel" id="drawdown-figure"></figure>
          <figure class="panel chart-panel" id="years-figure"></figure>
          <figure class="panel chart-panel" id="beta-figure"></figure>
        </div>
        <div class="strategy-tables">
          <section class="panel" aria-labelledby="fees-title">
            <header class="panel-header panel-heading"><h2 id="fees-title">Frais annuels</h2>
              <label class="capital">Capital <input id="capital" type="number" inputmode="decimal" min="1" max="100000" step="1" value="100"> M€</label></header>
            <div id="fees"></div>
          </section>
          <section class="panel" aria-labelledby="params-title">
            <header class="panel-header panel-heading"><h2 id="params-title">Paramètres figés</h2><span class="unit">lecture seule</span></header>
            ${frozenParams(strategies.strategies)}
            <p class="muted small">Ces paramètres ont été choisis une fois sur 2011-2026 et ne sont pas modifiables ici.</p>
          </section>
        </div>
      </div>
      <aside class="limits" id="limits" aria-labelledby="limits-title"></aside>
    </div>`

  const main = content.querySelector<HTMLElement>(".strategy-main")!
  const summary = () => strategies.strategies.find((s) => s.id === state.id)!

  function netReturns() {
    const s = series[state.id]
    const c = state.costs
    if (c?.netReturns && c.months && c.netReturns.length === s.months.length) return c.netReturns
    return s.returns
  }

  function universeAligned(months: string[]): (number | null)[] | null {
    if (!universe.available) return null
    const byMonth = new Map(universe.months.map((m, i) => [m, universe.returns[i]!]))
    const start = months.findIndex((m) => byMonth.has(m))
    if (start < 0) return null
    const values: (number | null)[] = months.map(() => null)
    let value = 100
    values[start] = value // base 100 au mois précédant le premier rendement disponible
    for (let i = start; i < months.length - 1; i++) {
      const r = byMonth.get(months[i + 1]!)
      if (r === undefined) break
      value *= 1 + r
      values[i + 1] = value
    }
    return values
  }

  function drawMetrics() {
    const s = series[state.id]
    const returns = netReturns()
    const c = state.costs
    const stats = [
      ["Sharpe (excès sur ESTER)", num(c?.sharpe ?? sharpe(returns, s.riskFree)), "en échantillon, après frais"],
      ["Rendement annuel", pct(c?.annualReturn ?? annualisedReturn(returns)), "composé, après frais"],
      ["Max drawdown", pct(maxDrawdown(baseValue(returns))), "depuis le plus haut"],
      ["Frais totaux", c ? `${num(c.costs.total.pctPerYear)} %` : "—", "% du capital par an"],
    ]
    content.querySelector("#strategy-metrics")!.innerHTML = stats.map(([name, value, detail]) =>
      `<div class="metric"><dt>${name}</dt><dd>${value}</dd><dd class="metric-detail">${detail}</dd></div>`).join("")
  }

  function drawCharts() {
    const width = Math.floor(main.querySelector<HTMLElement>(".chart-panel")!.clientWidth)
    if (width <= 0) return
    const narrow = width < 520
    const s = series[state.id]
    const name = summary().name
    const tone = state.id === "A" ? "s-a" : "s-b"
    const returns = netReturns()
    const axis = [previousMonth(s.months[0]!), ...s.months]
    const value = baseValue(returns)
    // Même base que les stratégies (dividendes compris) ; indice de prix seulement si l’API ne donne pas l’ETF.
    // Indice maison : mêmes titres (biais du survivant) ; à défaut l'ETF, puis l'indice de prix.
    const market = s.benchmark ?? s.stoxx600Tr ?? s.stoxx600
    const STOXX_LABEL = s.benchmark ? BENCH_LABEL : s.stoxx600Tr ? STOXX_TR_LABEL : STOXX_PRICE_LABEL
    const index = baseValue(market)
    const uni = universeAligned(axis)
    const uniNote = universe.available ? undefined : "non disponible : série pas encore livrée"

    // 1. Valeur base 100, échelle log.
    const valueSeries: LineSeries[] = [
      { label: name, values: value, tone },
      { label: STOXX_LABEL, values: index, tone: "s-index", dashed: true },
      ...(uni ? [{ label: UNIVERSE_LABEL, values: uni, tone: "s-universe", dashed: true }] : []),
    ]
    const valueFigure = content.querySelector<HTMLElement>("#value-figure")!
    const valueFormat = (v: number) => num(v, 0)
    valueFigure.innerHTML = `
      <header class="panel-header"><h2>Valeur du portefeuille, base 100</h2><p class="unit">échelle logarithmique · après frais · base 100 fin 2010</p></header>
      ${legend([{ label: name, tone }, { label: STOXX_LABEL, tone: "s-index", dashed: true }, { label: UNIVERSE_LABEL, tone: "s-universe", dashed: true, note: uniNote }])}
      <p class="readout" aria-hidden="true">Survolez le graphique pour lire les valeurs. Fin : ${escape(name)} ${valueFormat(value.at(-1)!)} · STOXX 600 ${valueFormat(index.at(-1)!)}${uni?.at(-1) ? ` · univers ${valueFormat(uni.at(-1)!)}` : ""}</p>
      ${lineChart({ width, height: narrow ? 240 : 320, months: axis, series: valueSeries, log: true, format: valueFormat,
        label: `Valeur base 100 en échelle log de ${name}, finale ${valueFormat(value.at(-1)!)}, contre ${STOXX_LABEL}, finale ${valueFormat(index.at(-1)!)}` })}
      ${provenance(s.source, "valeur base 100 calculée à partir des rendements mensuels en décimal (affichés en %) ; " + STOXX_LABEL, demo)}`
    attachReadout(valueFigure, axis, valueSeries, valueFormat)

    // 2. Drawdown.
    const ddSeries: LineSeries[] = [
      { label: name, values: drawdown(value), tone },
      { label: STOXX_LABEL, values: drawdown(index), tone: "s-index", dashed: true },
      ...(uni ? [{ label: UNIVERSE_LABEL, values: drawdown(uni.filter((v): v is number => v !== null)), tone: "s-universe", dashed: true }] : []),
    ]
    if (uni) { const offset = uni.findIndex((v) => v !== null); ddSeries[2]!.values = [...uni.slice(0, offset).map(() => null), ...ddSeries[2]!.values] }
    const ddFigure = content.querySelector<HTMLElement>("#drawdown-figure")!
    ddFigure.innerHTML = `
      <header class="panel-header"><h2>Perte depuis le plus haut</h2><p class="unit">% · drawdown de la valeur base 100</p></header>
      ${legend([{ label: name, tone }, { label: STOXX_LABEL, tone: "s-index", dashed: true }])}
      <p class="readout" aria-hidden="true">Pire : ${escape(name)} ${pct(maxDrawdown(value))} · STOXX 600 ${pct(maxDrawdown(index))}</p>
      ${lineChart({ width, height: narrow ? 170 : 200, months: axis, series: ddSeries, zero: true, format: (v) => pct(v, 0),
        label: `Drawdown de ${name}, pire ${pct(maxDrawdown(value))}` })}
      ${provenance(s.source, "perte depuis le plus haut en % de la valeur base 100", demo)}`
    attachReadout(ddFigure, axis, ddSeries, (v) => pct(v, 1))

    // 3. Rendements par année civile.
    const years = calendarYearReturns(s.months, returns)
    const indexYears = new Map(calendarYearReturns(s.months, market).map((y) => [y.year, y.value]))
    const uniYears = universe.available ? new Map(calendarYearReturns(universe.months, universe.returns).map((y) => [y.year, y.value])) : null
    const yearsFigure = content.querySelector<HTMLElement>("#years-figure")!
    const last = years.at(-1)!
    yearsFigure.innerHTML = `
      <header class="panel-header"><h2>Rendement par année civile</h2><p class="unit">% composé sur l’année · ${last.year} = janvier à ${last.months === 12 ? "décembre" : new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2000, last.months - 1, 1)))}</p></header>
      ${legend([{ label: name, tone }, { label: STOXX_LABEL, tone: "s-index", marker: true }, ...(uniYears ? [{ label: UNIVERSE_LABEL, tone: "s-universe", marker: true }] : [])])}
      ${barChart({ width, height: narrow ? 200 : 240, format: (v) => pct(v, 0), label: `Rendement par année civile de ${name} et du STOXX 600`,
        groups: years.map((y) => ({
          year: y.year,
          bars: [{ tone, label: name, value: y.value }],
          markers: [
            { tone: "s-index", label: STOXX_LABEL, value: indexYears.get(y.year)! },
            ...(uniYears?.has(y.year) ? [{ tone: "s-universe", label: UNIVERSE_LABEL, value: uniYears.get(y.year)! }] : []),
          ],
        })) })}
      <details class="data-table"><summary>Tableau des rendements annuels</summary>
        <div class="table-scroll"><table><thead><tr><th scope="col">Année</th><th scope="col" class="number">${escape(name)}</th><th scope="col" class="number">STOXX 600</th></tr></thead>
        <tbody>${years.map((y) => `<tr><th scope="row">${y.year}${y.months < 12 ? ` (${y.months} mois)` : ""}</th><td class="number">${pct(y.value, 1, true)}</td><td class="number">${pct(indexYears.get(y.year)!, 1, true)}</td></tr>`).join("")}</tbody></table></div>
      </details>
      ${provenance(s.source, "rendement composé par année civile en %, à partir des rendements mensuels en décimal", demo)}`

    // 4. Bêta glissant 36 mois.
    const beta = rollingBeta(returns, market, s.riskFree, 36)
    const betaSeries: LineSeries[] = [{ label: name, values: beta, tone }]
    const betaFigure = content.querySelector<HTMLElement>("#beta-figure")!
    const lastBeta = beta.at(-1)
    betaFigure.innerHTML = `
      <header class="panel-header"><h2>Bêta glissant sur 36 mois contre ${escape(STOXX_LABEL)}</h2><p class="unit">sans unité · bande = cible ±0,10</p></header>
      ${legend([{ label: name, tone }, { label: "Cible ±0,10", tone: "band-key" }])}
      <p class="readout" aria-hidden="true">Dernier : ${lastBeta == null ? "—" : num(lastBeta)} · ${beta.filter((b) => b !== null && Math.abs(b) <= 0.1).length} mois sur ${beta.filter((b) => b !== null).length} dans la bande</p>
      ${lineChart({ width, height: narrow ? 180 : 210, months: s.months, series: betaSeries, band: [-0.1, 0.1], zero: true, domain: [-0.6, 0.6], format: (v) => num(v, 1),
        label: `Bêta glissant 36 mois de ${name}, dernier ${lastBeta == null ? "non disponible" : num(lastBeta)}` })}
      ${provenance(s.source, "bêta = cov(excès de rendement, excès du STOXX 600) ÷ var(excès du STOXX 600) sur 36 mois, excès sur ESTER", demo)}`
    attachReadout(betaFigure, s.months, betaSeries, (v) => num(v))
  }

  function drawFees() {
    const fees = content.querySelector<HTMLElement>("#fees")!
    const capital = state.params.capitalEur / 1e6
    const c = state.costs
    if (!c) {
      fees.innerHTML = `<p class="muted">${state.costsError ? `Frais indisponibles : ${escape(state.costsError)}` : "Chargement des frais…"}</p>`
      return
    }
    const rows: [string, number][] = [
      [`Spread bid-ask (${num(c.params.spreadBps, 1).replace(",0", "")} bps par notionnel)`, c.costs.spread.pctPerYear],
      [`Repo : part ${num(c.params.repoBps, 0)} bps`, c.costs.repoMargin.pctPerYear],
      ["Repo : part ESTER", c.costs.repoEster.pctPerYear],
      ["Couverture (spread du future)", c.costs.hedge.pctPerYear],
    ]
    fees.innerHTML = `
      <div class="table-scroll" tabindex="0" role="region" aria-label="Frais annuels">
        <table class="fees-table"><thead><tr><th scope="col">Poste</th><th scope="col" class="number">% du capital / an</th><th scope="col" class="number">M€ / an pour ${num(capital, 0)} M€</th></tr></thead>
        <tbody>${rows.map(([label, value]) => `<tr><th scope="row">${label}</th><td class="number">${num(value)}</td><td class="number">${num(percentToMillions(value, capital))}</td></tr>`).join("")}
        <tr class="total"><th scope="row">Total</th><td class="number">${num(c.costs.total.pctPerYear)}</td><td class="number">${num(percentToMillions(c.costs.total.pctPerYear, capital))}</td></tr>
        <tr><th scope="row">Turnover des jambes (achats + ventes)</th><td class="number" colspan="2">${num(c.turnover, 1)} × capital / an</td></tr></tbody></table>
      </div>
      ${provenance(c.source, "frais en % du capital par an, M€ par an = % × capital ; turnover en multiple du capital par an", demo)}`
  }

  function drawLimits() {
    const apiLimits = [...new Set([strategies, series.A, series.B, state.costs].flatMap((r) => r?.limits ?? []))]
    const wf = (id: StrategyId) => strategies.strategies.find((s) => s.id === id)?.stats.walkForwardSharpe
    content.querySelector("#limits")!.innerHTML = `
      <details ${matchMedia("(max-width: 880px)").matches ? "" : "open"} class="limits-box">
        <summary><h2 id="limits-title">Limites</h2>
          <span class="limits-short">Sharpe en validation glissante ${num(wf("A") ?? 0.89)} (A) et ${num(wf("B") ?? 0.73)} (B) · biais du survivant, comme l’indice maison · A −7,9 % en novembre 2020, rebond des titres shortés</span></summary>
        <ul>
          <li><strong>Chiffres en échantillon optimistes.</strong> Les paramètres ont été choisis sur l’historique qui les évalue. En validation glissante : Sharpe ${num(wf("A") ?? 0.89)} pour A et ${num(wf("B") ?? 0.73)} pour B.</li>
          <li><strong>Biais du survivant.</strong> L’univers est l’ensemble des titres actuels du STOXX 600. La référence est l’indice maison, construit sur les mêmes titres (capitalisation reconstituée depuis 2010), pour comparer à biais égal. Le short ne vaut que la moitié du capital environ : net de ce biais, le Sharpe est de 1,21 pour A et 1,31 pour B.</li>
          <li><strong>Rebond des titres risqués.</strong> Le pire mois de A (−7,9 % en novembre 2020) vient d’un rebond général des titres vendus à découvert, pas d’un seul titre.</li>
        </ul>
        <h3>Limites renvoyées par l’API</h3>
        ${apiLimits.length ? `<ul>${apiLimits.map((l) => `<li>${escape(l)}</li>`).join("")}</ul>`
          : `<p class="muted">${demo ? "Aucune : l’API ne répond pas (données de démonstration)." : "Aucune."}</p>`}
      </details>`
  }

  function drawStatus() {
    const status = content.querySelector<HTMLElement>("#recalc-status")!
    status.textContent = !recalc ? "recalcul désactivé"
      : state.pending ? "recalcul…" : state.costsError ? `erreur : ${state.costsError}` : "recalculé par l’API"
  }

  let controller: AbortController | undefined
  async function refreshCosts() {
    controller?.abort()
    const current = controller = new AbortController()
    state.pending = true
    drawStatus()
    try {
      state.costs = await loadCosts(mode, state.id, state.params, current.signal)
      state.costsError = undefined
    } catch (error) {
      if (current.signal.aborted) return
      state.costs = undefined
      state.costsError = error instanceof Error ? error.message : String(error)
    }
    if (!main.isConnected) return
    state.pending = false
    drawStatus()
    drawMetrics()
    drawCharts()
    drawFees()
    drawLimits()
  }

  // Choix de la stratégie.
  content.querySelectorAll<HTMLButtonElement>("[data-strategy]").forEach((button) => button.addEventListener("click", () => {
    state.id = button.dataset.strategy as StrategyId
    content.querySelectorAll<HTMLButtonElement>("[data-strategy]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)))
    state.costs = undefined
    drawMetrics()
    drawCharts()
    drawFees()
    void refreshCosts()
  }))

  // Curseurs de frais (actifs seulement avec l’API locale).
  let timer: ReturnType<typeof setTimeout> | undefined
  ;(Object.keys(costBounds) as (keyof typeof costBounds)[]).forEach((name) => {
    const input = content.querySelector<HTMLInputElement>(`#${name}`)!
    input.addEventListener("input", () => {
      state.params[name] = Number(input.value)
      content.querySelector(`output[for="${name}"]`)!.textContent = sliderUnits[name](state.params[name])
      clearTimeout(timer)
      timer = setTimeout(() => void refreshCosts(), 250)
    })
  })

  // Capital : conversion en M€ faite côté client à partir des % du capital.
  const capital = content.querySelector<HTMLInputElement>("#capital")!
  capital.addEventListener("input", () => {
    const value = Number(capital.value)
    if (!Number.isFinite(value) || value <= 0) return
    state.params.capitalEur = value * 1e6
    drawFees()
  })

  let lastWidth = 0
  const observer = new ResizeObserver(() => {
    const width = main.clientWidth
    if (width !== lastWidth) { lastWidth = width; drawCharts() }
  })
  observer.observe(main)
  teardown = () => { observer.disconnect(); controller?.abort(); clearTimeout(timer) }

  drawMetrics()
  drawLimits()
  drawFees()
  drawStatus()
  void refreshCosts()
}

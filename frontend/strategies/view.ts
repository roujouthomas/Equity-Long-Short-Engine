// Page « Stratégies » : performance, risque, frais, réglages et limites d’une stratégie. Adresse : #strategies/B/risque.
import { annualisedVolatility } from "../client/stats.ts"
import { escape } from "../format.ts"
import { pillarNames, weightsLabel } from "../labels.ts"
import { pageOf } from "../nav.ts"
import { getSelection } from "../selection.ts"
import { currentStrategy, rememberStrategy } from "../shell.ts"
import type { CostsResponse, StrategyId, StrategySummary } from "../types.ts"
import { legend, num, pageHeading, pct, provenance, short, skeleton, stats, strategyTone } from "../ui.ts"
import { costBounds, loadCosts, strategiesData, type CostParams, type Loaded } from "./api.ts"
import {
  annualisedReturn, baseValue, calendarYearReturns, drawdown, maxDrawdown, percentToMillions,
  previousMonth, rollingBeta, sharpe, sortino,
} from "./calc.ts"
import { attachReadout, barChart, lineChart, monthName, type LineSeries } from "./charts.ts"
import { marketOf } from "./market.ts"

const UNIVERSE_LABEL = "Univers actuel équipondéré (biais du survivant)"
// Le dividende de l’indice demande le notionnel de couverture du moteur (issue #7) : l’API renvoie 400 sinon.
const INDEX_DIV_LOCKED = true

const TABS = { performance: "Performance", risque: "Risque", frais: "Frais", reglages: "Réglages", limites: "Limites" }
type Tab = keyof typeof TABS

const initialParams = (): CostParams => ({
  spreadBps: costBounds.spreadBps.initial, repoBps: costBounds.repoBps.initial, indexDivPct: costBounds.indexDivPct.initial, capitalEur: 100e6,
})

let mounted: { root: HTMLElement; go: () => void } | undefined
let teardown: (() => void) | undefined
export const stopStrategies = () => { teardown?.(); teardown = undefined; mounted = undefined }

export function renderStrategies(content: HTMLElement) {
  if (mounted?.root.isConnected) { mounted.go(); return }
  stopStrategies()
  content.setAttribute("aria-busy", "true")
  content.innerHTML = skeleton("Chargement des stratégies…")
  void strategiesData().then((loaded) => {
    if (pageOf(location.hash.slice(1)) === "strategies" && !mounted) mount(content, loaded)
  }).finally(() => content.setAttribute("aria-busy", "false"))
}

function slider(name: "spreadBps" | "repoBps" | "indexDivPct", label: string, value: number, disabled: boolean) {
  const b = costBounds[name], unit = sliderUnits[name]
  return `<label class="control"><span>${label} <output for="${name}">${unit(value)}</output></span>
    <input id="${name}" name="${name}" type="range" min="${b.min}" max="${b.max}" step="${b.step}" value="${value}" ${disabled ? "disabled" : ""}>
    <span class="range-ends" aria-hidden="true"><span>${unit(b.min)}</span><span>${unit(b.max)}</span></span></label>`
}
const sliderUnits = {
  spreadBps: (v: number) => `${short(v)} bps`,
  repoBps: (v: number) => `ESTER + ${num(v, 0)} bps`,
  indexDivPct: (v: number) => `${num(v, 1)} %/an`,
}

function settings(strategies: StrategySummary[]) {
  const rows: [string, (s: StrategySummary) => string][] = [
    [`Poids des critères (${pillarNames(strategies[0]!.params.pillarWeights)})`, (s) => weightsLabel(s.params.pillarWeights)],
    ["Jambes", (s) => `${s.params.longCount} longs / ${s.params.shortCount} shorts`],
    ["Pondération dans une jambe", (s) => escape(s.params.weighting)],
    ["Plafond par titre", (s) => `${short(s.params.maxWeightPct)} %`],
    ["Plafond par titre vendu", (s) => `${short(s.params.shortMaxWeightPct ?? s.params.maxWeightPct)} %`],
    ...(strategies.some((s) => s.params.sectorNeutral !== undefined) ? [["Neutralité sectorielle", (s) => s.params.sectorNeutral ? "scores comparés dans le même secteur" : "non"] as [string, (s: StrategySummary) => string]] : []),
    ...(strategies.some((s) => s.params.minCapBn !== undefined) ? [["Capitalisation minimale", (s) => s.params.minCapBn ? `${short(s.params.minCapBn)} Md€` : "aucune"] as [string, (s: StrategySummary) => string]] : []),
    ["Rebalancement", (s) => escape(s.params.rebalancing)],
    ["Couverture du bêta", (s) => escape(s.params.hedge)],
    ["Cible de volatilité", (s) => s.params.volTargetPct === null ? "aucune" : `${short(s.params.volTargetPct)} %/an`],
    ["Coupe-circuit", (s) => s.params.circuitBreakerPct == null ? "aucun" : `exposition ÷ 2 après un mois sous −${short(s.params.circuitBreakerPct)} %`],
  ]
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Réglages des stratégies">
    <table class="params-table"><thead><tr><th scope="col">Réglage</th>${strategies.map((s) => `<th scope="col">${s.id}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(([name, value]) => `<tr><th scope="row">${escape(name)}</th>${strategies.map((s) => `<td>${value(s)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
}

function mount(content: HTMLElement, { mode, strategies, series, universe }: Loaded) {
  const demo = mode === "demo", recalc = mode === "live"
  const list = strategies.strategies
  const chosen = getSelection()
  const state = { id: currentStrategy(), tab: "performance" as Tab, params: initialParams(), costs: undefined as CostsResponse | undefined, error: "", pending: false }

  content.innerHTML = `<div class="strategies">
    ${pageHeading("Stratégies", '<span id="st-subtitle"></span>', `<div class="segments" role="group" aria-label="Stratégie">${list.map((s) => `<a data-strategy="${s.id}" title="${escape(s.name)}"><i class="key ${strategyTone(s.id)}" aria-hidden="true"></i>${s.id}</a>`).join("")}</div>`)}
    ${demo ? '<p class="notice">L’API du moteur ne répond pas : les séries viennent du fichier embarqué dans l’application, les frais du scénario par défaut.</p>' : ""}
    ${chosen && !chosen.strategy ? `<p class="notice">Cette page montre ${list.map((s) => s.id).join(" et ")}. Votre candidat (${weightsLabel(chosen.weights)}) est suivi dans <a href="#portefeuille/choisi">Portefeuille</a>.</p>` : ""}
    <dl class="metrics six" id="st-metrics"></dl>
    <p class="notice" id="st-scenario" hidden>Chiffres recalculés avec votre scénario de frais. <button type="button" class="link" id="st-reset">Revenir aux frais par défaut</button></p>
    <nav class="tabs" aria-label="Détail de la stratégie">${Object.entries(TABS).map(([tab, title]) => `<a data-tab="${tab}">${title}</a>`).join("")}</nav>
    <div id="st-body"></div></div>`
  const root = content.querySelector<HTMLElement>(".strategies")!
  const body = root.querySelector<HTMLElement>("#st-body")!
  const $ = <T extends Element>(selector: string) => root.querySelector<T>(selector)!
  const summary = () => list.find((s) => s.id === state.id)!

  const isDefault = () => { const d = initialParams(); return state.params.spreadBps === d.spreadBps && state.params.repoBps === d.repoBps }
  function netReturns() {
    const s = series[state.id], c = state.costs
    return !isDefault() && c?.netReturns?.length === s.months.length ? c.netReturns : s.returns
  }

  /** Univers équipondéré aligné sur l’axe, base 100 au mois qui précède son premier rendement. */
  function universeValues(axis: string[]): (number | null)[] | null {
    if (!universe.available) return null
    const byMonth = new Map(universe.months.map((m, i) => [m, universe.returns[i]!]))
    const first = axis.findIndex((_, i) => i > 0 && byMonth.has(axis[i]!))
    if (first < 0) return null
    let value = 100, open = true
    return axis.map((m, i) => {
      if (i < first - 1 || !open) return null
      if (i === first - 1) return value
      const r = byMonth.get(m)
      if (r === undefined) { open = false; return null }
      return value *= 1 + r
    })
  }

  function drawFrame() {
    root.querySelectorAll<HTMLAnchorElement>("[data-strategy]").forEach((a) => {
      a.href = `#strategies/${a.dataset.strategy}/${state.tab}`
      a.toggleAttribute("aria-current", false)
      if (a.dataset.strategy === state.id) a.setAttribute("aria-current", "true")
    })
    root.querySelectorAll<HTMLAnchorElement>("[data-tab]").forEach((a) => {
      a.href = `#strategies/${state.id}/${a.dataset.tab}`
      if (a.dataset.tab === state.tab) a.setAttribute("aria-current", "page")
      else a.removeAttribute("aria-current")
    })
    const s = series[state.id], returns = netReturns(), { walkForwardSharpe: wf, sharpeCorrected } = summary().stats
    $("#st-subtitle").textContent = `${summary().name} · ${monthName(s.months[0]!)} à ${monthName(s.months.at(-1)!)}, après frais`
    $("#st-metrics").innerHTML = stats([
      { name: "Sharpe en échantillon", value: num(sharpe(returns, s.riskFree)), detail: sharpeCorrected === undefined || !isDefault() ? "en excès d’ESTER" : `${num(sharpeCorrected)} net du biais du survivant` },
      { name: "Sharpe en validation glissante", value: wf === undefined ? "—" : num(wf), detail: sharpeCorrected === undefined ? "sans regard vers le futur" : "sans regard vers le futur, net du biais", tone: "metric-wf" },
      { name: "Sortino", value: num(sortino(returns, s.riskFree)), detail: "ne compte que les baisses" },
      { name: "Rendement annuel", value: pct(annualisedReturn(returns)), detail: "composé" },
      { name: "Volatilité annuelle", value: pct(annualisedVolatility(returns)), detail: "écart-type mensuel × √12" },
      { name: "Perte maximale", value: pct(maxDrawdown(baseValue(returns))), detail: "depuis le plus haut" },
    ])
    $("#st-scenario").toggleAttribute("hidden", isDefault() || !state.costs)
  }

  function lineFigure(figure: HTMLElement, o: { title: string; unit: string; units: string; axis: string[]; lines: LineSeries[]; format: (v: number) => string; readFormat?: (v: number) => string; note?: string } & Pick<Parameters<typeof lineChart>[0], "log" | "zero" | "band" | "domain" | "area" | "height">) {
    figure.innerHTML = `<header class="panel-header"><h2>${escape(o.title)}</h2><p class="unit">${o.unit}</p></header>
      ${o.lines.length > 1 ? legend(o.lines) : ""}
      ${lineChart({ ...o, width: Math.floor(figure.clientWidth), months: o.axis, series: o.lines, label: `${o.title}, ${summary().name}` })}
      ${o.note ? `<p class="small muted">${o.note}</p>` : ""}${provenance(series[state.id].source, o.units, demo)}`
    attachReadout(figure, o.axis, o.lines, o.readFormat ?? o.format)
  }

  const draw: Record<Tab, () => void> = {
    performance() {
      body.innerHTML = '<figure class="panel" id="value"></figure><figure class="panel" id="years"></figure>'
      const s = series[state.id], returns = netReturns(), market = marketOf(s), color = strategyTone(state.id)
      const axis = [previousMonth(s.months[0]!), ...s.months], uni = universeValues(axis)
      const narrow = body.clientWidth < 520
      const whole = (v: number) => num(v, 0)
      const value = baseValue(returns), index = baseValue(market.returns)
      lineFigure($("#value"), {
        title: "Valeur du portefeuille", unit: `base 100 fin ${monthName(axis[0]!)}, échelle logarithmique`, axis, log: true, height: narrow ? 250 : 350, format: whole,
        units: `valeur base 100 calculée à partir des rendements mensuels ; ${escape(market.label)} : ${escape(market.detail)}`,
        lines: [
          { label: summary().name, values: value, tone: color, end: `${state.id} ${whole(value.at(-1)!)}` },
          { label: market.label, values: index, tone: "s-index", dashed: true, end: `Indice ${whole(index.at(-1)!)}` },
          ...(uni ? [{ label: UNIVERSE_LABEL, values: uni, tone: "s-universe", dashed: true }] : []),
        ],
      })
      const years = calendarYearReturns(s.months, returns)
      const indexYears = new Map(calendarYearReturns(s.months, market.returns).map((y) => [y.year, y.value]))
      const last = years.at(-1)!
      const figure = $<HTMLElement>("#years")
      figure.innerHTML = `<header class="panel-header"><h2>Rendement par année</h2><p class="unit">% composé sur l’année${last.months < 12 ? `, ${last.year} sur ${last.months} mois` : ""}</p></header>
        ${legend([{ label: summary().name, tone: color }, { label: market.label, tone: "s-index", marker: true }])}
        ${barChart({ width: Math.floor(figure.clientWidth), height: narrow ? 210 : 260, format: (v) => pct(v, 0), label: `Rendement par année de ${summary().name} et de l’indice`,
          groups: years.map((y) => ({ year: y.year, bars: [{ tone: color, label: summary().name, value: y.value }], markers: [{ tone: "s-index", label: market.label, value: indexYears.get(y.year)! }] })) })}
        <details class="data-table"><summary>Tableau des rendements annuels</summary>
          <div class="table-scroll"><table><thead><tr><th scope="col">Année</th><th scope="col" class="number">${state.id}</th><th scope="col" class="number">Indice</th></tr></thead>
          <tbody>${years.map((y) => `<tr><th scope="row">${y.year}</th><td class="number">${pct(y.value, 1, true)}</td><td class="number">${pct(indexYears.get(y.year)!, 1, true)}</td></tr>`).join("")}</tbody></table></div></details>
        ${provenance(s.source, "rendement composé par année civile en %, à partir des rendements mensuels", demo)}`
    },
    risque() {
      body.innerHTML = '<figure class="panel" id="drawdown"></figure><figure class="panel" id="beta"></figure>'
      const s = series[state.id], returns = netReturns(), market = marketOf(s), color = strategyTone(state.id)
      const value = baseValue(returns), narrow = body.clientWidth < 520
      const worst = returns.indexOf(Math.min(...returns))
      lineFigure($("#drawdown"), {
        title: "Perte depuis le plus haut", unit: "% de la valeur la plus haute atteinte", axis: [previousMonth(s.months[0]!), ...s.months], zero: true, area: true, height: narrow ? 210 : 270,
        format: (v) => pct(v, 0), readFormat: (v) => pct(v), units: "perte depuis le plus haut, en % de la valeur base 100",
        lines: [{ label: summary().name, values: drawdown(value), tone: color }, { label: market.label, values: drawdown(baseValue(market.returns)), tone: "s-index", dashed: true }],
        note: `Pire mois : ${pct(returns[worst]!)} en <a href="#portefeuille/${state.id}/${s.months[worst]}">${escape(monthName(s.months[worst]!))}</a>. Ouvrez-le pour voir quels titres ont coûté.`,
      })
      const beta = rollingBeta(returns, market.returns, s.riskFree, 36), known = beta.filter((b): b is number => b !== null)
      lineFigure($("#beta"), {
        title: "Bêta glissant sur 36 mois", unit: "sans unité ; bande : cible de ±0,10", axis: s.months, zero: true, band: [-0.1, 0.1], domain: [-0.6, 0.6], height: narrow ? 190 : 230,
        format: (v) => num(v, 1), readFormat: (v) => num(v), units: "covariance des excès de rendement de la stratégie et de l’indice ÷ variance des excès de l’indice, sur 36 mois, excès sur ESTER",
        lines: [{ label: summary().name, values: beta, tone: color }],
        note: `Dernier : ${known.length ? num(known.at(-1)!) : "—"}. ${known.filter((b) => Math.abs(b) <= 0.1).length} mois sur ${known.length} dans la bande.`,
      })
    },
    frais() {
      const p = state.params
      body.innerHTML = `<div class="fees-layout">
        <section class="panel" aria-labelledby="scenario-title"><header class="panel-header"><h2 id="scenario-title">Votre scénario</h2><p class="unit" id="recalc-status" role="status"></p></header>
          <div class="controls">
            ${slider("spreadBps", "Spread bid-ask", p.spreadBps, !recalc)}
            ${slider("repoBps", "Coût du short (repo)", p.repoBps, !recalc)}
            ${slider("indexDivPct", "Dividende ajouté à l’indice", p.indexDivPct, !recalc || INDEX_DIV_LOCKED)}
          </div>
          <p class="small muted">${recalc ? "Les chiffres et les graphiques des autres onglets suivent ce scénario." : "Scénario préenregistré : le recalcul demande l’application en local (<code>npm run dev</code>)."} Le dividende reste à zéro, car la série de couverture réinvestit déjà les dividendes.</p>
        </section>
        <section class="panel" aria-labelledby="fees-title"><header class="panel-header panel-heading"><h2 id="fees-title">Frais annuels</h2>
          <label class="capital">Capital <input id="capital" type="number" inputmode="decimal" min="1" max="100000" step="1" value="${p.capitalEur / 1e6}"> M€</label></header><div id="fees"></div></section></div>`
      drawFees()
      let timer: ReturnType<typeof setTimeout> | undefined
      for (const name of ["spreadBps", "repoBps", "indexDivPct"] as const) {
        const input = $<HTMLInputElement>(`#${name}`)
        input.addEventListener("input", () => {
          state.params[name] = Number(input.value)
          $(`output[for="${name}"]`).textContent = sliderUnits[name](state.params[name])
          clearTimeout(timer)
          timer = setTimeout(() => void refreshCosts(), 250)
        })
      }
      const capital = $<HTMLInputElement>("#capital")
      capital.addEventListener("input", () => {
        const value = Number(capital.value)
        if (!Number.isFinite(value) || value <= 0) return
        state.params.capitalEur = value * 1e6
        drawFees()
      })
    },
    reglages() {
      body.innerHTML = `<section class="panel" aria-labelledby="settings-title"><header class="panel-header"><h2 id="settings-title">Réglages retenus</h2><p class="unit">figés ; choisis sur la période présentée</p></header>
        ${settings(list)}<p><a class="more" href="#parametres">Comparer avec les autres candidats dans la matrice</a></p></section>`
    },
    limites() {
      const all = [...new Set([strategies, ...list.map((s) => series[s.id]), state.costs].flatMap((r) => r?.limits ?? []))]
      const wf = list.filter((s) => s.stats.walkForwardSharpe !== undefined)
      const market = marketOf(series[state.id])
      body.innerHTML = `<section class="panel prose" aria-labelledby="limits-title"><h2 id="limits-title">Ce que ces chiffres ne disent pas</h2>
        <h3>Ils sont optimistes par construction</h3><p>Les réglages ont été choisis sur l’historique qui les évalue.${wf.length ? ` En les re-choisissant chaque année avec le seul passé, le Sharpe tombe à ${wf.map((s) => `${num(s.stats.walkForwardSharpe!)} pour ${s.id}`).join(" et ")}.` : ""}</p>
        <h3>Les sociétés disparues manquent</h3><p>L’univers est la composition actuelle du STOXX 600 (biais du survivant). ${list.some((s) => s.stats.sharpeCorrected !== undefined) ? `Net de ce biais, le Sharpe en échantillon est de ${list.map((s) => `${num(s.stats.sharpeCorrected!)} pour ${s.id}`).join(" et ")}. ` : ""}Référence des graphiques : ${escape(market.label.toLowerCase())}, ${escape(market.detail)}.</p>
        ${all.length ? `<h3>Précisions du moteur</h3><ul>${all.map((l) => `<li>${escape(l)}</li>`).join("")}</ul>` : ""}</section>`
    },
  }

  function drawFees() {
    const box = root.querySelector("#fees"), status = root.querySelector("#recalc-status")
    if (!box || !status) return
    status.textContent = state.pending ? "recalcul…" : state.error ? "" : recalc ? "recalculé par le moteur de frais" : "scénario par défaut"
    const c = state.costs, capital = state.params.capitalEur / 1e6
    if (!c) { box.innerHTML = `<p class="muted">${state.error ? `Frais indisponibles : ${escape(state.error)}` : "Chargement des frais…"}</p>`; return }
    const rows: [string, number][] = [
      [`Spread des titres, ${short(c.params.spreadBps)} bps`, c.costs.spread.pctPerYear],
      [`Marge du repo, ${num(c.params.repoBps, 0)} bps`, c.costs.repoMargin.pctPerYear],
      ["ESTER payé sur le repo", c.costs.repoEster.pctPerYear],
      ["Future de couverture", c.costs.hedge.pctPerYear],
    ]
    const max = Math.max(...rows.map((r) => r[1]), 1e-9)
    box.innerHTML = `<table class="fees-table"><thead><tr><th scope="col">Poste</th><td></td><th scope="col" class="number">% / an</th><th scope="col" class="number">M€ / an</th></tr></thead>
      <tbody>${rows.map(([label, value]) => `<tr><th scope="row">${label}</th><td class="bar-cell"><i class="cost-bar" style="width:${(value / max * 100).toFixed(1)}%"></i></td><td class="number">${num(value)}</td><td class="number">${num(percentToMillions(value, capital))}</td></tr>`).join("")}
      <tr class="total"><th scope="row">Total</th><td></td><td class="number">${num(c.costs.total.pctPerYear)}</td><td class="number">${num(percentToMillions(c.costs.total.pctPerYear, capital))}</td></tr></tbody></table>
      <p class="small muted">Le portefeuille échange ${num(c.turnover, 1)} fois son capital par an, achats et ventes compris.</p>
      ${provenance(c.source, "frais en % du capital par an ; M€ par an = % × capital ; rotation en multiple du capital par an", demo)}`
  }

  let controller: AbortController | undefined
  async function refreshCosts() {
    controller?.abort()
    const current = controller = new AbortController()
    state.pending = true
    drawFees()
    try {
      state.costs = await loadCosts(mode, state.id, state.params, current.signal)
      state.error = ""
    } catch (error) {
      if (current.signal.aborted) return
      state.costs = undefined
      state.error = error instanceof Error ? error.message : String(error)
    }
    if (current.signal.aborted || !root.isConnected) return
    state.pending = false
    drawFrame()
    if (state.tab === "frais") drawFees()
    else if (state.tab === "limites" || !isDefault()) draw[state.tab]()
  }

  function go() {
    const [, id, tab] = location.hash.slice(1).split("/")
    const nextId = list.find((s) => s.id === id)?.id ?? currentStrategy()
    const changed = nextId !== state.id || !state.costs
    state.id = nextId
    state.tab = tab && tab in TABS ? tab as Tab : "performance"
    rememberStrategy(nextId)
    if (changed) state.costs = undefined
    drawFrame()
    draw[state.tab]()
    if (changed) void refreshCosts()
  }

  $("#st-reset").addEventListener("click", () => {
    state.params = { ...initialParams(), capitalEur: state.params.capitalEur }
    drawFrame()
    draw[state.tab]()
    void refreshCosts()
  })

  let lastWidth = root.clientWidth
  const observer = new ResizeObserver(() => {
    if (root.clientWidth === lastWidth) return
    lastWidth = root.clientWidth
    if (state.tab === "performance" || state.tab === "risque") draw[state.tab]()
  })
  observer.observe(root)
  teardown = () => { observer.disconnect(); controller?.abort() }
  mounted = { root, go }
  go()
}

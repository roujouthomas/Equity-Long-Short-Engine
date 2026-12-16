// Onglet « Portefeuille » (issue #10) : positions de A ou B mois par mois, attribution, alerte sur les shorts,
// perf cumulée et relative face au STOXX 600. Adresse : #portefeuille/A/2025-07.
import { escape } from "../format.ts"
import type { ApiEnvelope, Attribution, CompositionResponse, Holding, PositionsResponse, SeriesResponse, StrategyId } from "../types.ts"
import { getSelection, type Selection } from "../selection.ts"
import {
  loadComposition, loadPositions, strategiesData, type CandidateRef, type Loaded,
} from "../strategies/api.ts"
import { baseValue, previousMonth } from "../strategies/calc.ts"
import { attachReadout, lineChart, monthName, type LineSeries } from "../strategies/charts.ts"
import { pct } from "../strategies/view.ts"
import { attributionOf, compound, relative, SHORT_LOSS_ALERT, shortRisk, trimmedIntraMonth } from "./calc.ts"

export const ROUTE = "portefeuille"
export const isPortfolioRoute = (hash: string) => hash === ROUTE || hash.startsWith(`${ROUTE}/`)

const decimal = (digits: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const fmt = [decimal(0), decimal(1), decimal(2)] as const
const minus = (text: string) => text.replace("-", "−")
const num = (value: number, digits: 0 | 1 | 2 = 2, signed = false) =>
  Number.isFinite(value) ? `${signed && value > 0 ? "+" : ""}${minus(fmt[digits].format(value))}` : "—"
/** Contribution en décimal du capital → points de % (−0,2659 → « −26,59 pts »). */
const pts = (value: number, digits: 0 | 1 | 2 = 2) => `${num(value * 100, digits, true)} pts`
const tone = (value: number) => value > 0 ? "up" : value < 0 ? "down" : ""
const dayFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" })
const day = (iso: string) => Number.isFinite(Date.parse(iso)) ? dayFormat.format(new Date(iso)) : iso
const TR_LABEL = "STOXX 600 dividendes réinvestis (ETF)"
const PRICE_LABEL = "STOXX 600 indice de prix"

/** A, B (pré-calculées) ou le candidat choisi dans l’onglet Paramètres (calculé à la demande). */
type Ref = StrategyId | "choisi"
const CHOSEN = "choisi" as const

function parseRoute(hash: string): { id?: Ref; month?: string } {
  const [, id, month] = hash.split("/")
  return { id: id === "A" || id === "B" || id === CHOSEN ? id : undefined, month: month && /^\d{4}-\d{2}$/.test(month) ? month : undefined }
}

const choiceStamp = (c: Selection | null) => c ? `${c.key}|${c.spreadBps}|${c.capPct}|${c.chosenAt}` : ""

let current: { go: (id?: Ref, month?: string) => void; root: HTMLElement; stamp: string } | undefined
let teardown: (() => void) | undefined

export function renderPortfolio(content: HTMLElement) {
  const route = parseRoute(location.hash.slice(1))
  // Déjà affiché : on change seulement de stratégie ou de mois (pas de rechargement de la page).
  const chosen = getSelection()
  if (current && current.root.isConnected && content.contains(current.root) && current.stamp === choiceStamp(chosen)) {
    current.go(route.id, route.month)
    return
  }
  teardown?.()
  content.setAttribute("aria-busy", "true")
  content.innerHTML = '<p role="status">Chargement du portefeuille…</p>'
  void strategiesData().then((loaded) => {
    if (!content.isConnected || !isPortfolioRoute(location.hash.slice(1))) return
    const id = route.id === CHOSEN && !chosen ? "A" : route.id ?? (chosen ? CHOSEN : "A")
    mount(content, loaded, chosen, id, route.month)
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

const legend = (items: { label: string; tone: string; dashed?: boolean }[]) =>
  `<ul class="legend">${items.map((s) => `<li><i class="key ${s.tone}${s.dashed ? " dashed" : ""}" aria-hidden="true"></i>${escape(s.label)}</li>`).join("")}</ul>`

function mount(content: HTMLElement, loaded: Loaded, chosen: Selection | null, initialId: Ref, initialMonth?: string) {
  const { mode, strategies, series } = loaded
  // Le candidat choisi vient d’une composition figée : backend local, ou démo publiée si le candidat a été figé.
  const reachable = mode !== "demo"
  const candidate: CandidateRef | null = chosen ? { key: chosen.key, spreadBps: chosen.spreadBps, capPct: chosen.capPct } : null
  const seriesOf: Partial<Record<Ref, SeriesResponse>> = { A: series.A, B: series.B }
  let composition: CompositionResponse | undefined
  const demo = mode === "demo"
  const months = series.A.months
  const state = {
    k: Math.max(0, initialMonth ? months.indexOf(initialMonth) : months.length - 1),
    id: initialId as Ref,
    positions: undefined as PositionsResponse | undefined,
    error: undefined as string | undefined,
  }
  if (initialMonth && !months.includes(initialMonth)) state.k = months.length - 1
  // Hors backend local, le candidat choisi ne peut pas être calculé : on montre A.
  if (state.id === CHOSEN && (!reachable || !chosen)) state.id = "A"
  const attributions: Partial<Record<Ref, Attribution>> = {}
  const name = (id: Ref) => id === CHOSEN ? "Candidat choisi" : strategies.strategies.find((s) => s.id === id)?.name ?? `Stratégie ${id}`
  const capPct = () => state.id === CHOSEN && chosen ? chosen.capPct : 10
  const chosenButton = chosen
    ? `<button type="button" data-strategy="${CHOSEN}" aria-pressed="${state.id === CHOSEN}" ${reachable ? "" : "disabled"} title="${escape(chosen.key)}">Candidat choisi${chosen.strategy ? ` (= ${chosen.strategy})` : ""}</button>`
    : `<a class="choice-link" href="#parametres">Choisir un autre candidat dans Paramètres</a>`
  const chosenNote = chosen ? `<p class="notice compact" id="pf-chosen" role="note" ${state.id === CHOSEN ? "" : "hidden"}><strong>Candidat choisi dans <a href="#parametres">Paramètres</a></strong> :
      poids ${chosen.weights.lowRisk} / ${chosen.weights.dividendYield} / ${chosen.weights.momentum} %, ${escape(chosen.structure.volDefinition)}, ${escape(chosen.structure.momentumDefinition)},
      réduction du risque ${escape(chosen.riskReduction)}, spread ${num(chosen.spreadBps, 1)} bps, plafond ${num(chosen.capPct, 0)} % par titre.
      Clé <code>${escape(chosen.key)}</code>. Calculé ici avec le moteur quotidien exact : les chiffres peuvent différer un peu de la grille, faite en approximation mensuelle.
      ${reachable ? "" : "<br><strong>Indisponible ici</strong> : l’API ne répond pas. Lancer le backend local (<code>npm run dev</code>)."}</p>` : ""
  const yearsOf = [...new Set(months.map((m) => m.slice(0, 4)))]

  const banner = demo
    ? `<p class="notice demo-notice" role="note"><strong>Données de démonstration.</strong> L’API ne répond pas : positions et attribution tirées de <code>long_short_stoxx600/resultats/positions_v3.json</code>.</p>`
    : mode === "prerecorded" ? `<p class="notice" role="note"><strong>Positions préenregistrées</strong> : JSON statiques produits au build.</p>` : ""

  content.innerHTML = `
    <div class="portfolio" data-view="portfolio">
      <div class="heading"><div><h1>Portefeuille</h1><p>Positions mois par mois et performance face au STOXX 600 · après frais · ${months[0]} → ${months.at(-1)}</p></div></div>
      ${banner}
      <div class="portfolio-bar">
        <div class="segments strategy-choice" role="group" aria-label="Stratégie">
          ${strategies.strategies.map((s) => `<button type="button" data-strategy="${s.id}" aria-pressed="${s.id === state.id}">${escape(s.name)}</button>`).join("")}
          ${chosenButton}
        </div>
        <div class="month-nav" role="group" aria-label="Mois de détention">
          <button type="button" data-step="-1" aria-label="Mois précédent">←</button>
          <label class="visually-hidden" for="pf-month">Mois de détention</label>
          <select id="pf-month">${yearsOf.map((y) => `<optgroup label="${y}">${months.map((m, i) => m.startsWith(y) ? `<option value="${i}">${escape(monthName(m))}</option>` : "").join("")}</optgroup>`).join("")}</select>
          <button type="button" data-step="1" aria-label="Mois suivant">→</button>
          <button type="button" id="pf-worst">Pire mois</button>
          <button type="button" id="pf-last">Dernier mois</button>
        </div>
      </div>
      ${chosenNote}
      <dl class="metrics" id="pf-metrics"></dl>
      <div id="pf-alert" aria-live="polite"></div>
      <div class="portfolio-grid">
        <section class="panel" id="pf-attribution" aria-labelledby="pf-attribution-title"></section>
        <div class="chart-grid">
          <figure class="panel chart-panel" id="pf-value"></figure>
          <figure class="panel chart-panel" id="pf-relative"></figure>
        </div>
      </div>
      <div class="holdings-grid" id="pf-holdings"></div>
      <section class="panel" id="pf-moves" aria-labelledby="pf-moves-title"></section>
    </div>`

  const root = content.querySelector<HTMLElement>(".portfolio")!
  const select = root.querySelector<HTMLSelectElement>("#pf-month")!
  const month = () => months[state.k]!
  const s = () => seriesOf[state.id]!
  const returns = () => s().returns
  const market = () => s().stoxx600Tr ?? s().stoxx600

  function syncHash() {
    const hash = `#${ROUTE}/${state.id}/${month()}`
    if (location.hash !== hash) history.replaceState(null, "", hash)
    document.title = `Workshop · Portefeuille ${state.id} · ${monthName(month())}`
  }

  async function attribution(id: Ref): Promise<Attribution | undefined> {
    if (attributions[id]) return attributions[id]
    const a = seriesOf[id]?.attribution ?? (demo && id !== CHOSEN ? (await import("../strategies/demo/positions.ts")).demoAttribution(id) : undefined)
    if (a) attributions[id] = a
    return a
  }

  function drawMetrics() {
    const k = state.k, r = returns()[k]!, tr = market()[k]!, price = s().stoxx600[k]!
    const cumS = compound(returns(), 0, k), cumTr = compound(market(), 0, k)
    const p = state.positions
    const risk = p ? shortRisk(p.holdings) : undefined
    const worst = risk?.losers[0] ?? (p ? [...p.holdings].filter((h) => h.side === "short").sort((a, b) => a.contribution - b.contribution)[0] : undefined)
    const items: [string, string, string][] = [
      ["Rendement du mois", `<span class="${tone(r)}">${pct(r, 1, true)}</span>`, `STOXX 600 : ${pct(tr, 1, true)} (div. réinvestis) · ${pct(price, 1, true)} (prix)`],
      [`Depuis ${monthName(months[0]!)}`, `<span class="${tone(cumS)}">${pct(cumS, 0, true)}</span>`, `STOXX 600 div. réinvestis : ${pct(cumTr, 0, true)}`],
      ["Exposition", p ? `${num(p.summary.longPct, 0)} % / ${num(p.summary.shortPct, 0)} %` : "…",
        p ? `long / short · future : ${num(p.hedge.notionalPct, 0, true)} % du capital (${p.hedge.notionalPct >= 0 ? "acheté" : "vendu"})` : "chargement"],
      ["Pire short du mois", worst ? `<span class="${tone(worst.contribution)}">${pts(worst.contribution, 1)}</span>` : "…",
        worst ? `${escape(worst.name)} · ${pct(worst.returnEur, 0, true)} sur le mois` : "chargement"],
    ]
    root.querySelector("#pf-metrics")!.innerHTML = items.map(([n, v, d]) =>
      `<div class="metric"><dt>${n}</dt><dd>${v}</dd><dd class="metric-detail">${d}</dd></div>`).join("")
  }

  function drawAlert() {
    const box = root.querySelector<HTMLElement>("#pf-alert")!
    const p = state.positions
    if (!p) { box.innerHTML = ""; return }
    const risk = shortRisk(p.holdings)
    const largest = risk.largest
    const concentration = largest
      ? `Plus gros short : ${escape(largest.name)}, ${num(largest.weightPct, 1)} % du capital. S’il doublait, perte de ${num(-risk.lossIfLargestDoubles * 100, 1)} points. Les 5 plus gros shorts pèsent ${num(risk.top5Pct, 1)} %.`
      : ""
    const detail = `<span class="muted"> Seuil : un short qui coûte plus de ${num(SHORT_LOSS_ALERT * 100, 0)} points dans le mois. Pas de stop-loss ni de coût d’emprunt par titre dans le modèle.</span>`
    box.innerHTML = risk.losers.length
      ? `<div class="alert" role="alert"><strong>Short concentré :</strong> ${risk.losers.map((h) =>
          `${escape(h.name)} (${escape(h.ticker)}) coûte <b>${pts(h.contribution, 1)}</b> au portefeuille, pour ${num(h.weightPct, 1)} % du capital et un cours à ${pct(h.returnEur, 0, true)} sur le mois${h.monthsHeld === 1 ? ", entré ce mois-ci" : ""}`).join(" ; ")}. ${concentration}${detail}</div>`
      : `<p class="notice compact quiet" role="note">Aucun short ne coûte plus de ${num(SHORT_LOSS_ALERT * 100, 0)} points ce mois-ci. ${concentration}</p>`
  }

  async function drawAttribution() {
    const panel = root.querySelector<HTMLElement>("#pf-attribution")!
    const id = state.id, k = state.k
    if (!seriesOf[id]) return
    const a = await attribution(id)
    if (id !== state.id || k !== state.k) return
    const header = `<header class="panel-header panel-heading"><h2 id="pf-attribution-title">D’où vient le rendement de ${escape(monthName(month()))}</h2><span class="unit">points de % du capital</span></header>`
    if (!a) {
      panel.innerHTML = `${header}<p class="muted">Attribution indisponible : l’API ne fournit pas encore <code>attribution</code>.</p>`
      return
    }
    const { lines, total, gap } = attributionOf(a, returns()[k]!, k)
    const scale = Math.max(...lines.map((l) => Math.abs(l.value)), Math.abs(total), 1e-9)
    const bar = (v: number) => `<span class="attr-track" aria-hidden="true"><i class="${v < 0 ? "neg" : "pos"}" style="${v < 0 ? "right" : "left"}:50%;width:${(Math.abs(v) / scale * 50).toFixed(2)}%"></i></span>`
    panel.innerHTML = `${header}
      <table class="attr-table"><tbody>
        ${lines.map((l) => `<tr><th scope="row">${escape(l.label)}</th><td class="bar-cell">${bar(l.value)}</td><td class="number ${tone(l.value)}">${pts(l.value)}</td></tr>`).join("")}
        <tr class="total"><th scope="row">Rendement net du mois</th><td class="bar-cell">${bar(total)}</td><td class="number ${tone(total)}">${pts(total)}</td></tr>
      </tbody></table>
      <p class="muted small">Écart entre le total et la somme des postes : ${pts(gap, 2).replace(/^[+−]?0,00/, "0,00")} (arrondis à 6 décimales). Taux sans risque crédité jour par jour sur la valeur du portefeuille.</p>
      ${provenance(s().source, "points de % du capital du début du mois ; long + short + couverture + taux sans risque − repo − frais = rendement net ; postes tirés de resultats/positions_v3.json (module moteur)", demo)}`
  }

  function drawCharts() {
    if (!seriesOf[state.id]) return
    const panels = root.querySelectorAll<HTMLElement>(".portfolio-grid .chart-panel")
    const width = Math.floor(panels[0]!.clientWidth)
    if (width <= 0) return
    const narrow = width < 520
    const axis = [previousMonth(months[0]!), ...months]
    const id = state.id, toneId = id === "B" ? "s-b" : "s-a"
    const value = baseValue(returns()), tr = baseValue(market()), price = baseValue(s().stoxx600)
    const mark = state.k + 1
    const vf = (v: number) => num(v, 0)

    const valueSeries: LineSeries[] = [
      { label: name(id), values: value, tone: toneId },
      { label: TR_LABEL, values: tr, tone: "s-index", dashed: true },
      { label: PRICE_LABEL, values: price, tone: "s-universe", dashed: true },
    ]
    const valueFigure = root.querySelector<HTMLElement>("#pf-value")!
    valueFigure.innerHTML = `
      <header class="panel-header"><h2>Performance cumulée face au STOXX 600</h2><p class="unit">base 100 fin 2010 · échelle logarithmique · trait vertical = mois choisi</p></header>
      ${legend(valueSeries)}
      <p class="readout" aria-hidden="true">Fin ${escape(monthName(month()))} : ${escape(name(id))} ${vf(value[mark]!)} · div. réinvestis ${vf(tr[mark]!)} · prix ${vf(price[mark]!)}</p>
      ${lineChart({ width, height: narrow ? 220 : 260, months: axis, series: valueSeries, log: true, marker: mark, format: vf,
        label: `Valeur base 100 de ${name(id)} : ${vf(value[mark]!)} fin ${monthName(month())}, contre ${vf(tr[mark]!)} pour le ${TR_LABEL} et ${vf(price[mark]!)} pour le ${PRICE_LABEL}` })}
      ${provenance(s().source, "valeur base 100 calculée à partir des rendements mensuels en décimal", demo)}`
    attachReadout(valueFigure, axis, valueSeries, vf)

    const relTr = relative(value, tr), relPrice = relative(value, price)
    const relSeries: LineSeries[] = [
      { label: `Contre ${TR_LABEL}`, values: relTr, tone: toneId },
      { label: `Contre ${PRICE_LABEL}`, values: relPrice, tone: "s-universe", dashed: true },
    ]
    const rf = (v: number) => pct(v, 0, true)
    const relFigure = root.querySelector<HTMLElement>("#pf-relative")!
    relFigure.innerHTML = `
      <header class="panel-header"><h2>Performance relative</h2><p class="unit">valeur de la stratégie ÷ valeur de l’indice − 1, en %</p></header>
      ${legend(relSeries)}
      <p class="readout" aria-hidden="true">Fin ${escape(monthName(month()))} : ${rf(relTr[mark]!)} contre les dividendes réinvestis · ${rf(relPrice[mark]!)} contre le prix</p>
      ${lineChart({ width, height: narrow ? 180 : 200, months: axis, series: relSeries, zero: true, marker: mark, format: rf,
        label: `Performance relative de ${name(id)} fin ${monthName(month())} : ${rf(relTr[mark]!)} contre le ${TR_LABEL}` })}
      ${provenance(s().source, "écart relatif en % entre les valeurs base 100", demo)}`
    attachReadout(relFigure, axis, relSeries, (v) => pct(v, 1, true))
  }

  function holdingsTable(side: "long" | "short", p: PositionsResponse, losers: Set<string>) {
    const rows = p.holdings.filter((h) => h.side === side).sort((a, b) => b.weightPct - a.weightPct)
    const weight = rows.reduce((a, h) => a + h.weightPct, 0), contribution = rows.reduce((a, h) => a + h.contribution, 0)
    const title = side === "long" ? `${rows.length} longs` : `${rows.length} shorts`
    const row = (h: Holding) => `<tr class="${losers.has(h.ticker) ? "alert-row" : ""}">
      <th scope="row"><span class="holding-name">${escape(h.name)}</span>${h.monthsHeld === 1 && state.k > 0 ? ' <span class="badge">entré</span>' : ""}<small class="ticker">${escape(h.ticker)}</small></th>
      <td class="classification">${escape(h.sector)}</td><td class="classification">${escape(h.country)}</td>
      <td class="number">${num(h.weightPct, 2)} %</td>
      <td class="number ${tone(h.returnEur)}">${pct(h.returnEur, 1, true)}</td>
      <td class="number ${tone(h.contribution)}">${pts(h.contribution)}${trimmedIntraMonth(h) ? '<sup class="trim-mark" title="Ligne rognée au plafond en cours de mois">*</sup>' : ""}</td>
      <td class="number">${h.monthsHeld}</td></tr>`
    const trimmed = rows.filter((h) => trimmedIntraMonth(h))
    return `<section class="panel" aria-labelledby="pf-${side}-title">
      <header class="panel-header panel-heading"><h2 id="pf-${side}-title">${title}</h2><span class="unit">poids au rebalancement du ${escape(day(p.rebalanceDate))}</span></header>
      <div class="table-scroll" tabindex="0" role="region" aria-label="Jambe ${side === "long" ? "longue" : "short"}">
        <table class="holdings-table"><thead><tr><th scope="col">Titre</th><th scope="col" class="classification">Secteur</th><th scope="col" class="classification">Pays</th>
          <th scope="col" class="number">Poids</th><th scope="col" class="number">Rdt du mois</th><th scope="col" class="number">Contribution</th><th scope="col" class="number" title="Mois consécutifs dans la jambe, mois courant compris">Mois</th></tr></thead>
        <tbody>${rows.map(row).join("")}</tbody>
        <tfoot><tr><th scope="row">Total de la jambe</th><td class="classification"></td><td class="classification"></td><td class="number">${num(weight, 1)} %</td><td></td>
          <td class="number ${tone(contribution)}">${pts(contribution)}</td><td></td></tr></tfoot></table>
      </div>
      ${trimmed.length ? `<p class="muted small trim-note">* Ligne rognée au plafond de ${num(capPct(), 0)} % du capital en cours de mois : le moteur suit les poids jour par jour et réduit la ligne dès qu’elle dépasse le plafond. Sa contribution n’est donc plus poids × rendement (${trimmed.map((h) => `${escape(h.name)} : ${pts(h.contribution, 1)} au lieu de ${pts((h.side === "long" ? 1 : -1) * h.weightPct / 100 * h.returnEur, 1)}`).join(" ; ")}).</p>` : ""}
    </section>`
  }

  function drawHoldings() {
    const box = root.querySelector<HTMLElement>("#pf-holdings")!
    const moves = root.querySelector<HTMLElement>("#pf-moves")!
    const p = state.positions
    if (!p) {
      box.innerHTML = `<p class="muted" role="status">${state.error ? `Positions indisponibles : ${escape(state.error)}` : "Chargement des positions…"}</p>`
      moves.innerHTML = ""
      return
    }
    const losers = new Set(shortRisk(p.holdings).losers.map((h) => h.ticker))
    box.innerHTML = `${holdingsTable("long", p, losers)}${holdingsTable("short", p, losers)}
      <div class="holdings-note">${provenance(p.source, "poids en % du capital ; rendement du titre sur le mois en devise locale (issue #17), dividende compris ; contribution en points de % du capital, poids suivis jour par jour", demo)}</div>`
    const names = new Map(p.holdings.map((h) => [h.ticker, h.name]))
    const list = (items: { ticker: string; name?: string; side: string }[], label: string) => items.length
      ? `<ul class="move-list">${items.map((m) => `<li><span class="side ${m.side}">${m.side === "long" ? "long" : "short"}</span> ${escape(m.name ?? names.get(m.ticker) ?? m.ticker)} <small class="ticker inline">${escape(m.ticker)}</small></li>`).join("")}</ul>`
      : `<p class="muted">${label}</p>`
    moves.innerHTML = `
      <header class="panel-header panel-heading"><h2 id="pf-moves-title">Mouvements au rebalancement du ${escape(day(p.rebalanceDate))}</h2><span class="unit">par rapport à ${escape(state.k > 0 ? monthName(months[state.k - 1]!) : "rien : premier mois")}</span></header>
      <div class="moves-grid">
        <div><h3>Entrés (${p.entered.length})</h3>${list(p.entered, "Aucun.")}</div>
        <div><h3>Sortis (${p.exited.length})</h3>${list(p.exited, "Aucun.")}</div>
      </div>`
  }

  let controller: AbortController | undefined
  /** Rien à afficher tant que la série du candidat choisi n’est pas calculée : un seul message, le reste vidé. */
  function pending(message: string) {
    root.querySelector("#pf-metrics")!.innerHTML = `<p class="muted" role="status">${escape(message)}</p>`
    for (const id of ["#pf-alert", "#pf-attribution", "#pf-value", "#pf-relative", "#pf-holdings", "#pf-moves"]) root.querySelector(id)!.innerHTML = ""
  }

  async function refresh() {
    controller?.abort()
    const ctl = controller = new AbortController()
    state.positions = undefined
    state.error = undefined
    syncHash()
    select.value = String(state.k)
    root.querySelector<HTMLButtonElement>('[data-step="-1"]')!.disabled = state.k === 0
    root.querySelector<HTMLButtonElement>('[data-step="1"]')!.disabled = state.k === months.length - 1
    root.querySelectorAll<HTMLButtonElement>("[data-strategy]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.strategy === state.id)))
    root.querySelector("#pf-chosen")?.toggleAttribute("hidden", state.id !== CHOSEN)
    if (!seriesOf[state.id]) {
      pending("Chargement de la composition du candidat choisi… (quelques secondes si le moteur la calcule)")
      try {
        const c = await loadComposition(candidate!, ctl.signal)
        if (c.series.months.join() !== months.join()) throw new Error("ses mois ne sont pas ceux de A et B")
        if (c.positions.length !== months.length) throw new Error("positions incomplètes")
        composition = c
        seriesOf[CHOSEN] = { source: c.source, units: c.units, limits: c.limits, strategy: c.key, engine: c.engine, ...c.series } as SeriesResponse
      } catch (error) {
        if (ctl.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        pending(mode === "prerecorded"
          ? `Candidat choisi absent de la démo publiée : seuls A, B et les candidats figés (python3 -m backend --freeze) y sont servis. Lancer le backend local (npm run dev) pour les autres. Détail : ${message}`
          : `Candidat choisi indisponible : ${message}`)
        return
      }
      if (ctl.signal.aborted || !root.isConnected) return
    }
    drawMetrics(); drawAlert(); drawCharts(); drawHoldings(); void drawAttribution()
    try {
      const p = state.id === CHOSEN
        ? { source: composition!.source, units: composition!.units, limits: composition!.limits, strategy: composition!.key, ...composition!.positions[state.k]! } as PositionsResponse
        : await loadPositions(mode, state.id as StrategyId, month(), ctl.signal)
      if (ctl.signal.aborted) return
      state.positions = p
    } catch (error) {
      if (ctl.signal.aborted) return
      state.error = error instanceof Error ? error.message : String(error)
    }
    if (!root.isConnected) return
    drawMetrics(); drawAlert(); drawHoldings()
  }

  function go(id?: Ref, monthValue?: string) {
    const k = monthValue ? months.indexOf(monthValue) : -1
    const nextId = id ?? state.id, nextK = k >= 0 ? k : state.k
    if (nextId === state.id && nextK === state.k && (state.positions || !state.error)) return
    state.id = nextId; state.k = nextK
    void refresh()
  }

  root.querySelectorAll<HTMLButtonElement>("[data-strategy]").forEach((b) =>
    b.addEventListener("click", () => { state.id = b.dataset.strategy as Ref; void refresh() }))
  root.querySelectorAll<HTMLButtonElement>("[data-step]").forEach((b) =>
    b.addEventListener("click", () => {
      state.k = Math.min(months.length - 1, Math.max(0, state.k + Number(b.dataset.step)))
      void refresh()
    }))
  select.addEventListener("change", () => { state.k = Number(select.value); void refresh() })
  root.querySelector("#pf-worst")!.addEventListener("click", () => {
    if (!seriesOf[state.id]) return
    const r = returns()
    state.k = r.indexOf(Math.min(...r))
    void refresh()
  })
  root.querySelector("#pf-last")!.addEventListener("click", () => { state.k = months.length - 1; void refresh() })

  let lastWidth = 0
  const observer = new ResizeObserver(() => {
    const w = root.clientWidth
    if (w !== lastWidth) { lastWidth = w; drawCharts() }
  })
  observer.observe(root)
  current = { go, root, stamp: choiceStamp(chosen) }
  teardown = () => { observer.disconnect(); controller?.abort(); current = undefined }
  void refresh()
}

export const stopPortfolio = () => teardown?.()

// Onglet « Client » (issue #11) : questionnaire de profil de risque, recommandation et rapport A4 exportable en PDF
// par l’impression du navigateur (window.print), sans dépendance. Les données viennent de l’API du moteur,
// des JSON du build ou de la démo, comme l’onglet Stratégies (strategiesData).
import { escape } from "../format.ts"
import { pillarLabel, pillarNames, weightsLabel } from "../labels.ts"
import { short, skeleton } from "../ui.ts"
import { getSelection } from "../selection.ts"
import { costBounds, loadCosts, strategiesData, type Loaded } from "../strategies/api.ts"
import { baseValue, calendarYearReturns, drawdown, previousMonth } from "../strategies/calc.ts"
import { barChart, lineChart, monthName } from "../strategies/charts.ts"
import type { CostsResponse, StrategyId, StrategySummary } from "../types.ts"
import {
  OBJECTIVE_LABELS, PROFILE_LABELS, recommend, RULE, type ClientAnswers, type Objective,
} from "./profile.ts"
import { eurPerYear, euros, reportStats, type ReportStats } from "./stats.ts"

export const CLIENT_ROUTE = "client"

const STOXX_TR_LABEL = "STOXX 600 dividendes réinvestis (ETF)"
const STOXX_PRICE_LABEL = "STOXX 600 indice de prix"
const BENCH_LABEL = "Indice maison"

const decimal = (digits: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
const fmt = { 0: decimal(0), 1: decimal(1), 2: decimal(2) }
const minus = (text: string) => text.replace("-", "−")
const pct = (value: number, digits: 0 | 1 | 2 = 1, signed = false) =>
  Number.isFinite(value) ? `${signed && value > 0 ? "+" : ""}${minus(fmt[digits].format(value * 100))} %` : "—"
const num = (value: number, digits: 0 | 1 | 2 = 2) => Number.isFinite(value) ? minus(fmt[digits].format(value)) : "—"
const longDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" })
const isoDay = (iso: string) => Number.isFinite(Date.parse(iso)) ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso)) : iso

type Choice = "recommended" | StrategyId

/** Réponses du formulaire. Gardées en mémoire seulement : le nom du client n’est pas écrit dans le navigateur. */
type Form = ClientAnswers & { clientName: string; preparedBy: string; capitalEur: number; choice: Choice }

const form: Form = {
  clientName: "",
  preparedBy: "",
  capitalEur: 1_000_000,
  horizonYears: 5,
  maxLossPct: 15,
  objective: "balanced",
  choice: "recommended",
}

const costCache = new Map<StrategyId, Promise<CostsResponse>>()
const REFERENCE_CAPITAL_EUR = 100e6

export function renderClient(content: HTMLElement) {
  content.setAttribute("aria-busy", "true")
  content.innerHTML = skeleton("Chargement des stratégies…")
  void strategiesData().then((loaded) => {
    if (!content.isConnected || location.hash.slice(1) !== CLIENT_ROUTE) return
    mount(content, loaded)
  }).finally(() => content.setAttribute("aria-busy", "false"))
}

const radio = (name: string, value: string, label: string, checked: boolean) =>
  `<label class="choice"><input type="radio" name="${name}" value="${value}" ${checked ? "checked" : ""}> ${label}</label>`

function mount(content: HTMLElement, loaded: Loaded) {
  const { mode, strategies, series } = loaded
  const demo = mode === "demo"
  const summary = (id: StrategyId) => strategies.strategies.find((s) => s.id === id)!
  const stats: Record<StrategyId, ReportStats> = {
    A: reportStats(series.A.returns, series.A.riskFree),
    B: reportStats(series.B.returns, series.B.riskFree),
  }
  const maxDrawdowns = { A: stats.A.maxDrawdown, B: stats.B.maxDrawdown }
  const chosen = getSelection()
  const volTargetB = summary("B").params.volTargetPct

  content.innerHTML = `
    <div class="heading no-print"><div><h1>Rapport client</h1><p>Répondez au questionnaire : le rapport A4 se met à jour à côté</p></div></div>
    ${chosen && !chosen.strategy ? `<p class="notice no-print">Le rapport présente A ou B. Votre candidat (${weightsLabel(chosen.weights)}) est suivi dans <a href="#portefeuille/choisi">Portefeuille</a>.</p>` : ""}
    <div class="client-layout">
      <form class="client-form no-print" aria-labelledby="profile-title">
        <h2 id="profile-title">Profil du client</h2>
        <label class="field">Nom du client <input name="clientName" autocomplete="off" value="${escape(form.clientName)}" placeholder="facultatif"></label>
        <label class="field">Préparé par <input name="preparedBy" autocomplete="off" value="${escape(form.preparedBy)}" placeholder="facultatif"></label>
        <label class="field">Montant investi (EUR) <input name="capitalEur" type="number" min="10000" step="10000" inputmode="numeric" value="${form.capitalEur}"></label>
        <label class="control"><span>Horizon de placement <output name="horizonOut">${form.horizonYears} ans</output></span>
          <input name="horizonYears" type="range" min="1" max="15" step="1" value="${form.horizonYears}">
          <span class="range-ends" aria-hidden="true"><span>1 an</span><span>15 ans</span></span></label>
        <label class="control"><span>Perte maximale acceptable <output name="lossOut">−${form.maxLossPct} %</output></span>
          <input name="maxLossPct" type="range" min="5" max="40" step="1" value="${form.maxLossPct}">
          <span class="range-ends" aria-hidden="true"><span>−5 %</span><span>−40 %</span></span></label>
        <fieldset><legend>Objectif</legend>
          ${(Object.keys(OBJECTIVE_LABELS) as Objective[]).map((o) => radio("objective", o, OBJECTIVE_LABELS[o], form.objective === o)).join("")}
        </fieldset>
        <div class="recommendation" id="recommendation" role="status" aria-live="polite"></div>
        <fieldset><legend>Stratégie présentée</legend>
          ${radio("choice", "recommended", "Recommandée", form.choice === "recommended")}
          ${radio("choice", "A", "A", form.choice === "A")}
          ${radio("choice", "B", "B", form.choice === "B")}
        </fieldset>
        <details class="rule"><summary>Règle de recommandation</summary>
          <ul>
            <li><strong>Prudent → B</strong>${volTargetB === null ? "" : ` (cible de volatilité ${short(volTargetB)} %/an)`} : horizon &lt; ${RULE.prudentHorizonYears} ans ou perte acceptable &lt; ${RULE.prudentMaxLossPct} %.</li>
            <li><strong>Dynamique → A</strong> : horizon ≥ ${RULE.dynamicHorizonYears} ans, perte acceptable ≥ ${RULE.dynamicMaxLossPct} % et objectif de performance.</li>
            <li><strong>Équilibré → B</strong> : tous les autres cas.</li>
            <li>Alerte si la perte acceptable est plus faible que le max drawdown historique de la stratégie.</li>
          </ul>
          <p class="muted">Code : <code>frontend/client/profile.ts</code>, testé dans <code>profile.test.ts</code>.</p>
        </details>
        <button type="button" id="print" class="print-button">Exporter en PDF</button>
        <p class="small muted">Ouvre l’impression du navigateur : choisissez « Enregistrer au format PDF », format A4.</p>
      </form>
      <article class="report" id="report" aria-label="Rapport client"></article>
    </div>`

  const formEl = content.querySelector<HTMLFormElement>(".client-form")!
  const reportEl = content.querySelector<HTMLElement>("#report")!
  const recoEl = content.querySelector<HTMLElement>("#recommendation")!
  let costsToken = 0

  const update = () => {
    const data = new FormData(formEl)
    form.clientName = String(data.get("clientName") ?? "").trim()
    form.preparedBy = String(data.get("preparedBy") ?? "").trim()
    const capital = Number(data.get("capitalEur"))
    form.capitalEur = Number.isFinite(capital) && capital > 0 ? capital : form.capitalEur
    form.horizonYears = Number(data.get("horizonYears"))
    form.maxLossPct = Number(data.get("maxLossPct"))
    form.objective = data.get("objective") as Objective
    form.choice = data.get("choice") as Choice
    formEl.querySelector<HTMLOutputElement>("[name=horizonOut]")!.value = `${form.horizonYears} an${form.horizonYears > 1 ? "s" : ""}`
    formEl.querySelector<HTMLOutputElement>("[name=lossOut]")!.value = `−${form.maxLossPct} %`

    const reco = recommend(form, maxDrawdowns, volTargetB)
    const id = form.choice === "recommended" ? reco.strategy : form.choice
    recoEl.innerHTML = `<p>Profil <strong>${PROFILE_LABELS[reco.profile]}</strong> → stratégie <strong>${reco.strategy}</strong></p>
      ${reco.lossExceeded ? `<p class="warning">La perte historique de ${reco.strategy} (${pct(maxDrawdowns[reco.strategy])}) dépasse la perte acceptable (−${form.maxLossPct} %).</p>` : ""}
      ${id !== reco.strategy ? `<p class="warning">Le rapport présente ${id}, différente de la recommandation.</p>` : ""}`

    reportEl.innerHTML = report(loaded, summary(id), stats, form, reco, id)
    const token = ++costsToken
    // Frais demandés une fois par stratégie : le % du capital ne dépend pas du montant ; les EUR sont recalculés
    // pour le montant du client (le JSON préenregistré du build est écrit pour 100 M€).
    if (!costCache.has(id)) {
      costCache.set(id, loadCosts(mode, id, {
        spreadBps: costBounds.spreadBps.initial, repoBps: costBounds.repoBps.initial,
        indexDivPct: costBounds.indexDivPct.initial, capitalEur: REFERENCE_CAPITAL_EUR,
      }))
    }
    const capitalEur = form.capitalEur
    costCache.get(id)!.then((costs) => {
      if (token !== costsToken) return
      reportEl.querySelector("#report-costs")!.innerHTML = costsBlock(costs, capitalEur, demo)
    }).catch((error: unknown) => {
      costCache.delete(id)
      if (token !== costsToken) return
      reportEl.querySelector("#report-costs")!.innerHTML = `<p class="warning">Frais indisponibles : ${escape(error instanceof Error ? error.message : String(error))}.</p>`
    })
  }

  formEl.addEventListener("input", update)
  formEl.addEventListener("submit", (event) => event.preventDefault())
  content.querySelector("#print")!.addEventListener("click", () => print())
  update()
}

function source(units: string, loaded: Loaded, extra = "") {
  const s = loaded.strategies.source
  return `<p class="provenance"><span><b>Unités</b> ${units}</span><span><b>Source</b> ${escape(s.provider)}, extraction du ${escape(isoDay(s.extractedOn))} · ${escape(s.engine)}${extra ? ` · ${extra}` : ""}</span>${loaded.mode === "demo" ? '<span class="demo-tag">données de démonstration</span>' : ""}</p>`
}

const row = (label: string, ...cells: string[]) => `<tr><th scope="row">${label}</th>${cells.map((c) => `<td class="number">${c}</td>`).join("")}</tr>`

function report(
  loaded: Loaded, s: StrategySummary, stats: Record<StrategyId, ReportStats>, f: Form,
  reco: ReturnType<typeof recommend>, id: StrategyId,
) {
  const ser = loaded.series[id]
  const market = ser.benchmark ?? ser.stoxx600Tr ?? ser.stoxx600
  const marketLabel = ser.benchmark ? BENCH_LABEL : ser.stoxx600Tr ? STOXX_TR_LABEL : STOXX_PRICE_LABEL
  const st = stats[id]
  const m = reportStats(market, ser.riskFree)
  const first = ser.months[0]!, last = ser.months.at(-1)!
  const period = `${monthName(first)} → ${monthName(last)}`
  const axis = [previousMonth(first), ...ser.months]
  const value = baseValue(ser.returns), index = baseValue(market)
  const tone = id === "A" ? "s-a" : "s-b"
  const wf = s.stats.walkForwardSharpe
  const inSample = Number.isFinite(s.stats.sharpe) ? s.stats.sharpe : st.sharpe
  const years = calendarYearReturns(ser.months, ser.returns)
  const marketYears = calendarYearReturns(ser.months, market)
  const p = s.params
  const wfOf = (x: StrategyId) => loaded.strategies.strategies.find((t) => t.id === x)?.stats.walkForwardSharpe ?? Number.NaN
  const limits = [...new Set([loaded.strategies, ser].flatMap((r) => r.limits))]

  return `
    <header class="report-header">
      <p class="report-kicker">Proposition d’investissement · document non contractuel</p>
      <h1>${escape(s.name)}</h1>
      <p>Long/short actions bêta-neutre sur le STOXX Europe 600</p>
      <dl class="report-meta">
        <div><dt>Client</dt><dd>${f.clientName ? escape(f.clientName) : "—"}</dd></div>
        <div><dt>Préparé par</dt><dd>${f.preparedBy ? escape(f.preparedBy) : "—"}</dd></div>
        <div><dt>Date</dt><dd>${longDate.format(new Date())}</dd></div>
        <div><dt>Montant</dt><dd>${euros(f.capitalEur)}</dd></div>
      </dl>
    </header>

    <section class="report-section">
      <h2>1. Profil du client et recommandation</h2>
      <table class="report-table"><tbody>
        ${row("Horizon de placement", `${f.horizonYears} an${f.horizonYears > 1 ? "s" : ""}`)}
        ${row("Perte maximale acceptable", `−${f.maxLossPct} % depuis un plus haut`)}
        ${row("Objectif", escape(OBJECTIVE_LABELS[f.objective]))}
        ${row("Profil", `<strong>${PROFILE_LABELS[reco.profile]}</strong>`)}
        ${row("Stratégie recommandée", `<strong>${reco.strategy}</strong>${reco.profile === "prudent" && p.volTargetPct !== null && id === reco.strategy ? ` (cible de volatilité ${short(p.volTargetPct)} %/an)` : ""}`)}
      </tbody></table>
      <ul class="report-reasons">${reco.reasons.map((r) => `<li>${escape(r)}</li>`).join("")}</ul>
      ${id !== reco.strategy ? `<p class="warning">Choix du gérant : ce rapport présente la stratégie ${id}, alors que la règle recommande ${reco.strategy} pour un profil ${PROFILE_LABELS[reco.profile].toLowerCase()}.</p>` : ""}
      ${f.maxLossPct < -st.maxDrawdown * 100 ? `<p class="warning">Sur ${period}, la stratégie ${id} a perdu jusqu’à ${pct(st.maxDrawdown)} depuis un plus haut, plus que la perte acceptable de −${f.maxLossPct} %.</p>` : ""}
      <p class="provenance"><span><b>Règle</b> prudent → B, équilibré → B, dynamique → A ; seuils : horizon ${RULE.prudentHorizonYears} et ${RULE.dynamicHorizonYears} ans, perte ${RULE.prudentMaxLossPct} et ${RULE.dynamicMaxLossPct} % (frontend/client/profile.ts)</span><span><b>Profil</b> déclaré par le client</span></p>
    </section>

    <section class="report-section">
      <h2>2. La stratégie</h2>
      <p>Le portefeuille achète ${p.longCount} titres et vend à découvert ${p.shortCount} titres du STOXX 600, classés par un score mêlant plusieurs critères : ${escape(Object.keys(p.pillarWeights).map((k) => pillarLabel(k).toLowerCase()).join(", "))}. ${p.shortExposure === "beta" ? "La jambe vendue est réduite pour égaler le bêta de la jambe achetée, et un future sur l’indice couvre l’écart restant" : "Un future sur l’indice neutralise le bêta"} : la performance dépend de l’écart entre titres achetés et vendus, peu du marché.${p.volTargetPct !== null ? ` L’exposition est réduite quand la volatilité dépasse ${num(p.volTargetPct, 0)} %/an.` : ""}${p.circuitBreakerPct != null ? ` Après un mois de perte supérieure à ${num(p.circuitBreakerPct, 0)} %, l’exposition est divisée par deux, puis remonte en quelques mois.` : ""}</p>
      <table class="report-table"><tbody>
        ${row(`Poids des critères (${escape(pillarNames(p.pillarWeights))})`, weightsLabel(p.pillarWeights))}
        ${row("Jambes", `${p.longCount} longs / ${p.shortCount} shorts`)}
        ${row("Pondération", escape(p.weighting))}
        ${row("Plafond par titre", `${num(p.maxWeightPct, 0)} % du capital`)}
        ${row("Rebalancement", escape(p.rebalancing))}
        ${row("Couverture du bêta", escape(p.hedge))}
        ${row("Cible de volatilité", p.volTargetPct === null ? "aucune" : `${num(p.volTargetPct, 0)} %/an`)}
      </tbody></table>
      ${source("poids et plafond en % du capital", loaded, "paramètres figés de la stratégie")}
    </section>

    <section class="report-section">
      <h2>3. Performance passée face à l’indice</h2>
      <table class="report-table"><thead><tr><th scope="col">${escape(period)}, après frais</th><th scope="col" class="number">Stratégie ${id}</th><th scope="col" class="number">${escape(marketLabel)}</th></tr></thead><tbody>
        ${row("Performance cumulée", pct(st.cumulative, 0, true), pct(m.cumulative, 0, true))}
        ${row("Rendement annualisé", pct(st.annualReturn, 1, true), pct(m.annualReturn, 1, true))}
        ${row("Volatilité annualisée", pct(st.volatility), pct(m.volatility))}
        ${row("Sharpe en échantillon", num(inSample), num(m.sharpe))}
        ${s.stats.sharpeCorrected === undefined ? "" : row("Sharpe en échantillon, net du biais du survivant", num(s.stats.sharpeCorrected), "—")}
        ${row(`Sharpe en validation glissante${s.stats.sharpeCorrected === undefined ? "" : ", net du biais"}`, wf === undefined ? "—" : `<strong>${num(wf)}</strong>`, "—")}
        ${row("Sortino en échantillon", num(st.sortino), num(m.sortino))}
        ${row("Max drawdown", pct(st.maxDrawdown), pct(m.maxDrawdown))}
        ${row("Pire mois", pct(st.worstMonth), pct(m.worstMonth))}
        ${row("Mois positifs", pct(st.positiveShare, 0), pct(m.positiveShare, 0))}
      </tbody></table>
      ${source("rendements et volatilité en % par an (calculés sur les rendements mensuels en décimal) ; Sharpe et Sortino annualisés sur l’excès à l’ESTER ; drawdown en % depuis un plus haut", loaded, "calcul : frontend/client/stats.ts")}

      <figure class="report-figure">
        <figcaption><strong>Valeur de 100 € investis</strong> <span class="muted">échelle logarithmique</span></figcaption>
        <ul class="legend"><li><i class="key ${tone}" aria-hidden="true"></i>Stratégie ${id} : ${num(value.at(-1)!, 0)}</li><li><i class="key s-index dashed" aria-hidden="true"></i>${escape(marketLabel)} : ${num(index.at(-1)!, 0)}</li></ul>
        ${lineChart({ width: 680, height: 220, months: axis, log: true, format: (v) => num(v, 0),
          series: [{ label: `Stratégie ${id}`, values: value, tone }, { label: marketLabel, values: index, tone: "s-index", dashed: true }],
          label: `Valeur de 100 € investis : stratégie ${id} ${num(value.at(-1)!, 0)}, ${marketLabel} ${num(index.at(-1)!, 0)}` })}
      </figure>
      <figure class="report-figure">
        <figcaption><strong>Perte depuis le plus haut</strong> <span class="muted">en %</span></figcaption>
        ${lineChart({ width: 680, height: 150, months: axis, zero: true, format: (v) => pct(v, 0),
          series: [{ label: `Stratégie ${id}`, values: drawdown(value), tone }, { label: marketLabel, values: drawdown(index), tone: "s-index", dashed: true }],
          label: `Drawdown : stratégie ${id} au pire ${pct(st.maxDrawdown)}, ${marketLabel} au pire ${pct(m.maxDrawdown)}` })}
      </figure>
      <figure class="report-figure">
        <figcaption><strong>Rendement par année civile</strong> <span class="muted">barres : stratégie ${id} · losanges : ${escape(marketLabel)}${years.at(-1)!.months < 12 ? ` · ${years.at(-1)!.year} sur ${years.at(-1)!.months} mois` : ""}</span></figcaption>
        ${barChart({ width: 680, height: 170, format: (v) => pct(v, 0),
          groups: years.map((y, i) => ({ year: y.year, bars: [{ tone, label: `Stratégie ${id}`, value: y.value }], markers: [{ tone: "s-index", label: marketLabel, value: marketYears[i]!.value }] })),
          label: `Rendements annuels de la stratégie ${id} contre ${marketLabel}` })}
      </figure>
      ${source("valeur base 100 ; drawdown et rendements annuels en %", loaded, escape(marketLabel))}
    </section>

    <section class="report-section">
      <h2>4. Frais</h2>
      <div id="report-costs"><p class="muted" role="status">Calcul des frais…</p></div>
    </section>

    <section class="report-section mentions">
      <h2>5. Avertissements</h2>
      <ul>
        <li><strong>Chiffres en échantillon optimistes.</strong> Les paramètres de A et B ont été choisis en partie sur la période même qui est présentée. En validation glissante, sans regard vers le futur, le Sharpe tombe à ${num(wfOf("A"))} pour A et ${num(wfOf("B"))} pour B, contre ${num(s.stats.sharpeCorrected ?? inSample)} en échantillon pour ${id}${s.stats.sharpeCorrected === undefined ? "" : " (chiffres nets du biais du survivant)"}.</li>
        <li><strong>Biais du survivant.</strong> L’univers est celui des titres actuellement dans le STOXX 600 : les sociétés sorties de l’indice (faillites, rachats) sont absentes, ce qui flatte les résultats passés.</li>
        <li><strong>Les performances passées ne préjugent pas des performances futures.</strong> Résultats simulés, et non ceux d’un portefeuille réel. Le capital n’est pas garanti : la vente à découvert peut entraîner des pertes supérieures à celles d’un placement en actions classique.</li>
      </ul>
      ${limits.length ? `<h3>Précisions du moteur</h3><ul>${limits.map((l) => `<li>${escape(l)}</li>`).join("")}</ul>` : ""}
      ${source("Sharpe annualisé", loaded, "Sharpe en validation glissante : resultats/analyse_criteres_v4.txt, net du biais du survivant")}
    </section>`
}

function costsBlock(c: CostsResponse, capitalEur: number, demo: boolean) {
  const lines: [string, keyof CostsResponse["costs"]][] = [
    ["Spread des titres (achat-vente)", "spread"],
    ["Marge du repo (short)", "repoMargin"],
    ["ESTER payé sur le repo", "repoEster"],
    ["Future de couverture", "hedge"],
  ]
  return `<table class="report-table"><thead><tr><th scope="col">Frais annuels estimés</th><th scope="col" class="number">% du capital / an</th><th scope="col" class="number">EUR / an</th></tr></thead><tbody>
    ${lines.map(([label, k]) => row(label, `${num(c.costs[k].pctPerYear)} %`, euros(eurPerYear(c.costs[k].pctPerYear, capitalEur)))).join("")}
    <tr class="total"><th scope="row">Total</th><td class="number">${num(c.costs.total.pctPerYear)} %</td><td class="number">${euros(eurPerYear(c.costs.total.pctPerYear, capitalEur))}</td></tr>
  </tbody></table>
  <p>Ces frais sont déjà déduits des performances ci-dessus. Turnover des jambes : ${num(c.turnover, 1)} × le capital par an.</p>
  <p class="provenance"><span><b>Unités</b> % du capital par an ; EUR par an pour ${euros(capitalEur)} ; turnover en multiple du capital par an (achats + ventes)</span><span><b>Hypothèses</b> spread ${num(c.params.spreadBps, 1)} bps, repo ESTER + ${num(c.params.repoBps, 0)} bps</span><span><b>Source</b> ${escape(c.source.engine)}${demo ? " · fiche PDF, pages 5 et 6" : ""}</span>${demo ? '<span class="demo-tag">données de démonstration</span>' : ""}</p>`
}

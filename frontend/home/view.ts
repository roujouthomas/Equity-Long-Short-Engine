// Accueil : l’essentiel du projet en une page, calculé à partir de l’API. Aucun chiffre n’est écrit en dur.
import { reportStats } from "../client/stats.ts"
import { escape } from "../format.ts"
import { pillarLabel } from "../labels.ts"
import { pageOf } from "../nav.ts"
import { strategiesData, type Loaded } from "../strategies/api.ts"
import { baseValue, previousMonth } from "../strategies/calc.ts"
import { attachReadout, lineChart, monthName, type LineSeries } from "../strategies/charts.ts"
import { marketOf } from "../strategies/market.ts"
import { legend, num, pct, provenance, short, skeleton, strategyTone, tone } from "../ui.ts"

export function renderHome(content: HTMLElement) {
  content.setAttribute("aria-busy", "true")
  content.innerHTML = skeleton("Chargement des stratégies…")
  void strategiesData().then((loaded) => {
    if (pageOf(location.hash.slice(1)) === "home") mount(content, loaded)
  }).finally(() => content.setAttribute("aria-busy", "false"))
}

function mount(content: HTMLElement, { mode, strategies, series }: Loaded) {
  const demo = mode === "demo"
  const list = strategies.strategies
  const reference = series[list[0]!.id]
  const months = reference.months
  const market = marketOf(reference)
  const rows = list.map((s) => ({ s, returns: series[s.id].returns, months: series[s.id].months, stats: reportStats(series[s.id].returns, series[s.id].riskFree) }))
  const index = reportStats(market.returns, reference.riskFree)
  const final = (returns: number[]) => num(baseValue(returns).at(-1)!, 0)
  const start = previousMonth(months[0]!)

  const finding = `100 € investis fin ${monthName(start)} valent ${rows.map((r) => `${final(r.returns)} € avec ${r.s.id}`).join(", ")} et ${final(market.returns)} € avec l’indice`
  const wf = rows.filter((r) => r.s.stats.walkForwardSharpe !== undefined)
  /** Net du biais du survivant quand l’API le donne : la validation glissante l’est alors aussi. */
  const corrected = rows.every((r) => r.s.stats.sharpeCorrected !== undefined)
  const inSample = (r: (typeof rows)[number]) => corrected ? r.s.stats.sharpeCorrected! : r.stats.sharpe
  const scale = Math.max(...rows.map(inSample), 1)
  const bar = (value: number, name: string, css: string) =>
    `<div class="sharpe-row"><span>${name}</span><i class="${css}" style="--size:${(Math.max(0, value) / scale * 100).toFixed(1)}%"></i><b>${num(value)}</b></div>`

  const lines: [string, (r: (typeof rows)[number]) => string, string][] = [
    ["Sharpe en échantillon", (r) => num(r.stats.sharpe), num(index.sharpe)],
    ...(corrected ? [["Sharpe net du biais du survivant", (r) => num(r.s.stats.sharpeCorrected!), "—"] as [string, (r: (typeof rows)[number]) => string, string]] : []),
    [`Sharpe en validation glissante${corrected ? ", net du biais" : ""}`, (r) => r.s.stats.walkForwardSharpe === undefined ? "—" : num(r.s.stats.walkForwardSharpe), "—"],
    ["Sortino", (r) => num(r.stats.sortino), num(index.sortino)],
    ["Rendement annuel", (r) => pct(r.stats.annualReturn), pct(index.annualReturn)],
    ["Volatilité annuelle", (r) => pct(r.stats.volatility), pct(index.volatility)],
    ["Perte maximale", (r) => pct(r.stats.maxDrawdown), pct(index.maxDrawdown)],
    ["Pire mois", (r) => pct(r.stats.worstMonth), pct(index.worstMonth)],
    ["Frais annuels", (r) => pct(r.s.stats.totalCostPct / 100, 2), "—"],
  ]

  const first = list[0]!.params
  const weights = Object.entries(first.pillarWeights)
  const sameWeights = list.every((s) => JSON.stringify(s.params.pillarWeights) === JSON.stringify(first.pillarWeights))
  const jump = rows.flatMap((r) => {
    const worst = r.returns.indexOf(Math.min(...r.returns)), last = r.returns.length - 1
    return [["Dernier mois", last], ["Pire mois", worst]].map(([name, i]) => ({ id: r.s.id, name: name as string, month: r.months[i as number]!, value: r.returns[i as number]! }))
  })

  content.innerHTML = `
    <section class="hero">
      <h1>${escape(finding)}</h1>
      <p class="lead">Simulation de ${monthName(months[0]!)} à ${monthName(months.at(-1)!)}, après frais. Les réglages ont été choisis sur cette même période : lisez aussi la validation glissante, plus bas.</p>
      ${demo ? '<p class="notice">L’API du moteur ne répond pas : les séries viennent du fichier embarqué dans l’application.</p>' : ""}
      <figure id="home-chart"></figure>
    </section>

    <div class="home-pair">
      <section aria-labelledby="compare-title">
        <h2 id="compare-title">Les stratégies face à l’indice</h2>
        <div class="table-scroll" tabindex="0" role="region" aria-labelledby="compare-title">
          <table class="compare"><thead><tr><td></td>${rows.map((r) => `<th scope="col" class="number"><a href="#strategies/${r.s.id}/performance"><i class="key ${strategyTone(r.s.id)}" aria-hidden="true"></i>${r.s.id}</a></th>`).join("")}<th scope="col" class="number">Indice</th></tr></thead>
          <tbody>${lines.map(([name, value, other]) => `<tr><th scope="row">${name}</th>${rows.map((r) => `<td class="number">${value(r)}</td>`).join("")}<td class="number muted">${other}</td></tr>`).join("")}</tbody></table>
        </div>
        ${provenance(strategies.source, `Sharpe et Sortino annualisés, en excès d’ESTER ; rendement et volatilité en % par an ; frais en % du capital par an ; indice : ${escape(market.label.toLowerCase())}, ${escape(market.detail)}`, demo)}
      </section>
      ${wf.length ? `<section class="check" aria-labelledby="check-title">
        <h2 id="check-title">Ce qui reste sans connaître le futur</h2>
        <p>En re-choisissant les réglages chaque année avec le seul passé, le Sharpe baisse. C’est le chiffre le plus prudent pour juger la méthode.${corrected ? " Les deux sont nets du biais du survivant." : ""}</p>
        ${wf.map((r) => `<div class="sharpe-pair ${strategyTone(r.s.id)}"><h3>${escape(r.s.name)}</h3>${bar(inSample(r), "En échantillon", "soft")}${bar(r.s.stats.walkForwardSharpe!, "Validation glissante", "solid")}</div>`).join("")}
        <a class="more" href="#strategies/${list[0]!.id}/limites">Lire toutes les limites</a>
      </section>` : ""}
    </div>

    <section aria-labelledby="how-title">
      <h2 id="how-title">Comment le portefeuille est construit</h2>
      <ol class="steps">
        <li><h3>Noter chaque titre</h3><p>Chaque mois, les titres du STOXX 600 reçoivent un score qui mêle ${weights.length} critères.</p>
          ${sameWeights ? `<ul class="weights">${weights.map(([key, value]) => `<li style="--size:${value}%"><span>${escape(pillarLabel(key))}</span><b>${short(value)} %</b></li>`).join("")}</ul>` : ""}
          <a class="more" href="#parametres">Explorer la matrice</a></li>
        <li><h3>Acheter et vendre</h3><p>Les ${first.longCount} meilleurs scores sont achetés, les ${first.shortCount} moins bons sont vendus à découvert.</p><a class="more" href="#portefeuille">Voir les positions</a></li>
        <li><h3>Neutraliser le marché</h3><p>${first.shortExposure === "beta" ? "La jambe vendue est réduite pour égaler le bêta de la jambe achetée, puis un future sur l’indice couvre l’écart restant" : `Un ${escape(first.hedge)} compense le bêta restant`} : le résultat dépend de l’écart entre les deux jambes.</p><a class="more" href="#strategies/${list[0]!.id}/risque">Voir le bêta</a></li>
        <li><h3>Présenter au client</h3><p>Un questionnaire de profil propose une stratégie et produit un rapport A4.</p><a class="more" href="#client">Préparer un rapport</a></li>
      </ol>
    </section>

    <section aria-labelledby="jump-title">
      <h2 id="jump-title">Mois à regarder</h2>
      <ul class="jumps">${jump.map((j) => `<li><a href="#portefeuille/${j.id}/${j.month}"><span><i class="key ${strategyTone(j.id)}" aria-hidden="true"></i>${j.name} de ${j.id}</span><b class="${tone(j.value)}">${pct(j.value, 1, true)}</b><small>${escape(monthName(j.month))}</small></a></li>`).join("")}</ul>
    </section>`

  const figure = content.querySelector<HTMLElement>("#home-chart")!
  const axis = [start, ...months]
  const chart: LineSeries[] = [
    ...rows.map((r) => ({ label: r.s.name, values: baseValue(r.returns), tone: strategyTone(r.s.id), end: `${r.s.id} ${final(r.returns)}` })),
    { label: market.label, values: baseValue(market.returns), tone: "s-index", dashed: true, end: `Indice ${final(market.returns)}` },
  ]
  let lastWidth = 0
  const draw = () => {
    const width = Math.floor(figure.clientWidth)
    if (!figure.isConnected) { observer.disconnect(); return }
    if (!width || width === lastWidth) return
    lastWidth = width
    figure.innerHTML = `${legend(chart)}
      ${lineChart({ width, height: width < 520 ? 260 : 360, months: axis, series: chart, log: true, format: (v) => num(v, 0), label: finding })}
      <figcaption>Valeur en euros, échelle logarithmique : un même écart vertical est une même hausse en %.</figcaption>`
    attachReadout(figure, axis, chart, (v) => `${num(v, 0)} €`)
  }
  const observer = new ResizeObserver(draw)
  observer.observe(figure)
  draw()
}

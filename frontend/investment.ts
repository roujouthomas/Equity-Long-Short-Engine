import type { Exposure, WorkshopSnapshot } from "./types.ts"
import { countryName, escape, quantity } from "./format.ts"
import { sectorLabel } from "./labels.ts"
import { connectTable, issuerLink, metric } from "./view.ts"

const delta = (value: number) => quantity(value, "pt", true)

function sectorPanel(rows: Exposure[]) {
  const scale = Math.max(1, ...rows.map((row) => Math.ceil(Math.abs(row.activeWeight))))
  return `
    <section class="panel" aria-labelledby="sector-title">
      <header class="panel-header panel-heading"><h2 id="sector-title">Secteurs : écart à l’indice</h2><span class="unit">points</span></header>
      <ul class="exposure-list sectors">${rows.map((row) => {
        const name = escape(sectorLabel(row.key))
        const size = Math.abs(row.activeWeight) / scale * 50
        const tip = `Portefeuille ${quantity(row.fundWeight, "%")} · Indice ${quantity(row.benchmarkWeight, "%")}`
        return `<li title="${tip}">
          <span>${name}<span class="visually-hidden"> · ${tip}</span></span>
          <span class="diverging-track" aria-hidden="true"><i style="left:${row.activeWeight < 0 ? 50 - size : 50}%;width:${size}%"></i></span>
          <span class="number ${row.activeWeight === 0 ? "muted" : ""}">${delta(row.activeWeight)}</span>
        </li>`
      }).join("")}</ul>
      <div class="exposure-axis" aria-hidden="true"><span><b>−${scale}</b><b>0</b><b>+${scale}</b></span></div>
    </section>`
}

function countryPanel(rows: Exposure[]) {
  const scale = Math.max(1, ...rows.map((row) => Math.max(row.fundWeight, row.benchmarkWeight)))
  return `
    <section class="panel" aria-labelledby="country-title">
      <header class="panel-header panel-heading"><h2 id="country-title">Exposition par pays</h2><span class="unit">%</span></header>
      <div class="country-exposures">
        <table class="country-table">
          <thead><tr><th scope="col">Pays</th><th aria-hidden="true"></th><th scope="col" class="number"><i aria-hidden="true" class="fund-mark"></i>Portefeuille</th><th scope="col" class="number"><i aria-hidden="true" class="benchmark-mark"></i>Indice</th></tr></thead>
          <tbody>${rows.map((row) => `<tr>
            <th scope="row">${escape(countryName(row.key))}</th>
            <td aria-hidden="true"><span class="country-bars"><i class="fund-mark" style="width:${row.fundWeight / scale * 100}%"></i>
            <i class="benchmark-mark" style="width:${row.benchmarkWeight / scale * 100}%"></i></span></td>
            <td class="number ${row.fundWeight === 0 ? "muted" : ""}">${quantity(row.fundWeight, "%")}</td>
            <td class="number">${quantity(row.benchmarkWeight, "%")}</td>
          </tr>`).join("")}</tbody>
        </table>
      </div>
    </section>`
}

export function renderInvestment(content: HTMLElement, data: WorkshopSnapshot) {
  const { benchmark, portfolio } = data
  content.innerHTML = `
    <div class="heading investment-heading">
      <div><h1>Portefeuille fictif</h1><p>Exemple du kit de départ, sans lien avec les stratégies long/short${portfolio.simulated ? " · positions simulées" : ""}</p></div>
      <dl class="reference"><div><dt>Indice de référence</dt><dd>${escape(benchmark.name)}</dd></div>
      </dl>
    </div>
    <dl class="metrics" aria-label="Chiffres du portefeuille et de l’indice">
      ${metric("Positions", quantity(portfolio.positions.length))}
      ${metric("Poids total", quantity(portfolio.totalWeight, "%"))}
      ${metric("Sociétés de l’indice", quantity(benchmark.constituents.length))}
      ${metric("Couverture FMP", `${benchmark.matched} / ${benchmark.constituents.length}`)}
    </dl>
    <div class="book-grid">
      <section class="panel book-panel" aria-labelledby="holdings-title">
        <header class="panel-header panel-heading">
          <h2 id="holdings-title">Positions du portefeuille</h2>
          <div class="segments" role="group" aria-label="Contenu du tableau">
            <button type="button" aria-pressed="true" data-book="fund">Portefeuille</button>
            <button type="button" aria-pressed="false" data-book="benchmark">Indice</button>
          </div>
        </header>
        <div id="book-table"></div>
      </section>
      <div class="exposure-grid">
        ${sectorPanel(portfolio.exposures.sectors)}
        ${countryPanel(portfolio.exposures.countries)}
      </div>
    </div>`

  const composition = content.querySelector<HTMLElement>("#book-table")!
  const title = content.querySelector<HTMLElement>("#holdings-title")!
  const buttons = content.querySelectorAll<HTMLButtonElement>("[data-book]")

  function drawTable(showBenchmark: boolean) {
    title.textContent = showBenchmark ? "Sociétés de l’indice" : "Positions du portefeuille"
    buttons.forEach((button) => {
      button.setAttribute("aria-pressed", String((button.dataset.book === "benchmark") === showBenchmark))
    })
    const extraColumns = showBenchmark ? ""
      : '<th scope="col" class="number">Indice</th><th scope="col" class="number">Écart</th>'
    composition.innerHTML = `
      <div class="table-scroll" tabindex="0" role="region" aria-label="${title.textContent}">
        <table class="book-table"><thead><tr><th scope="col">Société</th><th scope="col" class="book-classification">Secteur</th>
        <th scope="col" class="number">Poids</th>${extraColumns}</tr></thead><tbody></tbody></table>
      </div>
      <div class="pagination"></div>`
    if (showBenchmark) {
      connectTable(composition, () => benchmark.constituents, (row) => `
        <tr><th scope="row">${row.issuerId ? issuerLink(row.issuerId, row.name) : escape(row.name)}
          <small class="ticker">${row.issuerId ? escape(countryName(row.country)) : "Pas de fiche FMP"}</small></th>
          <td class="book-classification">${escape(sectorLabel(row.sector))}</td>
          <td class="number">${quantity(row.weight, "%")}</td></tr>`, 3)
    } else {
      connectTable(composition, () => portfolio.positions, (row) => `
        <tr><th scope="row">${issuerLink(row.issuerId, row.name)}<small class="ticker">${escape(row.issuerId)} · ${escape(countryName(row.country))}</small></th>
          <td class="book-classification">${escape(sectorLabel(row.sector))}</td><td class="number">${quantity(row.weight, "%")}</td>
          <td class="number">${quantity(row.benchmarkWeight, "%")}</td><td class="number">${delta(row.activeWeight)}</td></tr>`, 5)
    }
  }

  buttons.forEach((button) => button.addEventListener("click", () => drawTable(button.dataset.book === "benchmark")))
  drawTable(false)
}

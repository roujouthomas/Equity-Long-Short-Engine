// Pages « Titres » : liste filtrable des sociétés du kit et fiche de chaque société.
import type { Issuer, WorkshopSnapshot } from "./types.ts"
import { change, countryName, date, escape, label, quantity, webUrl } from "./format.ts"
import { sectorLabel } from "./labels.ts"
import { fold } from "./nav.ts"
import { connectTable, issuerLink, metric } from "./view.ts"

export function renderResearch(content: HTMLElement, data: WorkshopSnapshot) {
  const sectors = [...new Set(data.issuers.flatMap((issuer) => issuer.sector ?? []))].sort()
  const countries = [...new Set(data.issuers.flatMap((issuer) => issuer.country ?? []))]
    .sort((a, b) => countryName(a).localeCompare(countryName(b), "fr-FR"))
  content.innerHTML = `
    <div class="heading"><div><h1 id="universe-title">Titres</h1><p>${data.issuers.length} sociétés · Financial Modeling Prep et extraction STOXX 600 (Yahoo Finance)</p></div></div>
    <section aria-labelledby="universe-title">
      <div class="filters">
        <label>Société<input id="search" type="search" placeholder="Nom, ticker ou ISIN" autocomplete="off"></label>
        <label>Secteur<select id="sector"><option value="">Tous les secteurs</option>${sectors.map((sector) => `<option value="${escape(sector)}">${escape(sectorLabel(sector))}</option>`).join("")}</select></label>
        <label>Pays<select id="country"><option value="">Tous les pays</option>${countries.map((country) => `<option value="${escape(country)}">${escape(countryName(country))}</option>`).join("")}</select></label>
      </div>
      <div class="table-scroll" tabindex="0" role="region" aria-label="Liste des sociétés">
        <table><thead><tr><th scope="col">Société</th><th scope="col">Secteur</th><th class="number" scope="col">Cours</th><th class="number" scope="col">Rendement 1 an</th><th class="number" scope="col">Écart à l’indice</th><th class="number" scope="col">Poids dans l’indice</th></tr></thead><tbody></tbody></table>
      </div>
      <div class="pagination"></div>
    </section>`
  const search = content.querySelector<HTMLInputElement>("#search")!
  const sectorFilter = content.querySelector<HTMLSelectElement>("#sector")!
  const countryFilter = content.querySelector<HTMLSelectElement>("#country")!
  const update = connectTable(content, () => {
    const query = fold(search.value.trim())
    return data.issuers.filter((issuer) =>
      (!sectorFilter.value || issuer.sector === sectorFilter.value)
      && (!countryFilter.value || issuer.country === countryFilter.value)
      && fold(`${issuer.name} ${issuer.id} ${issuer.isin ?? ""}`).includes(query))
  }, (issuer) => `
    <tr><th scope="row">${issuerLink(issuer.id, issuer.name)}<small class="ticker">${escape(issuer.id)}</small></th>
    <td>${issuer.sector ? escape(sectorLabel(issuer.sector)) : label(null)}</td><td class="number">${quantity(issuer.close, issuer.currency ?? "")}</td>
    <td class="number">${change(issuer.return1y)}</td><td class="number">${change(issuer.vsBenchmark, "pts")}</td>
    <td class="number">${quantity(issuer.benchmarkWeight, "%")}</td></tr>`, 6)
  search.addEventListener("input", update)
  sectorFilter.addEventListener("change", update)
  countryFilter.addEventListener("change", update)
}

export function renderIssuer(content: HTMLElement, issuer: Issuer) {
  const { news } = issuer
  const url = webUrl(news?.url ?? null)
  const metadata = [issuer.id, issuer.isin, issuer.sector && sectorLabel(issuer.sector), issuer.country && countryName(issuer.country)].filter(Boolean).join(" · ")
  const newsStory = news ? `
    <p class="news-title">${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${escape(news.title)} <span aria-hidden="true">↗</span></a>` : escape(news.title)}</p>
    <p class="muted">${[news.publisher, news.date && date(news.date)].filter(Boolean).map((text) => escape(text!)).join(" · ")}</p>`
    : '<p class="muted">Aucune actualité disponible.</p>'
  content.innerHTML = `
    <a class="back" href="#research">← Titres</a>
    <div class="heading"><div><h1>${escape(issuer.name)}</h1><p>${escape(metadata)}</p></div></div>
    <dl class="metrics">
      ${metric("Dernier cours", quantity(issuer.close, issuer.currency ?? ""), date(issuer.closeDate))}
      ${metric("Rendement 1 mois", change(issuer.return1m))}
      ${metric("Rendement 1 an", change(issuer.return1y))}
      ${metric("Écart à l’indice", change(issuer.vsBenchmark, "pts"), issuer.vsBenchmarkSince ? `Depuis le ${date(issuer.vsBenchmarkSince)}` : "")}
    </dl>
    <div class="issuer-grid">
      <section class="panel" aria-labelledby="fundamentals-title">
        <header class="panel-header"><h2 id="fundamentals-title">Fondamentaux</h2></header>
        <dl class="facts">
          ${metric("Capitalisation", quantity(issuer.marketCap, issuer.currency ?? "", false, true))}
          ${metric("EV / EBITDA", quantity(issuer.evToEbitda, "×"))}
          ${metric("Dette nette / EBITDA", quantity(issuer.netDebtToEbitda, "×"))}
          ${metric("Croissance du chiffre d’affaires", change(issuer.revenueGrowth))}
          ${metric("Marge opérationnelle", quantity(issuer.operatingMargin, "%"))}
          ${metric("Poids dans l’indice", quantity(issuer.benchmarkWeight, "%"))}
          ${metric("Poids dans le portefeuille fictif", quantity(issuer.fundWeight ?? "0", "%"))}
        </dl>
      </section>
      <section class="panel news"><h2>Dernière actualité</h2>${newsStory}</section>
    </div>`
}

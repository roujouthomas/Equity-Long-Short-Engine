import type { WorkshopSnapshot } from "./types.ts"
import { renderClient } from "./client/view.ts"
import { renderHome } from "./home/view.ts"
import { renderInvestment } from "./investment.ts"
import { PAGES, pageOf, type Page } from "./nav.ts"
import { preloadGrid, renderParametres } from "./parametres/view.ts"
import { renderPortfolio, stopPortfolio } from "./portfolio/view.ts"
import { renderIssuer, renderResearch } from "./research.ts"
import { connectShell, setCurrentPage } from "./shell.ts"
import { strategiesData } from "./strategies/api.ts"
import { renderStrategies, stopStrategies } from "./strategies/view.ts"
import { skeleton } from "./ui.ts"

const content = document.querySelector<HTMLElement>("#content")!
let snapshot: WorkshopSnapshot | undefined
let snapshotRequest: Promise<void> | undefined
let currentPage: Page | null | undefined

document.querySelector(".skip")?.addEventListener("click", (event) => {
  event.preventDefault()
  content.focus()
})

const route = () => location.hash.slice(1)
const needsSnapshot = (page: Page | null) => page === "research" || page === "investment"

/** Données du kit (workshop.json) : seules les pages Titres et Portefeuille fictif, et la palette, en dépendent. */
function loadSnapshot() {
  return snapshotRequest ??= fetch(new URL("api/workshop.json", document.baseURI)).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    snapshot = await response.json() as WorkshopSnapshot
  }).catch((error: unknown) => {
    snapshotRequest = undefined
    throw error
  })
}

function renderSnapshotPage(page: Page) {
  if (!snapshot) {
    content.setAttribute("aria-busy", "true")
    content.innerHTML = skeleton("Chargement des données…")
    loadSnapshot().then(() => { if (needsSnapshot(pageOf(route()))) renderRoute() }, () => {
      if (!needsSnapshot(pageOf(route()))) return
      content.setAttribute("aria-busy", "false")
      content.innerHTML = '<h1>Données indisponibles</h1><p role="alert">Le fichier des sociétés n’a pas pu être chargé.</p><button id="retry" type="button">Réessayer</button>'
      content.querySelector("#retry")?.addEventListener("click", renderRoute)
    })
    return
  }
  content.setAttribute("aria-busy", "false")
  if (page === "investment") { renderInvestment(content, snapshot); return }
  const id = route().split("/")[1]
  if (!id) { renderResearch(content, snapshot); return }
  const issuer = snapshot.issuers.find((item) => encodeURIComponent(item.id) === id || item.id === id)
  if (issuer) {
    document.title = `${issuer.name} · Long/short STOXX 600`
    renderIssuer(content, issuer)
  } else content.innerHTML = '<div class="heading"><h1>Société introuvable</h1></div><a class="button" href="#research">Revenir aux titres</a>'
}

function renderRoute() {
  const page = pageOf(route())
  if (page !== "portfolio") stopPortfolio()
  if (page !== "strategies") stopStrategies()
  setCurrentPage(page)
  document.title = `${PAGES.find((p) => p.page === page)?.title ?? "Page introuvable"} · Long/short STOXX 600`
  if (page === "home") renderHome(content)
  else if (page === "strategies") renderStrategies(content)
  else if (page === "parametres") renderParametres(content)
  else if (page === "portfolio") renderPortfolio(content)
  else if (page === "client") renderClient(content)
  else if (page) renderSnapshotPage(page)
  else {
    content.setAttribute("aria-busy", "false")
    content.innerHTML = '<div class="heading"><h1>Page introuvable</h1></div><a class="button" href="#accueil">Revenir à l’accueil</a>'
  }
}

function navigate() {
  const page = pageOf(route())
  const samePage = page === currentPage
  currentPage = page
  renderRoute()
  // Changer d’onglet ou de mois garde la position de lecture ; changer de page (ou de fiche) repart du haut.
  if (samePage && page !== "research") return
  content.focus({ preventScroll: true })
  scrollTo(0, 0)
}

connectShell(() => snapshot, (page) => {
  if (page === "parametres") preloadGrid()
  else if (needsSnapshot(page)) loadSnapshot().catch(() => { /* l’erreur s’affiche à l’ouverture de la page */ })
  else void strategiesData()
})
addEventListener("hashchange", navigate)
currentPage = pageOf(route())
renderRoute()
// La palette propose aussi les sociétés : chargées une fois la première page affichée.
void strategiesData().finally(() => loadSnapshot().catch(() => { /* palette sans les sociétés */ }))

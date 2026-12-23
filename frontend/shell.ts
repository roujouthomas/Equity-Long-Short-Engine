// Cadre de l’application : menu, palette « Aller à… » (Ctrl K), thème et rappel du candidat choisi.
import { escape } from "./format.ts"
import { weightsLabel } from "./labels.ts"
import { PAGES, searchEntries, type Entry, type Page } from "./nav.ts"
import { getSelection, onSelection } from "./selection.ts"
import { strategiesData } from "./strategies/api.ts"
import { monthName } from "./strategies/charts.ts"
import type { StrategyId, WorkshopSnapshot } from "./types.ts"

const ICONS: Record<Page, string> = {
  home: '<path d="M3 9 L10 3 L17 9 V17 H12 V12 H8 V17 H3 Z"/>',
  strategies: '<path d="M3 3 V17 H17"/><path d="M5.5 13 L9 8.5 L12 11 L17 5"/>',
  parametres: '<path d="M3 3 H8 V8 H3 Z M12 3 H17 V8 H12 Z M3 12 H8 V17 H3 Z M12 12 H17 V17 H12 Z"/>',
  portfolio: '<path d="M3 5 H17 M3 10 H13 M3 15 H9"/>',
  client: '<path d="M5 2.5 H12 L16 6.5 V17.5 H5 Z M8 10 H13 M8 13.5 H13"/>',
  research: '<path d="M4 17 V4 H11 V17 M11 8 H16 V17 M2.5 17 H17.5 M6.5 7.5 H8.5 M6.5 11 H8.5"/>',
  investment: '<path d="M10 3 A7 7 0 1 0 17 10 H10 Z M13 2.5 A5.5 5.5 0 0 1 17.5 7 H13 Z"/>',
}

let lastStrategy: StrategyId | null = null
/** Dernière stratégie consultée : la page suivante s’ouvre sur la même. */
export const currentStrategy = (): StrategyId => lastStrategy ?? getSelection()?.strategy ?? "A"
export const rememberStrategy = (id: StrategyId) => { lastStrategy = id }

export function setCurrentPage(page: Page | null) {
  document.querySelectorAll<HTMLElement>("#nav [data-view]").forEach((item) => {
    if (item.dataset.view === page) item.setAttribute("aria-current", "page")
    else item.removeAttribute("aria-current")
  })
}

export const THEME_EVENT = "workshop:theme"

function connectTheme() {
  const select = document.querySelector<HTMLSelectElement>("#theme")!
  const changed = () => dispatchEvent(new Event(THEME_EVENT))
  select.value = document.documentElement.dataset.theme ?? ""
  select.addEventListener("change", () => {
    if (select.value) document.documentElement.dataset.theme = select.value
    else delete document.documentElement.dataset.theme
    try { localStorage.setItem("workshop.theme", select.value) } catch { /* choix gardé pour cette visite seulement */ }
    changed()
  })
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", changed)
}

function connectChosen() {
  const link = document.querySelector<HTMLAnchorElement>("#chosen")!
  const draw = () => {
    const chosen = getSelection()
    link.hidden = !chosen
    if (chosen) link.innerHTML = `<small>Candidat choisi</small>${chosen.strategy ? `Stratégie ${chosen.strategy}` : escape(weightsLabel(chosen.weights))}`
  }
  onSelection(draw)
  draw()
}

function connectPalette(snapshot: () => WorkshopSnapshot | undefined) {
  const dialog = document.querySelector<HTMLDialogElement>("#palette")!
  const input = dialog.querySelector<HTMLInputElement>("input")!
  const list = dialog.querySelector<HTMLUListElement>("ul")!
  const pages: Entry[] = PAGES.map((p) => ({ label: p.title, hint: p.hint, hash: p.hash, group: "Pages" }))
  let entries = pages
  let found: Entry[] = []
  let active = 0

  async function collect() {
    const { strategies, series } = await strategiesData()
    const own = strategies.strategies.flatMap((s): Entry[] => [
      { label: s.name, hint: "Performance", hash: `#strategies/${s.id}/performance`, group: "Stratégies" },
      { label: `Risque de ${s.id}`, hint: "Pertes et bêta", hash: `#strategies/${s.id}/risque`, group: "Stratégies", keywords: "drawdown beta sortino" },
      { label: `Frais de ${s.id}`, hint: "Spread, repo et couverture", hash: `#strategies/${s.id}/frais`, group: "Stratégies" },
    ])
    const months = strategies.strategies.flatMap((s) => [...series[s.id].months].reverse().map((m): Entry =>
      ({ label: `Portefeuille ${s.id}, ${monthName(m)}`, hint: "Positions du mois", hash: `#portefeuille/${s.id}/${m}`, group: "Mois", keywords: m })))
    const issuers = (snapshot()?.issuers ?? []).map((i): Entry =>
      ({ label: i.name, hint: i.id, hash: `#research/${encodeURIComponent(i.id)}`, group: "Titres", keywords: i.isin ?? "" }))
    entries = [...pages, ...own, ...issuers, ...months]
  }

  function draw() {
    found = searchEntries(entries, input.value)
    active = Math.min(active, Math.max(0, found.length - 1))
    list.innerHTML = found.map((e, i) => `<li id="palette-${i}" role="option" aria-selected="${i === active}" data-index="${i}"><span>${escape(e.label)}</span><small>${escape(e.hint)}</small></li>`).join("")
      || '<li class="empty">Aucun résultat.</li>'
    if (found.length) input.setAttribute("aria-activedescendant", `palette-${active}`)
    else input.removeAttribute("aria-activedescendant")
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
  }

  const open = () => {
    if (dialog.open) return
    input.value = ""
    active = 0
    draw()
    dialog.showModal()
    void collect().then(() => { if (dialog.open) draw() })
  }
  const choose = (i: number) => {
    const entry = found[i]
    if (!entry) return
    dialog.close()
    location.hash = entry.hash
  }

  document.querySelector("#open-palette")!.addEventListener("click", open)
  addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); open() }
  })
  input.addEventListener("input", () => { active = 0; draw() })
  input.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0
    if (step && found.length) { event.preventDefault(); active = (active + step + found.length) % found.length; draw() }
    if (event.key === "Enter") { event.preventDefault(); choose(active) }
  })
  list.addEventListener("click", (event) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>("[data-index]")
    if (item) choose(Number(item.dataset.index))
  })
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close() })
}

/** @param preload appelé quand le pointeur ou le focus arrive sur un lien du menu. */
export function connectShell(snapshot: () => WorkshopSnapshot | undefined, preload: (page: Page) => void) {
  const link = (p: (typeof PAGES)[number]) => `<a href="${p.hash}" data-view="${p.page}"><svg viewBox="0 0 20 20" aria-hidden="true">${ICONS[p.page]}</svg><span>${p.title}</span></a>`
  const nav = document.querySelector<HTMLElement>("#nav")!
  nav.innerHTML = `${PAGES.filter((p) => !p.kit).map(link).join("")}<div class="kit"><p>Données du kit</p>${PAGES.filter((p) => p.kit).map(link).join("")}</div>`
  const warm = (event: Event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-view]")
    if (target) preload(target.dataset.view as Page)
  }
  nav.addEventListener("pointerover", warm)
  nav.addEventListener("focusin", warm)
  if (/Mac|iPhone|iPad/.test(navigator.userAgent)) document.querySelector("kbd")!.textContent = "⌘ K"
  connectTheme()
  connectChosen()
  connectPalette(snapshot)
}

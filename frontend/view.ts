import { escape } from "./format.ts"

const pageSize = 12

export const issuerLink = (id: string, name: string) =>
  `<a class="issuer-link" href="#research/${encodeURIComponent(id)}">${escape(name)}</a>`
export const metric = (name: string, value: string, detail = "") =>
  `<div class="metric"><dt>${name}</dt><dd>${value}</dd>${detail ? `<dd class="metric-detail">${detail}</dd>` : ""}</div>`

function pageControls(count: number, page: number) {
  const pages = Math.max(1, Math.ceil(count / pageSize))
  const start = count ? page * pageSize + 1 : 0
  return `
    <span role="status">${start}–${Math.min(start + pageSize - 1, count)} sur ${count}</span>
    ${pages > 1 ? `<div class="page-buttons">
      <button type="button" data-step="-1" ${page === 0 ? "disabled" : ""}>Précédent</button>
      <button type="button" data-step="1" ${page + 1 >= pages ? "disabled" : ""}>Suivant</button>
    </div>` : ""}`
}

export function connectTable<T>(root: HTMLElement, rows: () => T[], render: (row: T) => string, columns: number) {
  const body = root.querySelector<HTMLTableSectionElement>("tbody")!
  const footer = root.querySelector<HTMLElement>(".pagination")!
  let page = 0

  function update() {
    const items = rows()
    body.innerHTML = items.slice(page * pageSize, (page + 1) * pageSize).map(render).join("")
      || `<tr><td class="empty" colspan="${columns}">Aucune société trouvée.</td></tr>`
    footer.innerHTML = pageControls(items.length, page)
  }

  footer.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-step]")
    if (!button || button.disabled) return
    const step = button.dataset.step
    page += Number(step)
    update()
    const next = footer.querySelector<HTMLButtonElement>(`[data-step="${step}"]:enabled`)
      ?? footer.querySelector<HTMLButtonElement>("button:enabled")
    next?.focus()
  })
  update()
  return () => {
    page = 0
    update()
  }
}

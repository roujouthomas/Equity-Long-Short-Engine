// Page « Matrice » : le PM règle les critères et choisit un candidat dans la grille du moteur.
// Les critères et les piliers sont lus dans la grille : un critère ajouté par le moteur apparaît dans le formulaire.
// Formulaire (poids des piliers, critères, réduction du risque, frais), nuage Sharpe / drawdown,
// carte de chaleur des poids, robustesse et Sharpe en validation glissante à côté du Sharpe en échantillon.
import { escape } from "../format.ts"
import { getSelection, setSelection } from "../selection.ts"
import { pillarLabel, weightsLabel } from "../labels.ts"
import { pageOf } from "../nav.ts"
import { THEME_EVENT } from "../shell.ts"
import { num, pageHeading, pct, short, skeleton, stats } from "../ui.ts"
import type { GridResponse, GridStructure, GridWeights, StrategyId } from "../types.ts"
import { extendedAvailable, loadExtendedGrid, loadGrid, type GridMode } from "./api.ts"
import {
  availableAtCap, betaOk, capOptions, choiceOf, criteriaOf, exactStats, findWeights, heatmap, indexGrid, neighbours, officialRows, options, pillarsOf, proposalOf, rank, returnAtSpread, rowOf, scoresOf, sharpeAtSpread, statsOf,
  strategyOf, structureIndex, weightBounds,
} from "./grid.ts"
import { monthName } from "../strategies/charts.ts"
import { drawScatter, type ScatterHandle, type ScatterMark, type ScatterPoint } from "./scatter.ts"

const int = new Intl.NumberFormat("fr-FR")

const VOL_LABELS: Record<string, string> = {
  "bêta": "bêta sur 1 an", "1y": "volatilité 1 an", "126d": "volatilité 6 mois", "60d+1y": "volatilité 3 mois + 1 an",
  "1y+bêta": "volatilité 1 an + bêta", "baissière": "volatilité baissière", "base": "volatilité 30 j + 1 an (départ)",
}
const MOM_LABELS: Record<string, string> = {
  "12-1": "12 mois hors dernier mois", "12-1 & retour 1m": "12-1, corrigé du retour 1 mois", "3m": "3 mois", "6m": "6 mois",
  "6m+12-1": "6 mois + 12-1", "base": "15 j + 3 mois (départ)",
}
const WEIGHTING_LABELS: Record<string, string> = { equal: "égale", invvol: "inverse de la volatilité" }
/** Nom et valeurs d’un critère ; un critère inconnu garde le nom et les valeurs de l’export. */
type Value = string | number | boolean
const CRITERIA: Record<string, { name: string; value?: (v: Value) => string }> = {
  volDefinition: { name: "Mesure du faible risque", value: (v) => VOL_LABELS[String(v)] ?? String(v) },
  momentumDefinition: { name: "Mesure du momentum", value: (v) => MOM_LABELS[String(v)] ?? String(v) },
  weighting: { name: "Pondération dans une jambe", value: (v) => WEIGHTING_LABELS[String(v)] ?? String(v) },
  minHoldMonths: { name: "Détention minimale", value: (v) => Number(v) ? `${v} mois` : "aucune" },
  shortCapPct: { name: "Plafond par titre vendu", value: (v) => `${v} %` },
  legSize: { name: "Titres par jambe" },
  sectorNeutral: { name: "Neutralité sectorielle", value: (v) => v ? "oui" : "non" },
  minCapBn: { name: "Capitalisation minimale", value: (v) => Number(v) ? `${v} Md€` : "aucune" },
  shortExposure: { name: "Taille de la jambe short", value: (v) => v === "beta" ? "ajustée au bêta de la jambe longue" : v === "full" ? "100 % du capital" : String(v) },
}
const criterionName = (key: string) => CRITERIA[key]?.name ?? key
const criterionValue = (key: string, value: Value | undefined) => value === undefined ? "—" : CRITERIA[key]?.value?.(value) ?? String(value)

type FormState = { structure: GridStructure; weights: GridWeights; riskReduction: number; spreadBps: number; capPct: number }

let teardown: (() => void) | undefined
let data: ReturnType<typeof loadGrid> | undefined
let extendedData: ReturnType<typeof loadGrid> | undefined
/** Matrice affichée ; null tant que la page n’a pas été ouverte (celle du candidat choisi). */
let extended: boolean | null = null
let extendedServed: Promise<boolean> | undefined

/** Commence à charger la grille (plusieurs Mo) dès que le pointeur arrive sur le lien du menu. */
export const preloadGrid = () => { data ??= loadGrid(); data.catch(() => { data = undefined }) }

export function renderParametres(content: HTMLElement) {
  teardown?.()
  content.setAttribute("aria-busy", "true")
  content.innerHTML = skeleton("Chargement de tous les candidats…")
  const load = async () => {
    const served = await (extendedServed ??= extendedAvailable())
    extended = served && (extended ?? getSelection()?.extended ?? false)
    return { served, ...await (extended ? extendedData ??= loadExtendedGrid() : data ??= loadGrid()) }
  }
  void load().then(({ served, mode, grid }) => {
    if (!content.isConnected || pageOf(location.hash.slice(1)) !== "parametres") return
    mount(content, grid, mode, served)
  }).catch((error: unknown) => {
    if (extended) { extendedData = undefined; extended = false } else data = undefined
    if (pageOf(location.hash.slice(1)) !== "parametres") return
    content.innerHTML = `<h1>Grille indisponible</h1><p role="alert">${escape(error instanceof Error ? error.message : String(error))}</p>`
  }).finally(() => content.setAttribute("aria-busy", "false"))
}

function select(id: string, label: string, values: Value[], current: Value, text: (v: Value) => string) {
  return `<label class="control"><span>${label}</span><select id="${id}">${values.map((v) =>
    `<option value="${escape(String(v))}" ${v === current ? "selected" : ""}>${escape(text(v))}</option>`).join("")}</select></label>`
}

function mount(content: HTMLElement, grid: GridResponse, mode: GridMode, extendedServed: boolean) {
  const index = indexGrid(grid)
  const bounds = weightBounds(grid)
  const ref = grid.rules.spreadBps
  const n = grid.candidates.sharpe.length
  const criteria = criteriaOf(grid), pillars = pillarsOf(grid)
  const sliders = pillars.slice(0, -1), rest = pillars.at(-1)!

  // État initial : candidat déjà choisi s’il existe encore dans la grille, sinon A.
  const previous = getSelection()
  const official = officialRows(grid), corrected = grid.candidates.sharpeCorrected !== undefined
  const scores = scoresOf(grid)
  const known = previous ? grid.candidates.key.indexOf(previous.key) : -1
  const startRow = known >= 0 ? known : official.A
  const start = choiceOf(grid, startRow)
  const state: FormState = {
    structure: { ...grid.dimensions.structures[start.structure]! }, weights: { ...grid.dimensions.weights[start.weights]! },
    riskReduction: start.riskReduction, spreadBps: previous?.spreadBps ?? ref, capPct: previous?.capPct ?? grid.rules.maxWeightPct,
  }
  const caps = capOptions(grid)
  if (!caps.includes(state.capPct)) state.capPct = grid.rules.maxWeightPct
  let row: number | null = startRow
  const ids = Object.keys(grid.selected) as StrategyId[]

  const src = grid.source
  content.innerHTML = `
    ${pageHeading("Matrice des candidats", `${int.format(n)} candidats, de ${escape(monthName(grid.period.start))} à ${escape(monthName(grid.period.end))}. Réglez les critères, ou cliquez dans un graphique.`,
      `<div class="segments" role="group" aria-label="Charger une stratégie">${ids.map((id) => `<button type="button" data-load="${official[id]}">Charger ${id}</button>`).join("")}${grid.official ? ids.map((id) => `<button type="button" data-load="${grid.selected[id]}">${id} proposée</button>`).join("") : ""}</div>`)}
    ${extendedServed ? `<div class="grid-choice"><div class="segments" role="group" aria-label="Matrice affichée"><button type="button" data-extended="0" aria-pressed="${!grid.official}">Matrice actuelle</button><button type="button" data-extended="1" aria-pressed="${!!grid.official}">Matrice élargie</button></div>
      ${corrected ? "<p>Le Sharpe affiché est corrigé du biais du survivant. A et B « proposées » sont des remplaçantes à l’étude : les stratégies officielles ne changent pas.</p>" : ""}</div>` : ""}
    ${mode === "prerecorded" ? '<p class="notice">Grille préenregistrée : l’API du moteur ne répond pas.</p>' : ""}
    <div class="matrix">
      <form class="matrix-form" novalidate aria-label="Critères du candidat">
        <fieldset><legend>Poids des critères</legend>
          ${sliders.map((k) => `<label class="control"><span>${escape(pillarLabel(k))} <output data-weight-out="${escape(k)}"></output></span>
            <input data-weight="${escape(k)}" type="range" min="${bounds.min}" max="${bounds.max}" step="${bounds.step}"></label>`).join("")}
          <p class="control"><span>${escape(pillarLabel(rest))} (le reste) <output data-weight-out="${escape(rest)}"></output></span></p>
          <p id="weights-error" class="field-error" role="alert" hidden></p>
        </fieldset>
        <fieldset><legend>Critères</legend>
          ${criteria.map((k) => select(`c-${k}`, criterionName(k), options(grid, k).filter((v) => v !== undefined), state.structure[k] ?? "", (v) => criterionValue(k, v))).join("")}
          ${select("riskReduction", "Réduction du risque", grid.dimensions.riskReductions.map((_, i) => i), state.riskReduction, (v) => grid.dimensions.riskReductions[Number(v)]!)}
        </fieldset>
        <fieldset><legend>Hypothèses</legend>
          <label class="control"><span>Spread bid-ask <output id="spread-out"></output></span>
            <input id="spreadBps" type="range" min="0" max="10" step="0.5"></label>
          ${select("capPct", "Plafond par titre", caps, state.capPct, (v) => `${short(Number(v))} %${Number(v) === grid.rules.maxWeightPct ? "" : ` (${ids.join(" et ")} seulement)`}`)}
          ${criteria.includes("legSize") ? "" : `<p class="small muted">${grid.rules.longCount} titres achetés et ${grid.rules.shortCount} vendus pour tous les candidats.</p>`}
        </fieldset>
        <div class="use"><button type="button" id="use" class="primary">Choisir ce candidat</button>
          <p id="use-status" class="small" role="status"></p></div>
      </form>
      <div class="matrix-main">
        <dl class="metrics three" id="cand-metrics" aria-live="polite"></dl>
        <div id="cand-warnings"></div>
        <figure class="panel" id="scatter-figure">
          <header class="panel-header"><h2>Sharpe ${corrected ? "corrigé " : ""}et perte maximale</h2><p class="unit" id="scatter-unit"></p></header>
          <ul class="legend">
            <li><i class="dot faint" aria-hidden="true"></i>bêta hors tolérance</li><li><i class="dot ok" aria-hidden="true"></i>bêta dans ±${num(grid.rules.betaTolerance)}</li>
            <li><i class="dot family" aria-hidden="true"></i>mêmes critères, autres poids</li><li><i class="ring sel" aria-hidden="true"></i>votre candidat</li>
          </ul>
          <p class="readout" id="scatter-readout">Cliquez un point pour choisir ce candidat.</p>
          <canvas class="scatter" role="img"></canvas>
          <details class="provenance"><summary>Unités et source</summary><p><b>Unités</b> perte maximale en % (valeur absolue) ; Sharpe annualisé en excès d’ESTER, au spread choisi</p>
            <p><b>Données</b> ${escape(src.provider)}, extraites le ${escape(src.extractedOn)}</p><p><b>Moteur</b> ${escape(src.engine)}</p></details>
        </figure>
        <figure class="panel" id="heat-figure">
          <header class="panel-header"><h2>Sharpe ${corrected ? "corrigé " : ""}selon les poids</h2><p class="unit">${escape(pillarLabel(pillars[0]!).toLowerCase())} en ligne, ${escape(pillarLabel(pillars[1]!).toLowerCase())} en colonne, en %</p></header>
          <div id="heat"></div>
        </figure>
        <section class="panel" aria-labelledby="robust-title">
          <header class="panel-header"><h2 id="robust-title">Le résultat tient-il ?</h2><p class="unit">Sharpe en excès d’ESTER</p></header>
          <div id="robust"></div>
        </section>
        <details class="panel read-first"><summary><h2>À lire avant de choisir</h2></summary>
          <ul>
            <li><strong>Tous ces chiffres sont en échantillon.</strong> Les ${int.format(n)} candidats sont évalués sur l’historique qui sert aussi à les choisir : le meilleur Sharpe de la grille est optimiste par construction.</li>
            <li><strong>Validation glissante.</strong> En re-choisissant les réglages chaque année avec le seul passé, le Sharpe ${corrected ? "brut " : ""}tombe à ${ids.map((id) => `${num(grid.walkForward[id].sharpe)} (${id}${corrected ? " proposée" : ""}), contre ${num(grid.walkForward[id].inSampleSharpeSameMonths)} en échantillon sur les mêmes ${grid.walkForward[id].months} mois`).join(" et ")}. Elle n’est calculée que pour ces deux-là.</li>
            <li><strong>Préférez un plateau à un pic.</strong> Un bon candidat garde un Sharpe proche quand on bouge un poids de ${bounds.step} points et sur les deux moitiés de la période.</li>
            <li><strong>Deux moteurs.</strong> La grille est une approximation mensuelle, au plafond de ${short(grid.rules.maxWeightPct)} %. ${grid.dailyExact ? `Pour ${ids.join(" et ")}, la page affiche le moteur quotidien exact, seul calculé pour les autres plafonds.` : "Le moteur quotidien exact donne des chiffres un peu différents."}</li>
            ${grid.limits.map((l) => `<li>${escape(l)}</li>`).join("")}
          </ul>
        </details>
      </div>
    </div>`

  const $ = <T extends HTMLElement>(sel: string) => content.querySelector<T>(sel)!
  const canvas = $<HTMLCanvasElement>("canvas.scatter")
  const scatterFigure = $("#scatter-figure")
  let scatter: ScatterHandle | undefined

  const atSpread = (sharpe: number, r: number) => sharpeAtSpread(sharpe, grid.candidates.volatility[r]!, grid.candidates.turnover[r]!, ref, state.spreadBps)
  const adj = (r: number) => atSpread(scores[r]!, r)
  const structureOfState = () => structureIndex(grid, state.structure)

  function resolve() {
    const s = structureOfState()
    state.weights[rest] = 100 - sliders.reduce((sum, k) => sum + state.weights[k]!, 0)
    const w = findWeights(grid, state.weights)
    const error = $("#weights-error")
    if (w < 0) {
      error.hidden = false
      error.textContent = `${pillarLabel(rest)} à ${state.weights[rest]} % : chaque poids doit rester entre ${bounds.min} et ${bounds.max} %. Ajustez les curseurs.`
    } else error.hidden = true
    row = s >= 0 && w >= 0 ? rowOf(index, { structure: s, weights: w, riskReduction: state.riskReduction }) ?? null : null
  }

  function drawOutputs() {
    content.querySelectorAll<HTMLElement>("[data-weight-out]").forEach((out) => { out.textContent = `${state.weights[out.dataset.weightOut!]} %` })
    $("#spread-out").textContent = `${short(state.spreadBps)} bps${state.spreadBps === ref ? " (référence)" : ""}`
  }

  function drawMetrics() {
    const box = $("#cand-metrics")
    if (row === null) { box.innerHTML = '<div class="metric"><dt>Candidat</dt><dd>—</dd><dd class="metric-detail">combinaison hors de la grille</dd></div>'; return }
    const id = strategyOf(grid, row)
    // Matrice élargie : la validation glissante est celle du choix des remplaçantes, pas de A et B officielles.
    const wfId = grid.official ? proposalOf(grid, row) : id
    const wf = wfId ? grid.walkForward[wfId] : null
    const ex = exactStats(grid, row, state.capPct)
    if (!ex && !availableAtCap(grid, row, state.capPct)) {
      box.innerHTML = `<div class="metric"><dt>Candidat</dt><dd>—</dd><dd class="metric-detail">plafond de ${short(state.capPct)} % calculé pour A et B seulement</dd></div>`
      return
    }
    const st = ex ?? statsOf(grid, row)
    const sharpe = ex ? sharpeAtSpread(ex.sharpe, ex.volatility, ex.turnover, ref, state.spreadBps) : adj(row)
    const ret = returnAtSpread(st.annualReturn, st.turnover, ref, state.spreadBps)
    const spreadTxt = `spread ${short(state.spreadBps)} bps`
    const items: [string, string, string][] = [
      [corrected ? "Sharpe corrigé, en échantillon" : "Sharpe en échantillon", num(sharpe), ex
        ? `moteur quotidien exact, ${spreadTxt}`
        : corrected ? `brut : ${num(atSpread(grid.candidates.sharpe[row]!, row))}, ${spreadTxt}` : `approximation mensuelle, ${spreadTxt}`],
      ["Sharpe en validation glissante", wf ? num(wf.sharpeCorrected ?? wf.sharpe) : "non calculé",
        wf ? wf.sharpeCorrected !== undefined ? `corrigé ; brut : ${num(wf.sharpe)}, contre ${num(wf.inSampleSharpeSameMonths)} en échantillon` : `de ${monthName(wf.start)} à ${monthName(wf.end)}, contre ${num(wf.inSampleSharpeSameMonths)} en échantillon` : grid.official ? "seulement pour A et B proposées" : `repère : ${ids.map((x) => `${x} ${num(grid.walkForward[x].sharpe)}`).join(", ")}`],
      ...(grid.candidates.sortino ? [["Sortino", num(grid.candidates.sortino[row]!), `brut, spread ${short(ref)} bps`] as [string, string, string]] : []),
      ["Rendement annuel", pct(ret), corrected ? "composé, brut" : ex ? "composé" : "composé, approximation"],
      ["Perte maximale", pct(st.maxDrawdown), corrected ? "depuis le plus haut, brute" : "depuis le plus haut"],
      ["Bêta réalisé", num(st.beta), `cible ±${num(grid.rules.betaTolerance)}`],
      ["Rotation", `${num(st.turnover, 1)} ×`, "le capital par an"],
    ]
    box.innerHTML = stats(items.map(([name, value, detail], i) => ({ name, value, detail: escape(detail), tone: i === 1 ? "metric-wf" : "" })))
  }

  function drawWarnings() {
    const box = $("#cand-warnings")
    if (row === null) { box.innerHTML = ""; return }
    const st = exactStats(grid, row, state.capPct) ?? statsOf(grid, row)
    const id = strategyOf(grid, row)
    const notes: string[] = []
    if (!availableAtCap(grid, row, state.capPct)) notes.push(`<strong>Plafond ${short(state.capPct)} %</strong> : seuls A et B ont été simulés avec ce plafond (moteur quotidien exact). Revenez à ${num(grid.rules.maxWeightPct, 0)} % ou chargez A ou B.`)
    if (id) notes.push(`<strong>Stratégie ${id}</strong> : retenue par le moteur${id === "A" ? " (meilleur Sharpe, bêta dans la tolérance)" : ` (meilleur Sharpe avec une perte maximale limitée à ${pct(grid.rules.drawdownTarget, 0)})`}.`)
    else if (proposalOf(grid, row)) notes.push(`<strong>Remplaçante proposée pour ${proposalOf(grid, row)}</strong>, pas encore adoptée.`)
    else if (availableAtCap(grid, row, state.capPct)) notes.push(`Ce candidat n’a pas de validation glissante : son Sharpe de ${num(adj(row))} est à lire comme un plafond, pas comme une prévision.`)
    if (!betaOk(st.beta, grid.rules.betaTolerance)) notes.push(`<strong>Bêta hors tolérance</strong> : ${num(st.beta)} contre ±${num(grid.rules.betaTolerance)}. Le portefeuille n’est pas neutre au marché.`)
    if (st.maxDrawdown < grid.rules.drawdownTarget) notes.push(`<strong>Perte maximale</strong> : ${pct(st.maxDrawdown)}, sous la limite de ${pct(grid.rules.drawdownTarget, 0)} retenue pour B.`)
    box.innerHTML = `<ul class="cand-notes">${notes.map((t) => `<li>${t}</li>`).join("")}</ul>`
  }

  function drawRobust() {
    const box = $("#robust")
    if (row === null) { box.innerHTML = '<p class="muted">Aucun candidat pour ces réglages.</p>'; return }
    const st = statsOf(grid, row)
    const nb = neighbours(grid, row)
    const rk = rank(grid, row)
    const shift = (r: number) => adj(r) - scores[r]!
    const d = shift(row)
    box.innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Robustesse du candidat">
      <table class="robust"><thead><tr><th scope="col">Mesure</th><th scope="col" class="number">Valeur</th><th scope="col">Lecture</th></tr></thead><tbody>
        <tr><th scope="row">Sharpe ${corrected ? "brut " : ""}${escape(grid.period.start.slice(0, 4))}-${Number(grid.period.halfSplit.slice(0, 4)) - 1}</th><td class="number">${num(st.sharpeFirstHalf + d)}</td><td rowspan="2">${st.sharpeSecondHalf < 0.5 * st.sharpeFirstHalf ? "nettement plus faible sur la seconde moitié" : "comparable sur les deux moitiés"}</td></tr>
        <tr><th scope="row">Sharpe ${corrected ? "brut " : ""}${escape(grid.period.halfSplit.slice(0, 4))}-${escape(grid.period.end.slice(0, 4))}</th><td class="number">${num(st.sharpeSecondHalf + d)}</td></tr>
        <tr><th scope="row">Voisins à ±${bounds.step} points (${nb.count})</th><td class="number">${num(nb.mean + d)} <span class="muted">pire ${num(nb.worst + d)}</span></td><td>${nb.mean >= scores[row]! - 0.15 ? "plateau : le choix des poids compte peu" : "pic : le Sharpe dépend du réglage exact"}</td></tr>
        <tr><th scope="row">Rang dans la grille</th><td class="number">${int.format(rk.rank)} / ${int.format(rk.total)}</td><td>même règle de réduction du risque</td></tr>
      </tbody></table></div>
      <p class="muted small">Sharpe des deux moitiés et des voisins décalés du même écart de spread que le candidat (approximation).</p>`
  }

  function drawHeat() {
    const s = structureOfState()
    const box = $("#heat")
    if (s < 0) { box.innerHTML = '<p class="muted">Structure hors de la grille.</p>'; return }
    const h = heatmap(grid, s, state.riskReduction, state.weights)
    const vals = h.cells.flat().filter((c) => c.row !== null).map((c) => adj(c.row!))
    const lo = Math.min(...vals), hi = Math.max(...vals)
    const tone = (v: number) => Math.round(8 + 82 * ((v - lo) / (hi - lo || 1)))
    box.innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Carte de chaleur du Sharpe">
      <table class="heat"><thead><tr><th scope="col"><span class="visually-hidden">${escape(pillarLabel(pillars[0]!))} \\ ${escape(pillarLabel(pillars[1]!))}</span></th>${h.axis.map((v) => `<th scope="col" class="number">${v}</th>`).join("")}</tr></thead>
      <tbody>${h.cells.map((line, i) => `<tr><th scope="row" class="number">${h.axis[i]}</th>${line.map((c) => {
        if (c.row === null) return '<td class="empty"></td>'
        const v = adj(c.row)
        const mark = strategyOf(grid, c.row)
        const selected = c.row === row
        return `<td><button type="button" data-row="${c.row}" style="--heat:${tone(v)}%" class="${selected ? "selected" : ""}${tone(v) > 55 ? " strong" : ""}"
          aria-pressed="${selected}" aria-label="${escape(Object.entries(grid.dimensions.weights[grid.candidates.weights[c.row]!]!).map(([k, x]) => `${pillarLabel(k)} ${x} %`).join(", "))} : Sharpe ${num(v)}${mark ? `, stratégie ${mark}` : ""}">${num(v)}${mark ? `<sup>${mark}</sup>` : ""}</button></td>`
      }).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="muted small">Avec les autres critères du formulaire, le Sharpe va de ${num(lo)} à ${num(hi)}. Case vide : combinaison hors de la grille.</p>`
    box.querySelectorAll<HTMLButtonElement>("button[data-row]").forEach((b) => b.addEventListener("click", () => {
      loadRow(Number(b.dataset.row))
      box.querySelector<HTMLButtonElement>("button.selected")?.focus()
    }))
  }

  function drawScatterChart() {
    const width = Math.floor(scatterFigure.clientWidth)
    if (width <= 0) return
    const c = grid.candidates
    const s = structureOfState()
    const rr = state.riskReduction
    const points: ScatterPoint[] = []
    for (let i = 0; i < n; i++) {
      if (c.riskReduction[i] !== rr) continue
      const layer = c.structure[i] === s ? "family" : betaOk(c.beta[i]!, grid.rules.betaTolerance) ? "ok" : "out"
      points.push({ row: i, x: -c.maxDrawdown[i]! * 100, y: adj(i), layer })
    }
    points.sort((a, b) => (a.layer === "family" ? 1 : 0) - (b.layer === "family" ? 1 : 0))
    const marks: ScatterMark[] = ids.map((id) => {
      const r = official[id]
      return { row: r, x: -c.maxDrawdown[r]! * 100, y: adj(r), tone: id === "A" ? "a" : "b", label: c.riskReduction[r] === rr ? id : `${id}*` }
    })
    if (grid.official) for (const id of ids) {
      const r = grid.selected[id]
      marks.push({ row: r, x: -c.maxDrawdown[r]! * 100, y: adj(r), tone: id === "A" ? "a" : "b", label: `${id} proposée${c.riskReduction[r] === rr ? "" : "*"}` })
    }
    if (row !== null) marks.push({ row, x: -c.maxDrawdown[row]! * 100, y: adj(row), tone: "selected", label: "candidat" })
    scatter = drawScatter(canvas, {
      width, height: width < 520 ? 260 : 320, points, marks,
      xLabel: (v) => `${num(v, 0)} %`, yLabel: (v) => num(v, 1),
    })
    $("#scatter-unit").textContent = `règle « ${grid.dimensions.riskReductions[rr]} » · ${int.format(points.length)} candidats${marks.some((m) => m.label.endsWith("*")) ? " · * = autre règle de réduction du risque" : ""}`
    canvas.setAttribute("aria-label", `Nuage de ${points.length} candidats : Sharpe contre max drawdown. Candidat choisi : ${row === null ? "aucun" : `Sharpe ${num(adj(row))}, max drawdown ${pct(c.maxDrawdown[row]!)}`}.`)
  }

  function syncForm() {
    for (const k of criteria) $<HTMLSelectElement>(`#c-${CSS.escape(k)}`).value = String(state.structure[k])
    $<HTMLSelectElement>("#riskReduction").value = String(state.riskReduction)
    $<HTMLSelectElement>("#capPct").value = String(state.capPct)
    content.querySelectorAll<HTMLInputElement>("[data-weight]").forEach((input) => { input.value = String(state.weights[input.dataset.weight!]) })
    $<HTMLInputElement>("#spreadBps").value = String(state.spreadBps)
  }

  function update() {
    resolve()
    drawOutputs()
    drawMetrics()
    drawWarnings()
    drawRobust()
    drawHeat()
    drawScatterChart()
    $<HTMLButtonElement>("#use").disabled = row === null || !availableAtCap(grid, row, state.capPct)
    const current = getSelection()
    $("#use-status").textContent = current && row !== null && current.key === grid.candidates.key[row] && current.spreadBps === state.spreadBps && current.capPct === state.capPct ? "C’est votre candidat actuel." : ""
  }

  function loadRow(r: number) {
    const ch = choiceOf(grid, r)
    state.structure = { ...grid.dimensions.structures[ch.structure]! }
    state.weights = { ...grid.dimensions.weights[ch.weights]! }
    state.riskReduction = ch.riskReduction
    syncForm(); update()
  }

  // Événements du formulaire.
  for (const k of criteria) $<HTMLSelectElement>(`#c-${CSS.escape(k)}`).addEventListener("change", (e) => {
    state.structure[k] = options(grid, k).find((v) => String(v) === (e.target as HTMLSelectElement).value)!
    update()
  })
  for (const k of ["riskReduction", "capPct"] as const) $<HTMLSelectElement>(`#${k}`).addEventListener("change", (e) => { state[k] = Number((e.target as HTMLSelectElement).value); update() })
  content.querySelectorAll<HTMLInputElement>("[data-weight]").forEach((input) => input.addEventListener("input", () => { state.weights[input.dataset.weight!] = Number(input.value); update() }))
  $<HTMLInputElement>("#spreadBps").addEventListener("input", (e) => { state.spreadBps = Number((e.target as HTMLInputElement).value); update() })
  content.querySelectorAll<HTMLButtonElement>("[data-load]").forEach((b) => b.addEventListener("click", () => loadRow(Number(b.dataset.load))))
  content.querySelectorAll<HTMLButtonElement>("[data-extended]").forEach((b) => b.addEventListener("click", () => {
    extended = b.dataset.extended === "1"
    renderParametres(content)
  }))
  $("form.matrix-form").addEventListener("submit", (e) => e.preventDefault())

  canvas.addEventListener("click", (e) => { const r = scatter?.nearest(e.clientX, e.clientY); if (r != null) loadRow(r) })
  canvas.addEventListener("mousemove", (e) => {
    const r = scatter?.nearest(e.clientX, e.clientY)
    const out = $("#scatter-readout")
    if (r == null) { out.textContent = "Cliquez un point pour choisir ce candidat."; return }
    const st = grid.dimensions.structures[grid.candidates.structure[r]!]!
    out.innerHTML = `<strong>Sharpe ${num(adj(r))}</strong> perte max. ${pct(grid.candidates.maxDrawdown[r]!)}, bêta ${num(grid.candidates.beta[r]!)}, poids ${weightsLabel(grid.dimensions.weights[grid.candidates.weights[r]!]!)}, ${criteria.map((k) => escape(criterionValue(k, st[k]))).join(", ")}`
  })

  $("#use").addEventListener("click", () => {
    if (row === null || !availableAtCap(grid, row, state.capPct)) return
    const ch = choiceOf(grid, row)
    const ex = exactStats(grid, row, state.capPct)
    const st = ex ?? statsOf(grid, row)
    setSelection({
      row, extended: !!grid.official, key: grid.candidates.key[row]!, strategy: strategyOf(grid, row),
      structure: grid.dimensions.structures[ch.structure]!, weights: grid.dimensions.weights[ch.weights]!,
      riskReduction: grid.dimensions.riskReductions[ch.riskReduction]!,
      stats: { sharpe: ex ? sharpeAtSpread(ex.sharpe, ex.volatility, ex.turnover, ref, state.spreadBps) : adj(row), annualReturn: returnAtSpread(st.annualReturn, st.turnover, ref, state.spreadBps), volatility: st.volatility,
        maxDrawdown: st.maxDrawdown, beta: st.beta, turnover: st.turnover },
      spreadBps: state.spreadBps, capPct: state.capPct, engine: ex ? "daily-exact" : "monthly-approx", chosenAt: new Date().toISOString(),
    })
    update()
  })

  let lastWidth = 0
  const observer = new ResizeObserver(() => {
    const w = scatterFigure.clientWidth
    if (w !== lastWidth) { lastWidth = w; drawScatterChart() }
  })
  observer.observe(scatterFigure)
  addEventListener(THEME_EVENT, drawScatterChart)
  teardown = () => { observer.disconnect(); removeEventListener(THEME_EVENT, drawScatterChart); teardown = undefined }

  syncForm()
  update()
}

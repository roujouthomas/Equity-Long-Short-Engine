// Adresses de l’application et recherche de la palette « Aller à… ». Fonctions pures, testées dans nav.test.ts.
export type Page = "home" | "strategies" | "parametres" | "portfolio" | "client" | "research" | "investment"

export const PAGES: { page: Page; hash: string; title: string; hint: string; kit?: boolean }[] = [
  { page: "home", hash: "#accueil", title: "Accueil", hint: "L’essentiel en une page" },
  { page: "strategies", hash: "#strategies", title: "Stratégies", hint: "Performance, risque et frais" },
  { page: "parametres", hash: "#parametres", title: "Matrice", hint: "Comparer et régler les candidats" },
  { page: "portfolio", hash: "#portefeuille", title: "Portefeuille", hint: "Positions mois par mois" },
  { page: "client", hash: "#client", title: "Rapport client", hint: "Profil et PDF" },
  { page: "research", hash: "#research", title: "Titres", hint: "Fiches des sociétés", kit: true },
  { page: "investment", hash: "#investment", title: "Portefeuille fictif", hint: "Exemple du kit de départ", kit: true },
]

/** Page d’une adresse (`strategies/B/risque` → strategies) ; null si elle est inconnue. */
export function pageOf(route: string): Page | null {
  const head = route.split("/")[0]!
  if (!head) return "home"
  return PAGES.find((p) => p.hash.slice(1) === head)?.page ?? null
}

export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr-FR")

export type Entry = { label: string; hint: string; hash: string; group: string; keywords?: string }

/** Entrées qui contiennent tous les mots de la recherche ; celles dont le nom commence par elle passent devant. */
export function searchEntries(entries: Entry[], query: string, limit = 12): Entry[] {
  const q = fold(query.trim())
  if (!q) return entries.slice(0, limit)
  const words = q.split(/\s+/)
  const score = (e: Entry) => fold(e.label).startsWith(q) ? 0 : fold(e.label).includes(q) ? 1 : 2
  return entries
    .filter((e) => { const text = fold(`${e.label} ${e.hint} ${e.keywords ?? ""}`); return words.every((w) => text.includes(w)) })
    .map((e, i) => ({ e, i, s: score(e) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, limit)
    .map(({ e }) => e)
}

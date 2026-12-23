// Lecture de long_short_stoxx600/resultats/rets_v3.csv (date, A, B, BENCH, STOXX600, RF, B_f, A_corr, B_corr, STOXX600_PRIX).
// BENCH = indice maison (titres actuels du STOXX 600, capitalisation reconstituée), référence et bêta ; absent des anciens fichiers.
// STOXX600 = dividendes réinvestis (ETF), série du moteur ; STOXX600_PRIX = indice de prix.
// Unités : rendements mensuels en décimal ; B_f = facteur d’exposition de B.

export type ReturnsTable = {
  months: string[]
  A: number[]
  B: number[]
  STOXX600: number[]
  STOXX600_PRIX: number[]
  BENCH?: number[]
  /** Rendements nets du biais du survivant. */
  A_corr?: number[]
  B_corr?: number[]
  RF: number[]
}

export function parseReturnsCsv(text: string): ReturnsTable {
  const [header, ...lines] = text.trim().split(/\r?\n/)
  const columns = header!.split(",")
  const index = (name: string) => {
    const i = columns.indexOf(name)
    if (i < 0) throw new Error(`Colonne ${name} absente de rets_v3.csv`)
    return i
  }
  const [date, a, b, stoxx, rf, price] = ["date", "A", "B", "STOXX600", "RF", "STOXX600_PRIX"].map(index) as [number, number, number, number, number, number]
  const table: ReturnsTable = { months: [], A: [], B: [], STOXX600: [], STOXX600_PRIX: [], RF: [] }
  const bench = columns.indexOf("BENCH")
  if (bench >= 0) table.BENCH = []
  const corrected = (["A_corr", "B_corr"] as const).filter((name) => columns.includes(name)).map((name) => ({ values: table[name] = [] as number[], i: columns.indexOf(name) }))
  for (const line of lines) {
    const cells = line.split(",")
    table.months.push(cells[date]!)
    table.A.push(Number(cells[a]))
    table.B.push(Number(cells[b]))
    table.STOXX600.push(Number(cells[stoxx]))
    table.STOXX600_PRIX.push(Number(cells[price]))
    if (bench >= 0) table.BENCH!.push(Number(cells[bench]))
    table.RF.push(Number(cells[rf]))
    for (const { values, i } of corrected) values.push(Number(cells[i]))
  }
  return table
}

export type Issuer = {
  id: string
  name: string
  isin: string | null
  sector: string | null
  country: string | null
  currency: string | null
  close: string | null
  closeDate: string | null
  return1m: string | null
  return1y: string | null
  vsBenchmark: string | null
  vsBenchmarkSince: string | null
  marketCap: string | null
  evToEbitda: string | null
  netDebtToEbitda: string | null
  revenueGrowth: string | null
  operatingMargin: string | null
  benchmarkWeight: string | null
  fundWeight: string | null
  news: { title: string; date: string | null; publisher: string | null; url: string | null } | null
}

export type Constituent = {
  issuerId: string | null
  name: string
  weight: string
  currency: string | null
  sector: string | null
  country: string | null
  reason: string | null
}

export type Position = {
  issuerId: string
  name: string
  sector: string | null
  country: string | null
  weight: string
  benchmarkWeight: string
  activeWeight: number
}

export type Exposure = {
  key: string | null
  fundWeight: number
  benchmarkWeight: number
  activeWeight: number
}

export type WorkshopSnapshot = {
  fund: { name: string }
  portfolio: {
    simulated: boolean
    totalWeight: number
    positions: Position[]
    exposures: { sectors: Exposure[]; countries: Exposure[] }
  }
  marketAsOf: string | null
  benchmark: {
    name: string
    asOf: string
    totalWeight: number
    matched: number
    constituents: Constituent[]
  }
  issuers: Issuer[]
}

// ---------------------------------------------------------------------------
// API du moteur long/short STOXX 600. Contrat détaillé (routes, exemples, erreurs) : backend/API.md.
// Champs en camelCase. Règle d’unités : un nom finissant par `Pct` est en % (20 = 20 %) ;
// sans suffixe, un rendement, un poids ou une contribution est en décimal (0,01 = 1 %).
// Montants en EUR. Mois au format AAAA-MM. Rendements en euros, titre par titre.

export type StrategyId = "A" | "B"

/**
 * Clé d’un candidat de la grille, par exemple `vol1y_beta1y.mom12_1_rev1m.ivol.h3.w20-35-45.none`
 * (définition faible risque . momentum . pondération . détention . poids des piliers en % . règle de risque).
 * Les routes par stratégie acceptent "A", "B" ou une clé de candidat.
 */
export type CandidateKey = string
export type StrategyRef = StrategyId | CandidateKey

export type ApiSource = { provider: string; extractedOn: string; engine: string }

/** Champs communs à toutes les réponses. */
export type ApiEnvelope = {
  source: ApiSource
  units: Record<string, string>
  limits: string[]
  /** Vrai pour les JSON statiques écrits au build (démo GitHub Pages). */
  prerecorded?: boolean
}

export type StrategyParams = {
  /** Poids des piliers faible risque / rendement du dividende / momentum, en %. */
  pillarWeights: GridWeights
  longCount: number
  shortCount: number
  weighting: string
  maxWeightPct: number
  rebalancing: string
  hedge: string
  /** Cible de volatilité annuelle en % (B seulement), null sinon. */
  volTargetPct: number | null
  /** Coupe-circuit : perte mensuelle (en excès, %) au-delà de laquelle l’exposition est divisée par deux le mois suivant. Absent des anciennes réponses. */
  circuitBreakerPct?: number | null
  /** Plafond par titre de la jambe short, en %. */
  shortMaxWeightPct?: number
  /** Scores comparés à ceux du même secteur. */
  sectorNeutral?: boolean
  /** Capitalisation minimale à la date du signal, en Md EUR. */
  minCapBn?: number
  /** beta : notionnel short réduit pour égaler le bêta de la jambe longue ; full : 100 % du capital. */
  shortExposure?: "full" | "beta"
}

export type StrategyStats = {
  sharpe: number
  /** Décimaux annuels. */
  annualReturn: number
  volatility: number
  maxDrawdown: number
  beta: number
  /** Multiple du capital par an. */
  turnover: number
  /** % du capital par an. */
  totalCostPct: number
  /** Net du biais du survivant. */
  walkForwardSharpe?: number
  /** Sharpe net du biais du survivant, à préférer au brut pour comparer. */
  sharpeCorrected?: number
  sortino?: number
}

export type StrategySummary = {
  id: StrategyId
  /** Clé du candidat de la grille qui correspond à A ou B. */
  key: CandidateKey
  name: string
  params: StrategyParams
  stats: StrategyStats
}

export type StrategiesResponse = ApiEnvelope & { strategies: StrategySummary[] }

/** Moteur qui a produit les chiffres : quotidien exact (A, B) ou approximation mensuelle (autres candidats). */
export type EngineKind = "daily-exact" | "monthly-approx"

/**
 * Décomposition du rendement mensuel net, en décimal du capital.
 * Pour chaque mois : long + short + hedge + riskFree − repo − costs = returns (à 1e-9 près).
 */
export type Attribution = {
  /** P&L de la jambe longue. */
  long: number[]
  /** P&L de la jambe short (dividendes payés compris). */
  short: number[]
  /** P&L du future de couverture du bêta. */
  hedge: number[]
  /** Rémunération du capital au taux sans risque. */
  riskFree: number[]
  /** Coût du repo sur le notionnel short (positif = coût). */
  repo: number[]
  /** Spread des titres et du future (positif = coût). */
  costs: number[]
}

export type SeriesResponse = ApiEnvelope & {
  strategy: StrategyRef
  engine?: EngineKind
  /** Décomposition du rendement, pour la vue portefeuille. */
  attribution?: Attribution
  /** STOXX 600 dividendes réinvestis, approché par un ETF (`stoxx600_tr_etf`), rendements mensuels en décimal. */
  stoxx600Tr?: number[]
  /** Indice maison : titres actuels du STOXX 600, capitalisation reconstituée, achat-conservation depuis 2010 (référence et bêta). */
  benchmark?: number[]
  /** AAAA-MM. */
  months: string[]
  /** Rendements mensuels nets de frais, en décimal. */
  returns: number[]
  value?: number[]
  drawdown?: number[]
  rollingBeta36m?: (number | null)[]
  calendarYears?: { year: number; strategy: number; stoxx600: number }[]
  /** STOXX 600 indice de prix (hors dividendes), rendements mensuels en décimal. */
  stoxx600: number[]
  /** Taux sans risque (ESTER), rendement mensuel en décimal. */
  riskFree: number[]
}

export type CostLine = { pctPerYear: number; eurPerYear: number }

export type CostsResponse = ApiEnvelope & {
  strategy: StrategyRef
  /** indexDivPct : dividende ajouté à l’indice de couverture, 0 si la série est déjà dividendes réinvestis. */
  params: { spreadBps: number; repoBps: number; indexDivPct: number; capitalEur: number }
  costs: { spread: CostLine; repoMargin: CostLine; repoEster: CostLine; hedge: CostLine; total: CostLine }
  /** Turnover des jambes, multiple du capital par an (achats + ventes). */
  turnover: number
  sharpe: number
  annualReturn: number
  /** Série nette recalculée, rendements mensuels en décimal. */
  months?: string[]
  netReturns?: number[]
}

export type UniverseResponse = ApiEnvelope & (
  | { available: false }
  | { available: true; months: string[]; returns: number[] }
)

// --- Grille d’optimisation : GET /api/grid -----------------------------------
// Format décidé dans l’issue #16. Produite par long_short_stoxx600/resultats/export_grille_v3.py
// (notebook v3, sections 21 à 24) ; le backend servira le même format.
// 9 576 combinaisons (7 mesures du faible risque × 6 du momentum × 2 pondérations × 2 détentions × 57 jeux de poids)
// × 4 règles de risque (none, vt6, vt8, vt10) = 38 304 candidats. Les règles « dd » du notebook ne sont pas exportées.
// Format en colonnes : la ligne i de chaque tableau de `candidates` décrit le même candidat.
// Unités : rendements, volatilités et drawdowns en décimal annuel ; Sharpe en excès d’ESTER, annualisé ;
// turnover en multiple du capital par an ; poids des piliers en %.

/** Règle de réduction du risque : aucune, vol cible 6, 8 ou 10 %, coupe-circuit (cb4, cb6, cb8), ou une vol cible avec coupe-circuit (vt6_cb6…). */
export type RiskRule = string

export type GridStructure = {
  /** Mesure du pilier faible risque (ex. « bêta », « 1y »). */
  volDefinition: string
  /** Mesure du pilier momentum (ex. « 12-1 & retour 1m »). */
  momentumDefinition: string
  /** Pondération dans une jambe : « equal » ou « invvol ». */
  weighting: string
  minHoldMonths: number
  /** Plafond par titre de la jambe short, en % (10 = comme la jambe longue). Absent dans les anciens exports. */
  shortCapPct?: number
  /** Critère ajouté par le moteur : affiché dans le formulaire sous son nom. */
  [criterion: string]: string | number | boolean | undefined
}

/** Poids de chaque pilier, en %, somme 100. Un pilier ajouté par le moteur est une clé de plus ; la dernière clé est « le reste ». */
export type GridWeights = { lowRisk: number; dividendYield: number; momentum: number; [pillar: string]: number }

export type GridCandidates = {
  /** Clé du candidat (voir backend/API.md), utilisable dans /api/strategies/{clé}/… */
  key: CandidateKey[]
  /** Indices dans dimensions.structures, dimensions.weights et dimensions.riskReductions. */
  structure: number[]
  weights: number[]
  riskReduction: number[]
  sharpe: number[]
  annualReturn: number[]
  volatility: number[]
  /** Négatif (−0,28 = −28 %). */
  maxDrawdown: number[]
  beta: number[]
  /** Notionnel échangé, achats + ventes, × capital par an. */
  turnover: number[]
  /** Sharpe sur les mois avant period.halfSplit, puis à partir de ce mois. */
  sharpeFirstHalf: number[]
  sharpeSecondHalf: number[]
  /** Matrice élargie : Sortino, et Sharpe net du biais du survivant (à préférer au Sharpe brut pour comparer). */
  sortino?: number[]
  sharpeCorrected?: number[]
}

export type WalkForward = {
  /** Sharpe de la procédure qui re-choisit les paramètres chaque année avec le seul passé. */
  sharpe: number
  annualReturn: number
  maxDrawdown: number
  months: number
  start: string
  end: string
  /** Sharpe du candidat choisi sur tout l’historique, mesuré sur les mêmes mois. */
  inSampleSharpeSameMonths: number
  /** Matrice élargie : Sharpe net du biais du survivant. */
  sharpeCorrected?: number
}

/** Statistiques d’une stratégie : décimaux annuels, Sharpe annualisé en excès d’ESTER, turnover × capital par an. */
export type ExactStats = {
  sharpe: number
  annualReturn: number
  volatility: number
  maxDrawdown: number
  beta: number
  turnover: number
  /** Frais totaux, % du capital par an. */
  totalCostPct: number
}

/**
 * A et B simulés par le moteur quotidien exact (module long_short_stoxx600/engine) pour plusieurs plafonds par titre.
 * `stats.A[i]` correspond à `capsPct[i]`. Produit par export_plafonds_v3.py.
 */
export type DailyExact = {
  engine: "daily-exact"
  source: string
  capsPct: number[]
  /** Plafond de la grille et de la fiche, en %. */
  referenceCapPct: number
  stats: Record<StrategyId, ExactStats[]>
}

export type GridResponse = ApiEnvelope & {
  engine: "monthly-approx"
  /** Nombre de candidats (longueur de chaque colonne). */
  count: number
  period: { start: string; end: string; months: number; halfSplit: string }
  rules: {
    spreadBps: number
    hedgeSpreadBps: number
    repoBps: number
    repoAddsEster: boolean
    indexDividendPct: number
    betaTolerance: number
    /** Tolérance de bêta réellement appliquée au choix de A et de B : si moins de 5 % des candidats sont dans ±betaTolerance,
     * le notebook garde les 5 % les plus proches de 0 (seuil élargi). */
    betaToleranceUsed?: { A: number; B: number }
    drawdownTarget: number
    maxWeightPct: number
    longCount: number
    shortCount: number
    convertToEur: boolean
    hedgeHorizonDays: number
    hedgeShrink: number
  }
  /** Libellés du notebook ; `riskRules[i]` est l’identifiant de `riskReductions[i]`. */
  dimensions: { structures: GridStructure[]; weights: GridWeights[]; riskReductions: string[]; riskRules: RiskRule[] }
  candidates: GridCandidates
  /** Lignes de A et de B dans `candidates` : en service dans la matrice élargie, anciennes dans la grille du notebook. */
  selected: Record<StrategyId, number>
  /** Matrice élargie seulement : lignes des anciennes A et B. */
  previous?: Record<StrategyId, number>
  /**
   * Validation glissante de la *procédure de choix* (pas d’un candidat isolé), à afficher
   * à côté du Sharpe en échantillon de tout candidat choisi dans la grille.
   */
  walkForward: Record<StrategyId, WalkForward>
  /** Chiffres exacts de A et B selon le plafond par titre (facultatif). */
  dailyExact?: DailyExact
}

// --- Positions : GET /api/strategies/{ref}/positions[?month=AAAA-MM] --------

export type PositionsIndexResponse = ApiEnvelope & {
  strategy: StrategyRef
  /** Mois de détention disponibles. */
  months: string[]
}

export type Holding = {
  ticker: string
  name: string
  sector: string
  country: string
  /** Devise de cotation. */
  currency: string
  side: "long" | "short"
  /** Poids au rebalancement, en % du capital, toujours positif (le sens est dans `side`). */
  weightPct: number
  /** Score total (z-score) et score de chaque pilier. */
  score: number
  pillarScores: { lowRisk: number; dividendYield: number; momentum: number }
  /** Rendement du titre sur le mois de détention, décimal. En devise locale tant que le moteur l’est (issue #17). */
  returnEur: number
  /** Contribution au rendement du portefeuille, décimal du capital (négative si un short monte). */
  contribution: number
  /** Mois consécutifs dans la jambe, mois courant compris. */
  monthsHeld: number
}

export type PositionsResponse = ApiEnvelope & {
  strategy: StrategyRef
  /** Mois de détention : positions fixées au rebalancement de fin du mois précédent. */
  month: string
  rebalanceDate: string
  holdings: Holding[]
  /** Titres entrés et sortis par rapport au mois précédent. */
  /** Titres entrés ou sortis au rebalancement (`name` : nom de la société, pour les sortis absents de `holdings`). */
  entered: { ticker: string; name?: string; side: "long" | "short" }[]
  exited: { ticker: string; name?: string; side: "long" | "short" }[]
  hedge: {
    /** Bêta ex ante du portefeuille avant couverture (avant κ) et coefficient κ appliqué. */
    beta: number
    kappa: number
    /** Notionnel du future en % du capital : positif = indice acheté, négatif = vendu. */
    notionalPct: number
  }
  /** Exposition des jambes en multiple du capital : 1 pour A, facteur de la vol cible pour B. */
  exposure?: number
  summary: { longPct: number; shortPct: number; grossPct: number; netPct: number; count: number }
}

// --- Composition figée : GET /api/strategies/{ref}/composition/s{spread}-c{plafond} ---------
// Série, attribution et positions de tous les mois en une réponse, à charger une fois les paramètres
// figés (bouton « Choisir ce candidat »). Exemple : api/strategies/A/composition/s4-c10.
// Sans le dernier segment : spread 4 bps, plafond 10 %. Index : GET /api/compositions.

/** Spread en bps par unité de notionnel échangé ; plafond par titre en % du capital. */
export type CompositionParams = { spreadBps: number; capPct: number }

export type CompositionResponse = ApiEnvelope & {
  strategy: StrategyRef
  /** Clé de grille du candidat (celle de A ou B si `strategy` vaut "A" ou "B"). */
  key: CandidateKey
  params: CompositionParams
  engine: "daily-exact"
  /** Vrai si la composition vient d’un fichier figé (resultats/compositions/) : servie sans numpy et publiée avec la démo. */
  frozen: boolean
  /** Date du figeage (AAAA-MM-JJ), null sinon. */
  frozenOn: string | null
  /** Statistiques sur tout l’historique, après frais : Sharpe en excès d’ESTER, le reste en décimal annuel. */
  stats: { sharpe: number; annualReturn: number; volatility: number; maxDrawdown: number; beta: number }
  /** Même contenu que SeriesResponse, attribution comprise. */
  series: Pick<SeriesResponse, "months" | "returns" | "stoxx600" | "stoxx600Tr" | "benchmark" | "riskFree"> & { attribution: Attribution }
  /** Un élément par mois de `series.months`, dans le même ordre : contenu de PositionsResponse sans l’enveloppe. */
  positions: Omit<PositionsResponse, keyof ApiEnvelope | "strategy">[]
}

export type CompositionIndexResponse = ApiEnvelope & {
  /** Compositions servies sans le moteur : A et B au réglage par défaut, puis les candidats figés. */
  compositions: {
    strategy: StrategyRef
    key: CandidateKey
    params: CompositionParams
    /** Chemin relatif de la route, à passer tel quel au client de l’API. */
    path: string
    frozen: boolean
    frozenOn: string | null
  }[]
}

/** Corps des réponses en erreur (400 paramètre invalide, 404 route ou ressource inconnue). */
export type ApiError = { error: string }

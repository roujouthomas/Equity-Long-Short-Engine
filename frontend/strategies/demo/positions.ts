// DONNÉES DE DÉMONSTRATION de l’onglet Portefeuille, quand l’API ne répond pas.
// Source : long_short_stoxx600/resultats/positions_v3.json (export_positions_v3.py), chargé à la demande.
import raw from "../../../long_short_stoxx600/resultats/positions_v3.json?raw"
import { expandMonth, type CompactPositions } from "../../portfolio/calc.ts"
import type { Attribution, PositionsResponse, StrategyId } from "../../types.ts"

const data = JSON.parse(raw) as CompactPositions

const envelope = {
  source: { ...data.source, engine: `${data.source.engine} : resultats/positions_v3.json` },
  units: data.units,
  limits: [],
}

export const demoPositions = (id: StrategyId, month: string): PositionsResponse => ({ ...envelope, ...expandMonth(data, id, month) })

export const demoAttribution = (id: StrategyId): Attribution => data.strategies[id].attribution

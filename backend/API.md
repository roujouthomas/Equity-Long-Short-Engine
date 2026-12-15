# API du moteur long/short STOXX 600

Contrat entre le backend (issues #7 et #8) et les vues du front (issues #9, #10 et #11). Les types TypeScript font foi : [`frontend/types.ts`](../frontend/types.ts), section « API du moteur ». Toute modification du contrat passe par une PR qui change les deux fichiers.

## Conventions

- **Format.** JSON, champs en camelCase, `GET` seulement (le front publié sur GitHub Pages ne lit que des fichiers statiques).
- **Unités.** Un nom qui finit par `Pct` est en % (20 = 20 %). Sans suffixe, un rendement, un poids ou une contribution est en décimal (0,01 = 1 %). Les montants sont en EUR, les mois au format `AAAA-MM`. Les rendements des titres sont convertis en euros titre par titre, sans couverture de change.
- **Enveloppe.** Chaque réponse porte `source` (fournisseur, date d'extraction, moteur), `units`, `limits` (textes à afficher) et `prerecorded` (vrai pour les JSON statiques du build).
- **Erreurs.** `400` pour un paramètre invalide, `404` pour une route, une stratégie ou un mois inconnus. Corps : `{ "error": "message en français" }`.
- **Référence de stratégie** (`{ref}`). `A`, `B` ou une clé de candidat de la grille.

## Clé de candidat

Un candidat est une stratégie complète de la grille du notebook v3 (§23). Sa clé assemble six champs séparés par des points :

```
beta1y.mom12_1_rev1m.ivol.h0.w20-35-45.none
│      │             │    │  │         └ règle de risque : none, vt6, vt8, vt10 (vol cible en %), dd (réduction après perte)
│      │             │    │  └ poids faible risque - dividende - momentum, en %
│      │             │    └ détention minimale en mois : h0 ou h3
│      │             └ pondération dans la jambe : eq (égale) ou ivol (inverse de la vol)
│      └ définition du momentum
└ définition du faible risque
```

| Faible risque | Définition (notebook v3, `LOWVOL_VARIANTS`) |
| --- | --- |
| `vol30d_1y` | 50 % vol 30 jours + 50 % vol 1 an (v1) |
| `vol1y` | vol 1 an |
| `vol60d_1y` | 50 % vol 60 jours + 50 % vol 1 an |
| `vol126d` | vol 126 jours |
| `downvol1y` | vol baissière 1 an |
| `beta1y` | bêta 1 an |
| `vol1y_beta1y` | 50 % vol 1 an + 50 % bêta 1 an |

| Momentum | Définition (notebook v3, `MOM_VARIANTS`) |
| --- | --- |
| `mom15d_3m` | 50 % 15 jours + 50 % 3 mois (v1) |
| `mom3m` | 3 mois |
| `mom6m` | 6 mois |
| `mom12_1` | 12 mois hors dernier mois |
| `mom6m_12_1` | 50 % 6 mois + 50 % 12-1 |
| `mom12_1_rev1m` | 12-1, moins 0,5 × rendement du dernier mois |

A = `beta1y.mom12_1_rev1m.ivol.h0.w20-35-45.none` ; B = la même avec `vt6` (fiche, p. 2-4).

Le formulaire du PM ne propose que des valeurs de la grille : poids de 10 % à 50 % par pas de 5 points, somme 100 %. Le plafond de 10 % par titre et les 20 + 20 titres sont fixes. Une clé hors grille renvoie `400`.

## Routes

| Route | Réponse | Pour |
| --- | --- | --- |
| `/api/strategies` | `StrategiesResponse` : A et B, paramètres, statistiques, clé | onglet Stratégies |
| `/api/strategies/{ref}/series` | `SeriesResponse` : rendements, STOXX 600 prix et dividendes réinvestis, taux sans risque, attribution | perf, portefeuille, rapport |
| `/api/strategies/{ref}/costs?spread_bps=&repo_bps=&index_div_pct=&capital_eur=` | `CostsResponse` : frais par poste et série nette recalculée | scénario de frais |
| `/api/strategies/{ref}/positions` | `PositionsIndexResponse` : mois disponibles | portefeuille |
| `/api/strategies/{ref}/positions?month=AAAA-MM` | `PositionsResponse` : lignes, entrées et sorties, couverture | portefeuille |
| `/api/grid` | `GridResponse` : tous les candidats en colonnes, frontière, A et B, Sharpe en validation glissante | grille |
| `/api/universe` | `UniverseResponse` : univers actuel équipondéré | comparaison |

Bornes des frais : `spread_bps` de 0 à 10, `repo_bps` de 30 à 100, `index_div_pct` de 0 à 6, `capital_eur` > 0. Hors bornes : `400`.

## État actuel

En attendant le module moteur (#7), [`strategies.py`](strategies.py) sert A et B à partir de `long_short_stoxx600/resultats/rets_v3.csv` (moteur quotidien exact) et de la fiche (turnover, spread du future, Sharpe en validation glissante). Tests : `test/test_strategies_api.py`.

| Route | État |
| --- | --- |
| `/api/strategies`, `/api/strategies/{A,B}/series`, `/api/universe` (`available: false`) | servies |
| `/api/strategies/{A,B}/costs` | servie. Spread = turnover × spread, réparti au prorata de l'exposition mensuelle (`B_f`) ; repo × exposition du mois. Retrouve les sensibilités de la fiche (p. 6). `index_div_pct` ≠ 0 renvoie `400` : il faut le notionnel de couverture du moteur. |
| `/api/strategies/{A,B}/positions`, `/api/grid`, clé de candidat | `404` jusqu'au module moteur |
| `attribution` dans `series` | absente jusqu'au module moteur |

## Points à respecter

- **Moteur.** A et B sont calculés avec le moteur quotidien exact (`engine: "daily-exact"`). Les autres candidats le sont en approximation mensuelle (`"monthly-approx"`), comme dans le notebook (§23). Le front affiche le moteur utilisé.
- **Validation glissante.** `walkForwardSharpe` mesure la procédure de choix, pas un candidat isolé. Le front l'affiche à côté du Sharpe en échantillon de tout candidat choisi dans la grille : choisir dans 9 576 candidats sur le même historique surestime le Sharpe.
- **Attribution.** Pour chaque mois, `long + short + hedge + riskFree − repo − costs = returns` à 1e-9 près (colonnes `long_pnl`, `short_pnl`, `hedge`, `rf`, `repo`, `tc + hedge_tc` de `fin_engine`, notebook v3 §22). Un test du backend le vérifie.
- **Benchmark.** `stoxx600` est l'indice de prix. `stoxx600Tr` approche l'indice dividendes réinvestis par un ETF (`stoxx600_tr_etf` de `benchmark_monthly.csv.gz`). La couverture et le bêta de A et B utilisent la version dividendes réinvestis : `index_div_pct`, dividende ajouté à l'indice, vaut donc 0. Le front dit lequel il utilise.
- **Positions.** Le mois `AAAA-MM` est le mois de détention : les lignes sont fixées au rebalancement de la fin du mois précédent (`rebalanceDate`).
- **Démo publiée.** Le build écrit en JSON statique `/api/strategies`, `/api/grid` et, pour A et B seulement, `series`, `costs` (scénario par défaut) et toutes les `positions`. Un autre candidat demande le backend local. Le front l'indique (`prerecorded`).
- **Profil client et rapport** (issue #11). Pas de route dédiée : le front assemble le rapport à partir des routes ci-dessus.

## Exemple

`GET /api/strategies/A/positions?month=2025-07` (extrait, valeurs illustratives) :

```json
{
  "source": { "provider": "Yahoo Finance", "extractedOn": "2026-12-09", "engine": "long_short_engine_v3.ipynb, §22" },
  "units": { "weightPct": "% du capital", "returnEur": "rendement mensuel en EUR, décimal", "contribution": "décimal du capital" },
  "limits": ["Univers actuel du STOXX 600 (biais du survivant)"],
  "strategy": "A",
  "month": "2025-07",
  "rebalanceDate": "2025-06-30",
  "holdings": [
    {
      "ticker": "ABVX.PA", "name": "Abivax", "sector": "Healthcare", "country": "France", "currency": "EUR",
      "side": "short", "weightPct": 3.5, "score": -1.8,
      "pillarScores": { "lowRisk": -2.1, "dividendYield": -1.2, "momentum": -0.9 },
      "returnEur": 8.64, "contribution": -0.306, "monthsHeld": 2
    }
  ],
  "entered": [{ "ticker": "SAP.DE", "side": "long" }],
  "exited": [{ "ticker": "NOVO-B.CO", "side": "short" }],
  "hedge": { "beta": 0.12, "kappa": 1.1, "notionalPct": 13.2 },
  "summary": { "longPct": 100, "shortPct": 100, "grossPct": 200, "netPct": 0, "count": 40 }
}
```

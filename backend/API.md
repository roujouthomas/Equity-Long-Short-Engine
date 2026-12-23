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
│      │             │    │  │         └ règle de risque : none, vt6, vt8, vt10 (vol cible en %), dd3-10, dd5-15, cb4, cb6, cb8 (coupe-circuit) ou une règle avec coupe-circuit (vt10_cb4…)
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

Septième champ facultatif : plafond de la jambe short en %, `.s6` ou `.s7` (absent = 10 %, comme la jambe longue).

Champs facultatifs de la matrice élargie (22 décembre 2026), dans cet ordre après les précédents :

| Champ | Sens | Absent |
| --- | --- | --- |
| `.n40`, `.n60` | titres par jambe | 20 |
| `.sec` | scores centrés par secteur | non centrés |
| `.cap1` | titres d'au moins 1 Md EUR de capitalisation reconstituée à la date du signal | pas de filtre |
| `.xb` | jambe short réduite pour égaler le bêta de la jambe longue | 100 % du capital |

Exemple : `beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.vt6.n60.sec.cap1.xb`.

A = `beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.none.n60.sec.cap1.xb` ; B = la même avec `vt6` (depuis le 23 décembre 2026). Avant, de la plus récente à la plus ancienne : `beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.cb4` et `…vt10_cb4` (grille du 21 décembre, notebook §24), puis `…w20-35-45.none` et `…vt6` (fiche du 13 décembre). Les compositions des deux premières restent servies sans numpy (`resultats/compositions/`).

Les deux règles « réduction après perte » du notebook (§24, drawdown entre 3 et 10 % et entre 5 et 15 %) ne sont pas dans la grille (issue #16) : B ne les retient pas, et elles grossiraient l'export de moitié.

Le formulaire du PM ne propose que des valeurs de la grille : poids de 10 % à 50 % par pas de 5 points, somme 100 %. Le plafond de 10 % par titre est fixe, comme les 20 + 20 titres de la grille du notebook. Une clé hors grille renvoie `400`.

## Routes

| Route | Réponse | Pour |
| --- | --- | --- |
| `/api/strategies` | `StrategiesResponse` : A et B, paramètres, statistiques, clé | onglet Stratégies |
| `/api/strategies/{ref}/series` | `SeriesResponse` : rendements, STOXX 600 prix et dividendes réinvestis, taux sans risque, attribution | perf, portefeuille, rapport |
| `/api/strategies/{ref}/costs?spread_bps=&repo_bps=&index_div_pct=&capital_eur=` | `CostsResponse` : frais par poste et série nette recalculée | scénario de frais |
| `/api/strategies/{ref}/positions` | `PositionsIndexResponse` : mois disponibles | portefeuille |
| `/api/strategies/{ref}/positions?month=AAAA-MM` | `PositionsResponse` : lignes, entrées et sorties, couverture | portefeuille |
| `/api/grid` | `GridResponse` : tous les candidats en colonnes, A et B, Sharpe en validation glissante (voir ci-dessous) | grille |
| `/api/grid/extended` | matrice élargie, même format que `/api/grid` (voir ci-dessous) | grille |
| `/api/universe` | `UniverseResponse` : univers actuel équipondéré | comparaison |
| `/api/strategies/{ref}/composition/s{spread}-c{plafond}` | `CompositionResponse` : série, attribution et positions de **tous** les mois, statistiques | portefeuille, rapport (candidat figé) |
| `/api/compositions` | `CompositionIndexResponse` : compositions servies sans le moteur (A, B, candidats figés) | savoir si un candidat est disponible sur la démo publiée |

Bornes des frais : `spread_bps` de 0 à 10, `repo_bps` de 30 à 100, `index_div_pct` de 0 à 6, `capital_eur` > 0. Hors bornes : `400`.

## Grille : `GET /api/grid`

Format décidé dans l'issue #16. Le type `GridResponse` de `frontend/types.ts` fait foi.

- **Nombre de candidats.** 28 728 combinaisons (7 mesures du faible risque × 6 du momentum × 2 pondérations × 2 détentions × 3 plafonds short × 57 jeux de poids). Le notebook les croise avec 24 règles de risque ; l'export en garde 6 (`none`, `vt6`, `vt8`, `vt10`, `cb4`, `vt10_cb4`) = **172 368 candidats** (`count`), dont A et B.
- **En colonnes.** `candidates` contient un tableau par champ, la ligne *i* de chaque tableau décrit le même candidat : `key`, indices `structure`, `weights` et `riskReduction` vers `dimensions`, puis `sharpe`, `annualReturn`, `volatility`, `maxDrawdown`, `beta`, `turnover`, `sharpeFirstHalf` et `sharpeSecondHalf` (avant et après `period.halfSplit`).
- **Clés et libellés.** `key` suit le format ci-dessus. `dimensions` garde les libellés du notebook (`bêta`, `12-1 & retour 1m`, `vol cible 6%`) pour l'affichage ; `dimensions.riskRules[i]` est l'identifiant de `dimensions.riskReductions[i]`.
- **A et B du notebook.** Dans cette grille, A et B sont celles que le notebook v3 choisit, en service jusqu'au 23 décembre 2026 ; les nouvelles n'y figurent pas (voir la matrice élargie). `selected` donne leur ligne ; `walkForward` le Sharpe en validation glissante de la procédure de choix, avec le Sharpe en échantillon sur les mêmes mois (0,38 pour A, 0,42 pour B).
- **Moteur et règles.** `engine` vaut `monthly-approx` ; `rules` reprend les hypothèses de frais, de bêta et de devise de l'export (`convertToEur`).
- **A et B au moteur exact.** Le bloc facultatif `dailyExact` donne les statistiques de A et B simulées par le module moteur (quotidien exact) pour plusieurs plafonds par titre (`capsPct` : 5, 7,5, 10, 15 et 20 %). À 10 %, il retrouve les chiffres du notebook (Sharpe 1,11 et 1,15). Le formulaire propose ces plafonds pour A et B ; les autres candidats n'existent qu'au plafond de la grille (10 %). Produit par [`export_plafonds_v3.py`](../long_short_stoxx600/resultats/export_plafonds_v3.py).
- **Production.** [`long_short_stoxx600/resultats/export_grille_v3.py`](../long_short_stoxx600/resultats/export_grille_v3.py) exécute le notebook v3 (§21 à 24) et écrit `grille_v3.json` (2,3 Mo, 0,5 Mo compressé), en devise locale comme la fiche (issue #17). Le front le charge tant que la route répond `404`. Le backend peut servir ce fichier tel quel, ou le recalculer avec le module moteur dans le même format.

## Matrice élargie : `GET /api/grid/extended`

98 496 candidats (`grille_v4.json`, 12 Mo), au format de `/api/grid`, avec en plus :

- `dimensions.structures[]` : `legSize` (20, 40, 60), `sectorNeutral` (booléen), `minCapBn` (0 ou 1, Md EUR), `shortExposure` (`full` ou `beta`) ;
- `candidates.sortino` et `candidates.sharpeCorrected`. Ce dernier retire le biais du survivant. Quand `shortExposure` vaut `beta`, le Sharpe brut en profite : classer et comparer avec `sharpeCorrected` ;
- `selected` : lignes de A et B en service ; `previous` : lignes des anciennes A et B, celles du notebook ;
- `walkForward.{A,B}` : `sharpeCorrected` et `sortino` en plus.

Seuls les faibles risques `beta1y` et `vol1y_beta1y` sont exportés, en pondération `ivol` et détention `h0`. Produit par [`export_grille_v4.py`](../long_short_stoxx600/resultats/export_grille_v4.py). Analyse : [`analyse_criteres_2026-12-22.md`](../long_short_stoxx600/docs/analyse_criteres_2026-12-22.md).

## État actuel

Le module moteur existe : [`long_short_stoxx600/engine/`](../long_short_stoxx600/engine/) (issue #7). Il donne les mêmes colonnes mensuelles que le notebook, au bit près, et retrouve la fiche (tests : `test/test_long_short_engine.py`). Il n'est pas encore branché sur l'API : il exige numpy et pandas, et la décision sur ces dépendances et sur les JSON pré-calculés est en cours (issue #15).

En attendant, [`strategies.py`](strategies.py) sert A et B à partir de `long_short_stoxx600/resultats/rets_v3.csv` (module moteur quotidien exact) ; turnover et spread du future viennent du même module, le Sharpe en validation glissante de la matrice élargie (net du biais du survivant). `stats.sharpeCorrected` est le Sharpe net de ce biais, `stats.sortino` le Sortino brut. Positions et attribution viennent de `long_short_stoxx600/resultats/positions_v3.json`, pré-calculé avec le module par `export_positions_v3.py` : le backend reste en Python standard. Relancer ce script après toute modification du moteur ou des données ; le backend refuse un fichier dont les mois diffèrent de `rets_v3.csv`. Tests : `test/test_strategies_api.py`.

| Route | État |
| --- | --- |
| `/api/strategies`, `/api/strategies/{A,B}/series`, `/api/universe` (`available: false`) | servies |
| `/api/strategies/{A,B}/costs` | servie. Spread = turnover × spread, réparti au prorata de l'exposition mensuelle (`B_f`) ; repo × notionnel short du mois (`A_short`, `B_short`). Retrouve les sensibilités du moteur exact. `index_div_pct` ≠ 0 renvoie `400` : il faut le notionnel de couverture du moteur. |
| `/api/strategies/{A,B}/positions[?month=]` | servies (`positions_v3.json`). Mois inconnu : `404` ; mois mal formé : `400`. `returnEur` est en devise locale tant que le moteur l'est (issue #17). `hedge.beta` est le bêta ex ante avant κ ; `hedge.notionalPct` est signé (positif = indice acheté) ; `exposure` = facteur de B. |
| `attribution` dans `series` de A et B | servie (`positions_v3.json`), à 1e-5 près de `returns` (arrondi à 6 décimales) |
| `/api/grid` | servie : `long_short_stoxx600/resultats/grille_v3.json` (format de l'issue #16). |
| `/api/strategies/{clé}/series`, `/api/strategies/{clé}/positions[?month=]` | calculées à la demande par le module moteur pour toute clé de la grille (`backend/live_engine.py`, numpy et pandas requis, sinon `503`). Paramètres `spread_bps` (0 à 10, défaut 4) et `cap_pct` (plafond par titre en %, 1 à 100, défaut 10), ceux choisis dans l'onglet Paramètres. Premier appel ≈ 3 s (chargement du moteur), puis ≈ 0,1 s par candidat. Clé invalide : `400`. `costs` n'existe que pour A et B. Moteur quotidien exact : les chiffres diffèrent un peu de la grille (approximation mensuelle). |
| `/api/strategies/{ref}/composition[/s{spread}-c{plafond}]`, `/api/compositions` | servies (`backend/compositions.py`). Voir « Composition figée » ci-dessous. |

## Composition figée : `GET /api/strategies/{ref}/composition/s{spread}-c{plafond}`

Une fois les paramètres figés dans l'onglet Paramètres (clé du candidat, spread, plafond par titre), le front charge **une seule fois** la composition complète, puis change de mois sans autre appel. Exemple : `api/strategies/vol1y.mom6m.eq.h3.w30-30-40.vt8/composition/s2.5-c10`. Sans le dernier segment : `s4-c10`. Le dernier segment s'écrit comme `{x:g}` en Python : `s4-c10`, `s4.5-c7.5`, et non `s4.0-c10.0` (c'est le nom du fichier statique sur la démo publiée).

- **Contenu** (`CompositionResponse`, `frontend/types.ts`) : `series` (comme `SeriesResponse`, attribution comprise), `positions` (un élément par mois de `series.months`, comme `PositionsResponse` sans l'enveloppe), `stats`, `params`, `key`, `frozen`, `frozenOn`. Environ 2,8 Mo de JSON (≈ 400 Ko compressé) pour 191 mois.
- **Sources, dans l'ordre** :
  1. A et B à `s4-c10` : `positions_v3.json` et `rets_v3.csv`. Les rendements sont exactement ceux de `/series`.
  2. Un fichier figé de `long_short_stoxx600/resultats/compositions/` : servi **sans numpy** et publié avec la démo GitHub Pages.
  3. Sinon, le module moteur à la demande (backend local, numpy et pandas, sinon `503`) : environ 1 s au premier appel.
- **Figer un candidat** (numpy et pandas requis), puis versionner le fichier écrit pour qu'il soit publié :
  ```sh
  python3 -m backend --freeze vol1y.mom6m.eq.h3.w30-30-40.vt8 --spread-bps 2.5 --cap-pct 10
  ```
  Environ 180 Ko par candidat (gzip). On ne fige que les candidats retenus : figer toute la grille (38 304 candidats) ferait environ 7 Go.
- **Démo publiée** : le build écrit `compositions.json` et, pour chaque entrée de l'index, `strategies/{ref}/composition/s{spread}-c{plafond}.json`. Un candidat absent de l'index n'est pas disponible sur la démo : le front le dit et renvoie vers le backend local.
- **Erreurs** : segment mal formé ou hors bornes (spread de 0 à 10 bps, plafond de 1 à 100 %) : `400`. Clé hors grille : `400`. Moteur indisponible : `503`.

## Hypothèses du moteur

Notebook v3, §1 et §21 ; module `long_short_stoxx600/engine/config.py`.

- **Short** : ESTER + 40 bps par an sur le notionnel short. Le produit de la vente n'est pas rémunéré.
- **Spread** : 4 bps par unité de notionnel échangé (achat ou vente, long ou short, rognages au plafond compris).
- **Couverture** : future sur le STOXX 600, 1 bp par unité de notionnel de couverture échangé. P&L = −bêta × (rendement de l'indice de référence + dividende de l'indice − ESTER). Le dividende (hypothèse de 3,5 %/an) ne s'ajoute que si la référence est un indice de prix ; avec l'ETF dividendes réinvestis, il vaut 0 (issue #18, corrigée). Le bêta est mesuré sur 252 jours. Sur ces données, le notebook retient des rendements à 5 jours, sans ramenage vers 1. Il est ensuite multiplié chaque mois par κ, estimé avec le seul passé.
- **Devise** : par défaut, en devise locale. C'est ce qui reproduit la fiche et `rets_v3.csv`. Option : conversion de chaque titre en euros, sans couverture de change. Décision en cours (issue #17).
- **Indice de référence** : pour le bêta et la couverture, le notebook utilise `ret_stoxx600`, c'est-à-dire l'ETF dividendes réinvestis, et non l'indice de prix. Le dividende de 3,5 % n'est donc plus ajouté (issue #18, corrigée : il était compté deux fois).
- **Dividendes des titres** : carry de `div_yield / 12` par mois, car le cours de clôture de Yahoo n'est pas ajusté des dividendes.

## Points à respecter

- **Moteur.** A et B sont calculés avec le moteur quotidien exact (`engine: "daily-exact"`). Les autres candidats le sont en approximation mensuelle (`"monthly-approx"`), comme dans le notebook (§23). Le front affiche le moteur utilisé.
- **Validation glissante.** `walkForwardSharpe` mesure la procédure de choix, pas un candidat isolé. Le front l'affiche à côté du Sharpe en échantillon de tout candidat choisi dans la grille : choisir parmi 38 304 candidats sur le même historique surestime le Sharpe.
- **Attribution.** Pour chaque mois, `long + short + hedge + riskFree − repo − costs = returns` à 1e-9 près. Colonnes du module moteur : `long_pnl`, `short_pnl`, `hedge`, `rf_pnl`, `repo`, et `tc_rebal + trim_cost + hedge_tc`. `riskFree` est le taux sans risque crédité jour par jour sur la valeur du portefeuille (`rf_pnl`), et non le taux du mois (`rf`). Le spread des rognages au plafond est rapporté au capital de début de mois (`trim_cost`). Avec les colonnes `rf` et `tc` du notebook (§22), l'écart atteint 2,7e-4 par mois. Le test `test/test_long_short_engine.py` vérifie l'identité.
- **Benchmark.** `stoxx600` est l'indice de prix. `stoxx600Tr` approche l'indice dividendes réinvestis par un ETF (`stoxx600_tr_etf` de `benchmark_monthly.csv.gz`). La couverture et le bêta de A et B utilisent la version dividendes réinvestis : `index_div_pct`, dividende ajouté à l'indice, vaut donc 0. Le front dit lequel il utilise.
- **Positions.** Le mois `AAAA-MM` est le mois de détention : les lignes sont fixées au rebalancement de la fin du mois précédent (`rebalanceDate`).
- **Démo publiée.** Le build écrit en JSON statique `/api/strategies`, `/api/grid` et, pour A et B seulement, `series`, `costs` (scénario par défaut) et toutes les `positions` : `strategies/{A,B}/positions.json` (index) et `strategies/{A,B}/positions/AAAA-MM.json` (un fichier par mois, à la place de `?month=`). Un autre candidat demande le backend local. Le front l'indique (`prerecorded`).
- **Profil client et rapport** (issue #11). Pas de route dédiée : le front assemble le rapport à partir des routes ci-dessus.

## Exemple

`GET /api/strategies/A/positions?month=2025-07` (extrait, valeurs illustratives) :

```json
{
  "source": { "provider": "Yahoo Finance", "extractedOn": "2026-12-09", "engine": "long_short_engine_v3.ipynb, §22" },
  "units": { "weightPct": "% du capital", "returnEur": "rendement du mois, décimal, en devise locale (issue #17)", "contribution": "décimal du capital" },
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
  "entered": [{ "ticker": "SAP.DE", "name": "SAP SE", "side": "long" }],
  "exited": [{ "ticker": "NOVO-B.CO", "name": "Novo Nordisk A/S", "side": "short" }],
  "hedge": { "beta": 0.12, "kappa": 1.1, "notionalPct": 13.2 },
  "summary": { "longPct": 100, "shortPct": 100, "grossPct": 200, "netPct": 0, "count": 40 }
}
```

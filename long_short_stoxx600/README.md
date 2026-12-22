# Long/short equity bêta-neutre sur le STOXX 600

Deux stratégies (A : Sharpe ; B : Sharpe avec drawdown limité), paramètres figés sur 2011-2026, couverture du bêta par future sur l'indice, short à ESTER + 40 bps, spread de 4 bps.

| Dossier | Contenu |
| --- | --- |
| `notebooks/` | `stoxx600_extraction_v4.ipynb` (extraction des données) et `long_short_engine_v3.ipynb` (moteur, sections 21 à 29) |
| `engine/` | Module Python du moteur (sections 21 à 26 du notebook), sans état global, testé contre la fiche et le notebook (`test/test_long_short_engine.py`) ; exige numpy et pandas (issue #15) |
| `fiche/` | PDF des fiches descriptives de A et B (frais, robustesse, hypothèses). **Performances périmées** : la fiche du 13 décembre 2026 compte deux fois le dividende de l'indice, voir [`docs/historique.md`](docs/historique.md#correction-du-14-décembre-2026--dividende-de-lindice) |
| `resultats/` | `rets_v3.csv` (rendements mensuels en décimal de A, de B, du STOXX 600 dividendes réinvestis, colonne `STOXX600`, et de l'indice de prix, colonne `STOXX600_PRIX`), graphiques et leur script |
| `docs/` | [`historique.md`](docs/historique.md) : parcours du projet, de la v1 aux stratégies finales, avec sources et questions ouvertes |
| `tests/` | Tests du moteur et données synthétiques |
| `data/` | CSV réels d'entrée du moteur (extraction Yahoo Finance du 9 décembre 2026 : `prices_close`, `metrics_quarterly`, `risk_free`, `universe`, `benchmark_monthly`), compressés en gzip, versionnés à la demande du propriétaire ; mode d'emploi dans `data/README.md` |

Résultats en échantillon, après frais : A Sharpe 1,03 ; B Sharpe 1,07 (corrigés du double comptage du dividende de la couverture, issue #18 ; la fiche PDF porte encore 1,20 et 1,23). Validation glissante sans regard vers le futur : 0,40 et 0,44. Univers = titres actuels du STOXX 600 (biais du survivant). Détails dans la fiche.

**Remplaçantes proposées (22 décembre 2026).** Quatre critères de plus (neutralité sectorielle, 60 titres par jambe, taille minimale, short au bêta de la jambe longue) divisent la perte maximale par deux environ : voir [`docs/analyse_criteres_2026-12-22.md`](docs/analyse_criteres_2026-12-22.md). A et B officielles sont inchangées.

## Module moteur

```python
from long_short_stoxx600.engine import load_engine, run, summary, A, B
eng = load_engine()           # lit data/stoxx600_extraction/*.csv.gz, environ 1 s
res = run(eng, A)             # moteur quotidien exact, frais par défaut (spread 4 bps, repo ESTER + 40 bps)
res.monthly["ret_total"]      # rendements mensuels nets, en décimal
summary(eng, B)["costsPct"]   # frais par poste, en % du capital par an
```

Sur les données versionnées, le module donne les mêmes colonnes mensuelles que le notebook, au bit près. Après correction de l'issue #18, il donne : Sharpe 1,032 (A) et 1,069 (B), frais 2,23 % et 0,97 %/an, turnover 29,4 et 13,1 × le capital (la fiche PDF, antérieure à la correction, indique 1,201 et 1,231). Par défaut, il calcule en devise locale, comme le notebook versionné. `EngineConfig(convert_to_eur=True)` convertit chaque titre en euros sans couverture : le Sharpe passe alors à 0,95 (A) et 0,97 (B) (issue #17). Hypothèses : `engine/config.py` et `backend/API.md`.

## Parcours

Détail, sources et questions ouvertes dans [`docs/historique.md`](docs/historique.md).

1. **Moteur v1** (notebook, sections 1 à 7). Rebalancement mensuel, trois piliers (faible volatilité, rendement du dividende, momentum), 20 longs / 20 shorts, repo et taux sans risque.
2. **Optimisation des poids** (sections 8 à 10). Grille de 10 % à 50 % par pilier et analyse du turnover.
3. **Moteur v2** (sections 11 à 20). Moteur quotidien, plafond de position, détention minimale, poids par jambe, nouveaux critères, règle post-2023, bêta neutre (par les jambes puis par l'indice), ablation et recherche gloutonne.
4. **Moteur v3** (sections 21 à 23). Retour à l'idée de base avec des paramètres figés sur toute la période, sans règle qui change en cours d'historique. Bêta neutre par future sans réduire le short, repo ESTER + 40 bps, spread 4 bps.
5. **Stratégies A et B** (sections 24 à 29). Variantes à détention de 3 mois (moitié moins de rotation pour un Sharpe égal), couverture calibrée avec le seul passé, validation glissante.

Le notebook versionné n'a pas de sorties enregistrées. Les résultats chiffrés des étapes 1 à 3 ne sont donc pas disponibles dans le dépôt.

## Limites

- **Chiffres en échantillon optimistes.** Les paramètres ont été choisis parmi 9 576 candidats sur l'historique qui les évalue. En validation glissante, le Sharpe tombe à 0,40 (A) et 0,44 (B), d'après le notebook v3 (§24) relancé le 14 décembre 2026.
- **Biais du survivant.** L'univers est la composition actuelle du STOXX 600. Un portefeuille équipondéré de cet univers rend 14,5 %/an, contre 8,1 %/an pour le STOXX 600 dividendes réinvestis (fiche, p. 7, qui l'appelle à tort indice de prix).
- **Un seul titre shorté.** Le pire mois de A, −24,5 % en juillet 2025 (`resultats/rets_v3.csv`), vient d'un seul titre shorté selon la fiche (p. 3). Il n'y a ni stop-loss sur les shorts ni coût d'emprunt par titre.
- **Devise.** Le propriétaire a décidé le 14 décembre 2026 que tous les rendements sont en euros, titre par titre (convertis en EUR, sans couverture).
  - Le notebook versionné est pourtant réglé sur `CONVERT_TO_EUR = False`.
  - Le fichier de change qu'il lit, `benchmark_monthly.csv`, est désormais dans le dépôt (`data/stoxx600_extraction/benchmark_monthly.csv.gz`).
  - Les chiffres actuels (`rets_v3.csv`, Sharpe 1,03 / 1,07) sont en **devise locale**, comme les anciens (1,20 / 1,23) : vérifié avec le module moteur et en relançant le notebook. Décision à prendre : issue #17.
- **Indice de référence.** La colonne `STOXX600` de `rets_v3.csv` (8,1 %/an) est l'ETF dividendes réinvestis (`ret_stoxx600`) ; l'indice de prix, colonne `STOXX600_PRIX`, rend 5,4 %/an. La couverture n'ajoute plus de dividende à l'ETF (issue #18, corrigé le 14 décembre 2026).

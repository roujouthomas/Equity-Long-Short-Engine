# Long/short equity bêta-neutre sur le STOXX 600

Deux stratégies (A : Sharpe ; B : Sharpe avec drawdown limité), paramètres figés sur 2011-2026, couverture du bêta par future sur l'indice, short à ESTER + 40 bps, spread de 4 bps.

| Dossier | Contenu |
| --- | --- |
| `notebooks/` | `stoxx600_extraction_v4.ipynb` (extraction des données) et `long_short_engine_v3.ipynb` (moteur, sections 21 à 29) |
| `fiche/` | PDF des fiches descriptives de A et B (frais, robustesse, hypothèses) |
| `resultats/` | `rets_v3.csv` (rendements mensuels de A et B, unités : rendement mensuel en décimal), graphiques et leur script |
| `docs/` | [`historique.md`](docs/historique.md) : parcours du projet, de la v1 aux stratégies finales, avec sources et questions ouvertes |
| `tests/` | Tests du moteur et données synthétiques |
| `data/` | CSV de l'extraction (Yahoo Finance, 9 décembre 2026), compressés en gzip, et leur explication dans `data/README.md` |

Résultats en échantillon, après frais : A Sharpe 1,20 ; B Sharpe 1,23. Validation glissante sans regard vers le futur : 0,42 et 0,50. Univers = titres actuels du STOXX 600 (biais du survivant). Détails dans la fiche.

## Parcours

Détail, sources et questions ouvertes dans [`docs/historique.md`](docs/historique.md).

1. **Moteur v1** (notebook, sections 1 à 7). Rebalancement mensuel, trois piliers (faible volatilité, rendement du dividende, momentum), 20 longs / 20 shorts, repo et taux sans risque.
2. **Optimisation des poids** (sections 8 à 10). Grille de 10 % à 50 % par pilier et analyse du turnover.
3. **Moteur v2** (sections 11 à 20). Moteur quotidien, plafond de position, détention minimale, poids par jambe, nouveaux critères, règle post-2023, bêta neutre (par les jambes puis par l'indice), ablation et recherche gloutonne.
4. **Moteur v3** (sections 21 à 23). Retour à l'idée de base avec des paramètres figés sur toute la période, sans règle qui change en cours d'historique. Bêta neutre par future sans réduire le short, repo ESTER + 40 bps, spread 4 bps.
5. **Stratégies A et B** (sections 24 à 29). Variantes à détention de 3 mois (moitié moins de rotation pour un Sharpe égal), couverture calibrée avec le seul passé, validation glissante.

Le notebook versionné n'a pas de sorties enregistrées. Les résultats chiffrés des étapes 1 à 3 ne sont donc pas disponibles dans le dépôt.

## Limites

- **Chiffres en échantillon optimistes.** Les paramètres ont été choisis parmi 9 576 candidats sur l'historique qui les évalue. En validation glissante, le Sharpe tombe à 0,42 (A) et 0,50 (B), d'après la fiche, p. 7. Ces valeurs sont à reconfirmer en relançant le notebook.
- **Biais du survivant.** L'univers est la composition actuelle du STOXX 600. Un portefeuille équipondéré de cet univers rend 14,5 %/an, contre 8,1 %/an pour l'indice de prix (fiche, p. 7).
- **Un seul titre shorté.** Le pire mois de A, −24,2 % en juillet 2025 (`resultats/rets_v3.csv`), vient d'un seul titre shorté selon la fiche (p. 3). Il n'y a ni stop-loss sur les shorts ni coût d'emprunt par titre.
- **Devise.** Le propriétaire a décidé le 14 décembre 2026 que tous les rendements sont en euros, titre par titre (convertis en EUR, sans couverture).
  - Le notebook versionné est pourtant réglé sur `CONVERT_TO_EUR = False`.
  - Le fichier de change qu'il lit, `benchmark_monthly.csv`, n'est pas dans le dépôt.
  - Les taux existent pourtant : `data/stoxx600_extraction/factors_monthly.csv.gz`, colonne `fx_trd_per_eur`, donne la devise de cotation pour 1 EUR, par titre et par mois. Pour les titres de Londres cotés en pence (GBp), la valeur est en GBP pour 1 EUR, pas en pence.
  - Le backend convertira avec cette colonne et la formule du notebook : rendement en EUR = (1 + r local) × FX(t−1) / FX(t) − 1.
  - Il faut quand même vérifier que `rets_v3.csv` et les Sharpe 1,20 / 1,23 ont bien été produits avec la conversion. Voir [`docs/historique.md`](docs/historique.md), étape 6.

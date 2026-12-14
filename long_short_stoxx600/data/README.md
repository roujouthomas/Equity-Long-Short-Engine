# Données

`stoxx600_extraction/` : fichiers d'entrée réels du moteur `notebooks/long_short_engine_v3.ipynb` (section 2, « Import des CSV »), compressés en gzip.

Provenance : extraction Yahoo Finance (API) du 9 décembre 2026 par `notebooks/stoxx600_extraction_v4.ipynb`, copiée telle quelle (octet pour octet) depuis le dossier de travail du propriétaire du projet. Ce sont des données de fournisseur : elles sont versionnées à la demande explicite du propriétaire, malgré la consigne du dépôt (AGENTS.md) de garder les données du fournisseur hors du dossier public.

| Fichier | Contenu | Unités |
| --- | --- | --- |
| `prices_close.csv.gz` | Cours de clôture quotidiens, 2010-01-01 → 2026-12-09 (6 187 lignes) : une colonne par titre (600), plus `STOXX600` (indice de prix) et `RF_INDEX` (indice cumulé du taux sans risque, base 100, 110,75 au 2026-12-09) | Devise locale de cotation |
| `metrics_quarterly.csv.gz` | Fondamentaux trimestriels, une ligne par (date, métrique), une colonne par titre | Selon la métrique |
| `risk_free.csv.gz` | Taux sans risque quotidien : `rf_rate_pct`, `rf_source`, `rf_daily_return`, `rf_index` | % annuel, rendement quotidien en décimal, indice base 100 |
| `universe.csv.gz` | Les 600 titres : nom, pays, secteur, place, devise de cotation et des comptes | — |
| `benchmark_monthly.csv.gz` | Niveau mensuel du STOXX 600, ETF dividendes réinvestis, rendement, taux de change EUR/devise (`EURGBP`, `EURCHF`, …) | Points d'indice, décimal, devise pour 1 EUR |

Univers = composition actuelle du STOXX 600 (biais du survivant).

Utilisation :

```sh
cd long_short_stoxx600/data/stoxx600_extraction
gunzip -k *.csv.gz
```

Puis, dans le notebook (section 1), régler `DATA_DIR` sur ce dossier, par exemple `DATA_DIR = "../data/stoxx600_extraction"` depuis `notebooks/`. Le notebook cherche `*prices_close*.csv`, `*metrics_quarterly*.csv` et `*risk_free*.csv` (obligatoires), `*universe*.csv` et `*benchmark_monthly*.csv` (optionnels) : les `.csv.gz` ne sont pas lus tels quels.

Les résultats du moteur (`ls_monthly_returns.csv`, `ls_positions.csv`) ne sont pas versionnés ici.

`tests/testdata_synthetique.tar.gz` : données synthétiques au même format que les CSV du moteur, pour lancer les tests (`tar xzf`, puis `python3 tests/test_v3.py <notebook> testdata`).

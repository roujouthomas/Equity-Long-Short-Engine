# Données de recherche pour l’atelier

| Fichier | Contenu | Date |
| --- | --- | --- |
| [universe.csv](universe.csv) | 612 émetteurs : 209 de Financial Modeling Prep (indicateurs de marché et de bilan, dernière actualité, données jusqu’au 11 décembre 2026) et 403 ajoutés depuis l’extraction STOXX 600 (cours et performances seulement, au 9 décembre 2026) | Voir ci-dessous |
| [positions.csv](positions.csv) | 12 positions fictives et leur poids dans le portefeuille d’exercice | Simulation |
| [benchmark.csv](benchmark.csv) | 211 constituants et leurs poids de référence, dont deux sans correspondance dans l’univers | 10 décembre 2026 |

Les fichiers sont en CSV UTF-8. Joignez-les sur `issuer_id`. Une valeur vide signifie que la donnée est indisponible. `weight_pct` et les colonnes `*Percent` sont exprimées en pourcentage. `vsBenchmarkPoints` est exprimé en points de pourcentage et les ratios `*ToEbitda` en multiples. Le prix de clôture est en devise locale.

Sources : Financial Modeling Prep pour les données émetteur, les chiffres de marché et les actualités. Un ETF indiciel pour la composition de référence. Le portefeuille est entièrement fictif.

## Remplacer le portefeuille

Utilisez les colonnes `issuer_id,weight_pct`. Chaque identifiant doit figurer une seule fois dans le fichier et exister dans `universe.csv`. Le poids est un pourcentage strictement positif avec un point décimal. Le cumul peut être inférieur à 100 % pour un export partiel. Le backend conserve les poids fournis, avec une tolérance d’arrondi de 0,01 point au-dessus de 100 %. Redémarrez l’API après avoir remplacé le fichier. Le statut de simulation est défini dans `backend/workshop.py` et doit être adapté à la provenance du nouvel export.

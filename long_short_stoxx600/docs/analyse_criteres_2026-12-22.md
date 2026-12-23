# Nouveaux critères du 22 décembre 2026 : ce qui améliore la stratégie hors échantillon

Moteur quotidien exact pour les stratégies, approximation mensuelle pour les grilles. Spread 4 bps, repo ESTER + 40 bps, devise locale, données Yahoo Finance du 9 décembre 2026. Sharpe et Sortino en excès d'ESTER, annualisés.

**Décision du propriétaire, 23 décembre 2026 : ces deux stratégies remplacent A et B.** Dans `engine/candidate.py`, `A` et `B` sont les nouvelles, `A_V3` et `B_V3` les anciennes (choix du notebook v3). Ci-dessous, « ancienne » et « nouvelle » suivent cette décision.

## 1. Résultat

| | ancienne A | nouvelle A | ancienne B | nouvelle B |
|---|---|---|---|---|
| Sharpe 2011-2026 | 1,11 | 1,65 | 1,15 | 1,77 |
| Sharpe corrigé du biais du survivant | 1,11 | **1,21** | 1,15 | **1,31** |
| Sortino (corrigé) | 1,99 (1,99) | 3,02 (2,03) | 2,17 (2,17) | 3,55 (2,36) |
| Perte maximale (corrigée) | −21,6 % (−21,6 %) | −10,5 % (**−12,1 %**) | −15,7 % (−15,7 %) | −6,9 % (**−7,8 %**) |
| Rendement / volatilité | 17,6 % / 15,2 % | 12,0 % / 6,7 % | 13,2 % / 10,8 % | 11,0 % / 5,7 % |
| Sharpe 2019-2026 (corrigé) | 0,63 (0,63) | 1,11 (0,79) | 0,65 (0,65) | 1,14 (0,82) |
| Turnover, × capital par an | 28 | 15 | 20 | 14 |

- Nouvelle A : `beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.none.n60.sec.cap1.xb`
- Nouvelle B : la même avec `vt6` (vol cible 6 %).

Le gain sûr est la perte maximale, divisée par deux environ. Le gain de Sharpe corrigé est modeste : par bootstrap (blocs de 6 mois, 5 000 tirages), il est positif dans 73 % (A) et 82 % (B) des tirages, ce qui ne suffit pas pour l'affirmer. Le rendement brut baisse, car le portefeuille prend moins de risque.

## 2. Les quatre critères

| Critère | Clé | Pourquoi |
|---|---|---|
| Short au bêta de la jambe longue | `xb` | Les shorts ont un bêta environ double des longs. À 100 % / 100 %, les jambes sont vendeuses de marché, et le future ne corrige que le bêta moyen. Le short moyen passe à 47 % du capital. Ce critère ne supprime pas le risque de rebond des titres risqués : novembre 2020 reste le pire mois (−7,9 %, contre −7,6 % pour l'ancienne A). |
| Neutralité sectorielle | `sec` | Un titre est comparé à ceux de son secteur. Sans ce critère, les services aux collectivités font 15 % des longs et 1 % des shorts, l'industrie 11 % et 29 %. Avec lui, l'écart par secteur ne dépasse pas 3 points. |
| 60 titres par jambe | `n60` | Un accident sur un titre pèse moins : le plus gros short fait 1,3 % du capital en moyenne, contre 7,3 % pour l'ancienne A (réduction du short comprise). |
| Capitalisation ≥ 1 Md EUR à la date | `cap1` | Zegona (+350 % en un jour, novembre 2023) et Abivax (×6, juillet 2025) étaient minuscules : ils ne sont dans l'univers que parce qu'ils ont monté. Ce filtre n'augmente pas le Sharpe sur 2011-2026 (1,75 sans, 1,65 avec) : il est là pour le réalisme. |

Ce que perd la nouvelle A quand on retire un critère (Sharpe corrigé 2011-2026 ; 1,21 avec tous) : short 100 % 0,97 ; sans secteur 0,92 ; 20 titres 1,06 ; 40 titres 1,27 ; sans filtre de taille 1,25.

## 3. Le biais du survivant, et comment il est retiré

La v3 garde 100 % long et 100 % short parce qu'une stratégie nette longue profite du biais du survivant (`historique.md`, étape v2 → v3). C'est exact : tout l'univers, sans aucun signal, couvert par le future, a un Sharpe de 1,6 à 1,8. Réduire le short rouvre cette porte.

`engine/survivorship.py` mesure ce biais et le retire : rendement corrigé = rendement − exposition nette × surperformance de l'univers. **Toute comparaison avec les anciennes A et B doit utiliser le chiffre corrigé.**

Contrôle : 300 classements tirés au hasard, même construction que la nouvelle A. Leur Sharpe corrigé est de −0,40 en moyenne et de 0,40 au mieux, contre 1,21.

## 4. Validation glissante de la matrice élargie

Choix refait chaque 1er janvier de 2016 à 2026 avec les seuls mois antérieurs. 344 736 candidats (`resultats/analyse_criteres_v4.txt`). Sharpe corrigé, avec la perte maximale corrigée :

| Grille | A, meilleur Sharpe | A, « moitiés » | B, meilleur Sharpe | B, « moitiés » |
|---|---|---|---|---|
| Structure v3 | 0,19 (−43 %) | 0,31 (−24 %) | 0,58 (−14 %) | 0,65 (−15 %) |
| + secteur | 0,50 (−41 %) | 0,36 (−53 %) | 0,76 (−14 %) | 0,37 (−42 %) |
| + titres par jambe | 0,19 (−44 %) | 0,21 (−53 %) | 0,63 (−21 %) | 0,35 (−42 %) |
| + taille minimale | 0,21 (−44 %) | 0,66 (−25 %) | 0,50 (−21 %) | 0,53 (−22 %) |
| + short au bêta (complète) | **0,89 (−16 %)** | **0,96 (−16 %)** | **0,73 (−12 %)** | **0,94 (−16 %)** |

Cette grille se limite à la pondération inverse de la vol, sans détention minimale ni plafond short. Sur la grille v3 complète, les mêmes règles donnaient 0,38 et 0,68 (A), 0,42 et 0,50 (B). Élargir la grille n'aide pas en soi : seul le short au bêta fait la différence.

## 5. Comment les critères ont été choisis

1. Exploration sur 2011-2018 seulement : 82 essais (15 critères seuls, avec et sans neutralité sectorielle, puis 52 combinaisons).
2. Première hypothèse, écrite avant de lire 2019-2026 : neutralité sectorielle et 80 titres, short à 100 %. **Elle a échoué** : Sharpe 0,47 sur 2019-2026, contre 0,63 pour A.
3. L'examen des pires mois de 2019-2026 a fait ajouter la taille et le short au bêta, réglés sur 2011-2018 (40 essais de plus). La période 2019-2026 n'est donc plus un test vierge pour ces deux critères.
4. Poids 35/30/35 : le repère déjà dans le dépôt, non optimisé. Les 24 jeux de poids voisins ont un Sharpe entre 1,41 et 1,70.

Écartés, car moins bons que les critères existants sur 2011-2018 : momentum résiduel, momentum ajusté du risque, plus haut sur 52 semaines, volatilité idiosyncratique, rendements extrêmes (« loterie »), croissance du dividende. Les fondamentaux (PER, EV/EBITDA, FCF) ne commencent qu'en 2023 dans l'extraction : trop court.

## 6. Robustesse de la nouvelle A (Sharpe brut 2011-2026 ; 1,65 au départ)

| Hypothèse | nouvelle A | ancienne A |
|---|---|---|
| Spread 15 bps | 1,40 | 0,93 |
| Repo ESTER + 300 bps | 1,46 | 0,97 |
| Exécution 1 jour plus tard | 1,51 | 1,01 |
| Rendements convertis en euros | 1,52 | 1,04 |

Avec les dividendes des 12 mois suivants au lieu du rendement passé reconduit, le Sharpe passe de 1,65 à 1,55 (approximation mensuelle). Le moteur crédite donc un peu trop de dividendes, pour toutes les stratégies.

## 7. Limites

- Les sociétés sorties de l'indice manquent. La correction retire le biais moyen, pas un biais propre aux titres à faible bêta ou à dividende.
- Capitalisation reconstituée à nombre d'actions constant, secteur actuel appliqué à tout l'historique.
- Sharpe corrigé de la nouvelle A : intervalle à 90 % de 0,83 à 1,66 sur 2011-2026, de 0,33 à 1,35 sur 2019-2026.
- Le Sharpe est bien plus élevé avant 2019 (1,97 corrigé) qu'après (0,79). Le second chiffre est le plus prudent pour l'avenir.

Reproduire : `python3 long_short_stoxx600/resultats/export_grille_v4.py` (environ 3 min).

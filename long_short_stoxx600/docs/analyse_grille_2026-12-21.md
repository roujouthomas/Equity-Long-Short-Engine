# Analyse de la grille du 21 décembre 2026 : ce qui apporte du Sharpe, et ce qui tient hors échantillon

Chiffres reproduits par `resultats/analyse_grille_v3.py` (sortie : `resultats/analyse_grille_v3.txt`). Approximation mensuelle du notebook v3 (§23-24), spread 4 bps, repo ESTER + 40 bps, devise locale, référence = indice maison. Sharpe en excès d'ESTER, annualisé. Les chiffres « moteur exact » viennent du module `engine/`.

## 1. Taille de la grille

28 728 combinaisons :
- 7 mesures du faible risque ;
- 6 mesures du momentum ;
- 2 pondérations ;
- 2 détentions minimales ;
- 3 plafonds short ;
- 57 jeux de poids des piliers.

Elles sont croisées avec 24 règles de réduction du risque : **689 472 candidats**. L'application en affiche 172 368 (6 règles).

## 2. Validation glissante

Chaque 1er janvier, de 2016 à 2026, on refait le choix de A et de B avec les seuls mois antérieurs (au moins 60), puis on garde la stratégie choisie toute l'année. On enchaîne ensuite les 131 mois obtenus. Leur Sharpe mesure la **règle de choix**, pas une stratégie : c'est ce qu'on aurait obtenu sans connaître le futur.

On peut optimiser sur cette mesure, mais seulement entre quelques règles de choix. Sinon le même surapprentissage revient un niveau plus haut.

## 3. Plus de critères : mieux en échantillon, moins bien hors échantillon

| Grille | A en échantillon | A en validation glissante | B en échantillon | B en validation glissante |
|---|---|---|---|---|
| Ancienne (plafond 10 %, sans coupe-circuit) | 1,03 | 0,40 | 1,09 | 0,47 |
| + plafond short | 1,03 | 0,40 | 1,10 | 0,46 |
| + coupe-circuit | 1,11 | 0,38 | 1,15 | 0,42 |

**En échantillon.** Une grille plus grande contient la précédente : son meilleur Sharpe ne peut pas baisser.

**En validation glissante.** Avec 690 000 candidats évalués sur 191 mois, le meilleur Sharpe est en partie de la chance. Plus on teste de candidats, plus le meilleur est chanceux, et cette chance ne se répète pas l'année suivante.

## 4. Apport de chaque critère

Chiffres sans règle de risque, plafond 10 %, bêta dans la tolérance. Pour chaque valeur : meilleur Sharpe en échantillon, et Sharpe en validation glissante en imposant cette valeur.

| Critère | Valeur | Meilleur | Validation glissante |
|---|---|---|---|
| Faible risque | bêta 1 an | **1,03** | **0,40** |
| | vol 1 an + bêta | 0,88 | 0,27 |
| | vol (base, 1 an, 60 j + 1 an, 126 j, baissière) | 0,37 à 0,50 | 0,02 à 0,22 |
| Momentum | 12-1 corrigé du dernier mois | **1,03** | 0,40 |
| | 6 mois ; 6 mois + 12-1 | 0,83 ; 0,85 | **0,55 ; 0,52** |
| | 12-1 | 0,80 | 0,18 |
| | 3 mois ; 15 jours + 3 mois | 0,60 ; 0,36 | 0,23 ; 0,09 |
| Pondération | égale / inverse de la vol | 0,97 / 1,03 | 0,38 / 0,38 |
| Détention minimale | 0 / 3 mois | 1,01 / 1,03 | **0,58** / 0,39 |
| Plafond short | 6, 7, 10 % | identiques | identiques |

**Poids des piliers.** Moyenne du Sharpe à structure fixée (bêta, 12-1 corrigé, inverse de la vol, h0) :
- faible risque : maximum à 20-25 % ;
- dividende : maximum à 25-30 % ;
- momentum : le Sharpe monte jusqu'à 50 %.

**Règles de risque** (meilleur candidat pour chaque règle) :
- aucune : Sharpe 1,03, perte maximale −31 % ;
- coupe-circuit 4 % : 1,11, −21 % ;
- vol cible 6 % : 1,10, −12 % ;
- vol cible 10 % + coupe-circuit 4 % : 1,15, −15 % ;
- coupe-circuit 8 % : n'apporte rien.

**Plafond short.** Il n'apporte rien : un saut d'un jour (Abivax, +864 % en juillet 2025) n'est rogné qu'après coup.

## 5. Règles de choix comparées en validation glissante

| Règle de choix, refaite chaque année | A | B |
|---|---|---|
| Meilleur Sharpe (règle actuelle) | 0,38 | 0,42 |
| **Meilleur des Sharpe les plus faibles des deux moitiés du passé** | **0,68** | **0,50** |
| Sharpe moyen des voisins (±5 points de poids) | 0,37 | 0,35 |
| Sharpe des 5 dernières années | 0,25 | 0,36 |

**Réserve.** Garder la meilleure de 4 règles est encore un peu optimiste. Sur 11 ans, un Sharpe a une incertitude d'environ ±0,3.

**Repère sans optimisation.** Bêta, 12-1 corrigé, inverse de la vol, poids 35/30/35, vol cible 10 % + coupe-circuit 4 % : Sharpe 0,71 sur 2016-2026, 0,99 sur 2011-2026, perte maximale −13 %.

## 6. Candidats de la règle « moitiés » sur tout l'historique

Moteur quotidien exact. Comparaison avec A et B actuelles (meilleur Sharpe).

| | A « moitiés » | B « moitiés » | A actuelle | B actuelle |
|---|---|---|---|---|
| Clé | `vol1y_beta1y.mom12_1_rev1m.ivol.h3.w15-50-35.cb6.s6` | `vol1y_beta1y.mom12_1.ivol.h3.w30-35-35.vt10_cb4` | `beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.cb4` | `….vt10_cb4` |
| Sharpe 2011-2026 | 0,89 | 0,93 | 1,11 | 1,15 |
| Sharpe 2011-2018 → 2019-2026 | 1,03 → 0,76 | 1,04 → 0,80 | 1,68 → 0,63 | 1,70 → 0,65 |
| Rendement / perte maximale | 13,1 % / −19,0 % | 10,2 % / −13,9 % | 17,6 % / −21,6 % | 13,2 % / −15,7 % |
| Turnover (× capital par an) | 14 | 7 | 28 | 20 |
| Années négatives | 2018 −10 %, 2020 −8 %, 2023 −13,5 % | 2016 −2 %, 2018 −10 %, 2023 −3 % | 2022 −6 %, 2023 −3 % | 2022 −2 %, 2023 −5 % |

A et B ne sont **pas** changées dans le code : c'est une décision à prendre en équipe.

## 7. Pourquoi ces critères sont pertinents sur le STOXX 600

**Bêta pour le faible risque.** C'est l'anomalie « betting against beta » : les investisseurs qui ne peuvent pas s'endetter surpayent les titres à bêta élevé. Le bêta est aussi ce que neutralise le future : le pilier et la couverture parlent du même risque. La volatilité seule mélange risque de marché et risque propre au titre, et c'est la mesure qui tient le moins hors échantillon. Ajouter la vol 1 an rend le classement moins dépendant d'une seule estimation du bêta.

**Rendement du dividende.** En Europe, où le taux de distribution est élevé, il capte à la fois la valeur et la solidité. Côté short, il désigne les sociétés sans profit (biotechs, croissance chère). Le pilier est concentré sur les banques, les services aux collectivités et l'énergie, d'où 2020 : la BCE a suspendu les dividendes des banques.

**Momentum 12-1.** C'est l'effet le plus documenté sur les actions européennes. Le dernier mois se retourne à court terme : on l'écarte, ou on exploite ce retournement (« retour 1m »). Le momentum peut s'effondrer lors des rotations brutales (vaccins, novembre 2020), ce qui justifie la vol cible et le coupe-circuit. L'horizon optimal (6 ou 12 mois) est le réglage le moins stable.

**Biais de l'univers.** L'univers est la composition actuelle de l'indice. Les sociétés sorties ou en faillite, qui auraient été de bons shorts, manquent : la jambe short est défavorisée dans le test. L'indice maison a le même biais. Les rendements sont en devise locale.

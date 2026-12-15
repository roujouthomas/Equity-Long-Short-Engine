# Historique du projet long/short bêta-neutre STOXX 600

Ce document retrace les étapes du projet, de la première version du moteur aux deux stratégies finales A et B. Pour chaque étape : ce qui a été fait, le résultat observé et la raison du passage à l'étape suivante.

> [!WARNING]
> **Limites : à lire avant tout chiffre de ce document**
>
> - **Les chiffres en échantillon sont optimistes.** Les paramètres de A et B ont été choisis parmi 9 576 candidats sur l'historique même qui sert à les évaluer (fiche, p. 6). En validation glissante, sans regard vers le futur, le Sharpe annualisé tombe à **0,40 pour A** et **0,44 pour B** sur 131 mois de test, de 2016 à 2026 (fiche, p. 6-7, régénérée le 15 décembre 2026 après la correction de l'issue #18). C'est l'ordre de grandeur à retenir pour un usage réel.
> - **Biais du survivant.** L'univers est la composition *actuelle* du STOXX 600 : les titres sortis de l'indice manquent (notebook v3, « Hypothèses et limites » ; notebook d'extraction v4, en-tête). Un portefeuille équipondéré de cet univers rend 14,5 %/an contre 8,1 %/an pour l'ETF de l'indice, dividendes réinvestis (fiche, p. 7).
> - **Un seul titre shorté fait le pire mois de A.** A perd **−24,5 % en juillet 2025** (rendement mensuel −0,24454 en décimal, `resultats/rets_v3.csv`). La fiche attribue cette perte à un seul titre shorté, Abivax, qui a pris 864 % dans le mois avec 3,5 % du capital en short, soit 30,6 points de perte (fiche, p. 1 et p. 3). Sans cet événement, le drawdown maximal de A passerait d'environ −29 % à environ −21 % (fiche, p. 4 et p. 7). Le modèle n'a ni stop-loss sur les shorts ni coût d'emprunt par titre (fiche, p. 8).
>
> Vérification des chiffres de cet encart, faite pour ce document (14 décembre 2026) :
> - Le pire mois de A (−24,5 %, juillet 2025), son Sharpe de 1,03 et celui de B (1,07) sont recalculés à l'identique à partir de `resultats/rets_v3.csv` (191 mois, 2011-01 → 2026-11), régénéré le 15 décembre 2026 avec la couverture corrigée.
> - **Traçabilité :** les Sharpe en validation glissante (0,40 et 0,44) ont été recalculés le 15 décembre 2026 en exécutant en local le notebook v3 corrigé sur les données versionnées (§24). L'attribution du pire mois à Abivax figure dans la fiche mais **ne peut pas être vérifiée dans les fichiers versionnés** : le notebook n'a pas de sorties enregistrées et les positions mensuelles ne sont pas versionnées.

## Correction du 15 décembre 2026 : dividende de l'indice compté deux fois (issue #18)

- **Erreur.** Quand `benchmark_monthly.csv` est fourni, la référence est `ret_stoxx600`, l'ETF dividendes réinvestis. Le P&L du future y ajoutait quand même 3,5 %/an de dividende (`BENCH_DIV_YIELD` dans le notebook, `index_div_yield` dans le module moteur). La couverture étant en moyenne acheteuse de l'indice, A et B étaient surestimés.
- **Correction.** Le dividende ne s'ajoute plus que si la référence est un indice de prix (`hedge_unit`, `bench_is_total_return` dans `engine/hedge.py` ; `HUNIT`, §22 du notebook). Test : `CouvertureSansDoubleComptage`.
- **Effet** (moteur quotidien exact) : A passe d'un Sharpe de 1,20 à 1,03 et d'un rendement de 22,0 à 18,5 %/an ; B de 1,23 à 1,07 et de 10,3 à 8,9 %/an. Les drawdowns bougent peu (A −28,3 → −28,8 %, B −13,4 → −13,5 %).
- **Sélection inchangée.** Relancée sur les 9 576 candidats, elle redonne les mêmes A et B. Les variantes à détention de 3 mois ont changé de paramètres (A : poids 25/25/50 ; B : momentum 6 mois + 12-1, pondération égale, poids 15/45/40) et n'apportent plus de gain de Sharpe, seulement des frais plus bas.
- **Le texte ci-dessous** donne les chiffres corrigés. Les anciens chiffres du 13 décembre (1,20 / 1,23) ne subsistent que là où ce paragraphe les cite.

## Conventions

- **Sources.** « notebook v3, §N » renvoie à la section numérotée N de `notebooks/long_short_engine_v3.ipynb` (titre markdown « ## N. … »). « fiche, p. N » renvoie à la page N de `fiche/Fiches descriptives des stratégies long short bêta-neutres STOXX 600.pdf` (datée du 13 décembre 2026). « rets_v3.csv » renvoie à `resultats/rets_v3.csv`.
- **Unités.**
  - Dans `rets_v3.csv`, les rendements sont mensuels, en décimal (0,01 = 1 %).
  - Les rendements et volatilités cités ici sont annualisés, en %.
  - Le ratio de Sharpe est annualisé, calculé sur le rendement en excès du taux sans risque (notebook v3, §7 et §21).
  - Les frais sont en % du capital par an. Le turnover est en multiple du capital par an.
  - Les bps sont annuels pour le repo, et par unité de notionnel échangé pour le spread.
- **Provenance des données.**
  - Cours de clôture des titres et indice STOXX 600 en prix : Yahoo Finance, extraction du 9 décembre 2026 (`data/README.md`).
  - Taux sans risque : indice capitalisé €STR depuis le 2 octobre 2019, EONIA avant (notebook d'extraction v4, §5).
  - Les cours bruts sont en devise locale (`data/README.md`).
  - Les rendements sont exprimés en euros, titre par titre : c'est la décision du propriétaire du 14 décembre 2026. Voir le point de vigilance à l'étape 6.
- **Trace des versions.** L'historique git ne contient qu'un seul commit pour ce dossier : `e00804e` (« Ajoute le projet long/short bêta-neutre STOXX 600 »). La branche `origin/long-short-stoxx600` ne contient pas d'autre version. Il n'existe pas de notebook v1 ou v2 séparé. Les étapes v1 et v2 sont décrites à partir des sections 1 à 20 du notebook v3, qui conservent leur code et leurs explications. **Le notebook v3 n'a pas de sorties enregistrées** : aucun résultat chiffré des étapes 1 à 3 n'est disponible dans le dépôt.

## 1. Moteur v1 : rebalancement mensuel, trois piliers

**Ce qui a été fait** (notebook v3, introduction et §1 à §7).
- Chaque fin de mois, trois variables sont calculées par titre :
  - faible volatilité : 50 % vol 30 jours + 50 % vol 1 an ;
  - rendement du dividende ;
  - momentum : 50 % sur 15 jours + 50 % sur 3 mois.
- Chaque variable est winsorisée aux quantiles 1 % et 99 %, puis centrée-réduite sur l'univers du jour (§5).
- Le score est la somme pondérée des piliers, 1/3 chacun au départ (§1).
- Le portefeuille achète les 20 meilleurs scores et vend à découvert les 20 pires. Les titres sont équipondérés, avec 100 % du capital en long et 100 % en short (§1 et §6).
- Performance en total return (§1 et §6) : jambe longue − jambe short + taux sans risque (`RF_INDEX`) − repo − frais de transaction.
  - Le dividende est approché par un carry de `div_yield/12` par mois, payé par le short (§6).
  - Le repo est global : ESTER + 40 bps/an sur le notionnel short, sans rémunération du produit de la vente (§1, `REPO_BPS = 40`, `REPO_ADD_RF = True`).
  - Les frais de transaction sont nuls dans ce moteur (`TC_BPS = 0`, §1 et « Hypothèses et limites »).
- Contrôles : nettoyage des erreurs de prix Yahoo (pence/livres, pics isolés) et rendements journaliers supérieurs à 40 % en valeur absolue (§2 et §3).

**Résultat observé.** Question ouverte : le notebook versionné ne contient aucune sortie de cellule. Le Sharpe, le rendement et le drawdown du moteur v1 ne sont consignés ni dans le dépôt ni dans la fiche.

**Raison du passage à l'étape suivante.** Le §8 présente la sensibilité aux pondérations comme « la brique qui servira à l'interface interactive / l'optimisation ». Pourquoi optimiser les poids plutôt que garder 1/3 chacun ? Question ouverte : le notebook ne donne pas d'autre motivation chiffrée.

Point à noter : dans le notebook actuel, le moteur v1 applique déjà le repo ESTER + 40 bps (§1). Le dépôt ne dit pas si la version d'origine de v1 l'appliquait. Question ouverte.

## 2. Optimisation des poids des piliers et analyse du turnover

**Ce qui a été fait.**
- §8, sensibilité : plusieurs jeux de poids sont comparés (chaque pilier seul, 50/50 faible vol + dividende, inclinaisons 50/25/25 et 25/25/50).
- §9, turnover : à chaque rebalancement, on compte les titres qui entrent et sortent de chaque jambe. On en déduit la part du portefeuille renouvelée, la durée moyenne de détention et le coût du turnover pour plusieurs niveaux de frais.
- §10, optimisation : toutes les combinaisons de poids de somme 100 % sont testées sur une grille, avec un minimum de 10 % et un maximum de 50 % par pilier, par pas de 2,5 points (§1 : `OPT_MIN_W = 0.10`, `OPT_MAX_W = 0.50`, `OPT_STEP = 0.025`). Le critère est le Sharpe, coûts compris.
  - Le notebook justifie la grille : la performance est une fonction en escalier des poids, donc une grille est plus fiable qu'un optimiseur à gradient.

**Résultat observé.**
- Question ouverte : les poids optimaux de cette étape (`OPT_WEIGHTS`), leur Sharpe et les chiffres de turnover ne sont pas enregistrés (pas de sorties).
- Le notebook signale lui-même le risque de sur-apprentissage, car l'optimum est calculé sur tout l'historique (§10). Un test optimise sur une moitié de la période et regarde le résultat sur l'autre. Son résultat n'est pas enregistré.

**Raison du passage à l'étape suivante.** Le moteur v2 (§12) ajoute une détention minimale. La seule justification écrite de cette règle, « moins de rotation, donc moins de frais », se trouve dans la v3 (§29). Le dépôt ne dit pas si c'est l'analyse du turnover du §9 qui a motivé v2, ni pourquoi les autres règles de v2 ont été ajoutées. Question ouverte.

## 3. Moteur v2 : moteur quotidien, nouvelles règles, recherche gloutonne

**Ce qui a été fait** (notebook v3, §11 à §20).

Moteur et règles (§12) :
- Moteur quotidien : poids qui dérivent, repo et taux sans risque au jour le jour. Sans règle, il redonne le moteur mensuel à environ 0,1 point par mois près au maximum.
- Plafond de position : appliqué au rebalancement et chaque jour. Les plafonds testés sont 10 %, 7,5 % et 6 % du capital (§1, `CAP_GRID`).
- Détention minimale : 2, 3, 4 ou 6 mois (§1, `HOLD_GRID`).
- Pondération dans la jambe : égale ou inverse de la volatilité.

Nouveaux critères et règle post-2023 (§11) :
- Nouveaux critères de volatilité : 60 jours, 126 jours, vol baissière 1 an, bêta 1 an.
- Nouveaux critères de momentum : 1 mois, 6 mois, 12 mois hors dernier mois (« 12-1 »).
- Règle post-2023 : à partir de 2023, une part du score vient de facteurs *value* ou *growth*, disponibles seulement depuis 2023.

Poids par jambe (§13) : la jambe longue et la jambe short reçoivent chacune leur propre jeu de poids de piliers, toujours entre 10 % et 50 %.

Bêta neutre (§12) :
- D'abord « par les jambes » : le notionnel short est ajusté, entre 0,5 et 2 fois le notionnel de base (§1, `SHORT_EXP_BOUNDS`), pour égaliser les bêtas des deux jambes.
- Puis « par l'indice » : on garde 100 % / 100 % et on couvre le bêta résiduel avec le STOXX 600, sans frais de couverture.

Ablation et recherche :
- Ablation règle par règle (§14) : la stratégie de départ, plus une seule règle à la fois. Le Sharpe est donné à 0 bps et à 10 bps de frais (§1, `TC_REF_BPS = 10`).
- Recherche gloutonne (§15) : on ajoute, tour après tour, la règle qui améliore le plus le Sharpe net de 10 bps de frais, tant que le gain dépasse 0,02 (§1, `SEARCH_MIN_GAIN`). Le même procédé est refait sur chaque moitié de l'historique, avec un test sur l'autre moitié, puis en leave-one-out.
- Contrôles de plausibilité (§20) : biais de survie de l'univers, décomposition par jambe, variantes de bêta, sensibilité au décalage des positions.

**Résultat observé.**
- Question ouverte : aucun Sharpe ni aucun résultat d'ablation de la v2 n'est enregistré.
- La recherche du §15 est désactivée dans le notebook versionné (`RUN_SEARCH = False`, §1). Le commentaire précise que « les stratégies finales (sections 21 à 28) n'en dépendent pas ».
- Le notebook relève deux faiblesses de la v2 :
  - la recherche « choisit parmi plusieurs centaines de variantes sur la même histoire, donc le Sharpe obtenu est optimiste » (« Hypothèses et limites ») ;
  - les fondamentaux ne couvrent qu'environ 3 ans, « trop court pour conclure » (même cellule).

**Raison du passage à l'étape suivante** (raisons écrites dans le notebook) :
- **Paramètres qui changent en cours de route.** La règle post-2023 est abandonnée parce qu'« elle changeait le score en cours de route ». La v3 n'autorise aucune règle qui change au milieu de l'historique (§21).
- **Bêta par les jambes.** Une stratégie nette longue (short < long) profite mécaniquement du biais du survivant de l'univers. Une jambe short à 100 % l'annule (§20, point 1). La v3 garde donc 100 % long / 100 % short et couvre par un future (§21).
- **Optimisme de la recherche.** L'empilement de règles choisies sur tout l'historique est optimiste (« Hypothèses et limites »). La v3 limite les paramètres libres et ajoute une validation glissante (§21).

Les sorties de la v2 qui auraient montré l'ampleur de ces problèmes ne sont pas versionnées. Question ouverte.

## 4. Moteur v3 : retour à l'idée de base, paramètres figés

**Ce qui a été fait** (notebook v3, §21 à §23).
- Retour aux trois piliers (faible risque, rendement du dividende, momentum), 20 longs / 20 shorts, rebalancement mensuel (§21).
- **Paramètres figés sur toute la période** :
  - un seul triplet de poids, le même pour les deux jambes ;
  - une seule définition de chaque critère ;
  - un plafond de 10 % par titre (`FIN_CAP`, « règle de sécurité fixe, non optimisée », §1) ;
  - une détention minimale fixe (0 ou 3 mois testés).
- But, d'après le notebook : éviter le biais de look-ahead d'une règle introduite en cours d'historique. Le notebook reconnaît que choisir les paramètres sur tout l'historique reste optimiste par construction, d'où la validation glissante (§21).
- **Bêta neutre par future sur l'indice, sans réduire le short** (§21 et §22) :
  - on garde 100 % long et 100 % short ;
  - P&L du future = −bêta × (rendement de l'indice + dividende − taux sans risque) ;
  - le dividende de l'indice (hypothèse de 3,5 %/an, §1, `BENCH_DIV_YIELD`) ne s'ajoute que si la référence est un indice de prix ; avec l'ETF dividendes réinvestis, il vaut 0 (correction du 15 décembre 2026, issue #18) ;
  - le bêta est mesuré sur des rendements à 5 jours (fiche, p. 3 et p. 9) et multiplié par un coefficient κ estimé sur les seuls mois passés, borné entre 0,5 et 2, égal à 1 les 36 premiers mois (§22 ; fiche, p. 9) ;
  - la couverture coûte 1 bp par notionnel échangé, une hypothèse (§1, `HEDGE_TC_BPS` ; fiche, p. 9).
- **Repo ESTER + 40 bps/an** sur le notionnel short, sans rémunération du produit de la vente (§21 ; fiche, p. 9).
- **Spread de 4 bps** par unité de notionnel acheté ou vendu, avec une variante à 3 bps (§1, `FIN_TC_BPS`, `FIN_TC_LOW_BPS` ; fiche, p. 9).
  - La fiche classe le repo et le spread comme « demandé » (fiche, p. 9), sans dire par qui. Question ouverte : origine de ces deux valeurs.
- **Univers de candidats** (§23 ; fiche, p. 3) : 7 définitions de la vol × 6 du momentum × 2 pondérations × 2 détentions × 57 triplets de poids (de 10 % à 50 % par pas de 5 points) = **9 576 candidats**.
  - Les candidats sont classés en approximation mensuelle.
  - Les finalistes sont revérifiés avec le moteur quotidien exact (§25).

**Résultat observé.** Voir l'étape 5 : les seuls chiffres disponibles sont ceux des stratégies finales (fiche et `rets_v3.csv`).

**Raison du passage à l'étape suivante.** L'étape 5 est l'aboutissement de la v3 : le choix des deux stratégies dans l'univers de candidats (§24).

## 5. Stratégies finales A et B, variantes et validation

**Ce qui a été fait** (notebook v3, §24 à §29).
- **A** : meilleur Sharpe net de frais, avec un bêta réalisé dans ±0,10 (§24 ; §1, `BETA_TOL`).
- **B** : meilleur Sharpe avec un max drawdown au-dessus de −20 % (§1, `DD_TARGET = -0.20`). Les candidats de B peuvent recevoir une règle de réduction du risque :
  - vol cible de 6, 8 ou 10 % ;
  - ou réduction après perte.
- Les règles de couverture et de réduction du risque n'utilisent que le passé (§22 et §24).
- Les deux stratégies sont revérifiées avec le moteur quotidien exact (§25), « ces chiffres font foi ».

**Paramètres retenus** (fiche, p. 2-4 ; non modifiés par ce document).

A :
- poids des piliers 20 % / 35 % / 45 % (faible risque / dividende / momentum) ;
- pilier faible risque = bêta 1 an ;
- momentum = 12-1, corrigé de 0,5 fois le rendement du dernier mois ;
- pondération inverse de la volatilité, plafond 10 % par titre ;
- aucune détention minimale, aucune réduction du risque.

B : même sélection que A, avec une exposition multipliée par f = min(1 ; 6 % ÷ volatilité des 12 derniers mois), f borné à 0,25.

**Résultats observés** (après frais, moteur quotidien exact, 2011-01 → 2026-11, 191 mois) :

| | A | A, détention 3 mois | B | B, détention 3 mois | STOXX 600 (ETF, dividendes réinvestis) | Source |
| --- | --- | --- | --- | --- | --- | --- |
| Sharpe annualisé (excès sur ESTER) | 1,03 | 1,03 | 1,07 | 1,06 | 0,61 | fiche régénérée, p. 1 ; A, B et indice recalculés depuis rets_v3.csv |
| Rendement annualisé | 18,5 % | 18,9 % | 8,9 % | 9,1 % | 8,1 % | idem |
| Volatilité annualisée | 17,5 % | 17,9 % | 7,7 % | 7,9 % | 13,2 % | idem |
| Max drawdown | −28,8 % | −30,3 % | −13,5 % | −14,5 % | −23,0 % | idem |
| Bêta réalisé | −0,05 | 0,00 | −0,02 | −0,02 | 1 | fiche, p. 1 |
| Turnover des jambes (× capital / an) | 29,4 | 16,1 | 13,1 | 4,7 | | fiche, p. 1 et p. 6 |
| Frais totaux (% du capital / an) | 2,23 | 1,68 | 0,97 | 0,57 | | fiche, p. 1 et p. 5 |

Le recalcul depuis `rets_v3.csv` (Python, 14 décembre 2026) couvre les colonnes A, B et STOXX 600. Il donne : Sharpe 1,032 / 1,069 / 0,610 ; rendement annualisé 18,49 % / 8,87 % / 8,09 % ; volatilité 17,45 % / 7,68 % / 13,23 % ; max drawdown −28,78 % / −13,52 % / −22,97 %. C'est conforme à la fiche régénérée. Les variantes à 3 mois ne sont pas dans le CSV (chiffres du module moteur).

**Lecture des résultats.**
- Le choix du bêta 1 an comme mesure du risque domine (fiche, p. 3 et p. 7). En approximation mensuelle, le meilleur candidat atteint un Sharpe de 1,01 avec ce critère. Les autres définitions de la vol donnent de 0,70 à 0,89 (meilleure alternative : 1 an + bêta, à 0,89). La fiche en conclut que la stratégie est « pour une bonne part un pari contre le bêta ».
- Les poids forment un plateau. Autour de 20/35/45, les triplets voisins (±5 points) ont un Sharpe moyen de 0,91 pour A (pire 0,78) et de 0,96 pour B (pire 0,84) (fiche, p. 3 et p. 7).
- B n'est pas une meilleure sélection de titres. C'est A à exposition réduite : l'exposition moyenne vaut 44 % du capital (fiche, p. 1 et p. 5), soit un facteur f moyen de 0,445 dans `rets_v3.csv`, colonne `B_f`.
- La couverture pèse presque autant que les jambes. Pour A, les jambes rapportent 11,15 % du capital par an et la couverture 9,10 % (fiche, p. 4 et p. 5). Avant la correction de l'issue #18, elle en rapportait 12,06 %, à cause du dividende compté deux fois.
- Sensibilité aux frais. Quand le spread passe de 0 à 10 bps, le Sharpe de A va de 1,10 à 0,93 et celui de B de 1,13 à 0,97. Un repo à ESTER + 100 bps coûte 0,03 point de Sharpe à A (fiche, p. 6).

**Variante à détention minimale de 3 mois** (§29 ; fiche, p. 1 et p. 6).
- Méthode : le même choix est fait parmi les seuls candidats qui imposent au moins 3 mois de détention.
- Le notebook précise que ce comparatif a été fait après avoir vu A et B, mais qu'il n'ajoute aucun paramètre libre (§29).
- Résultat après correction de l'issue #18 : un Sharpe équivalent (1,03 et 1,06 ; A et B : 1,03 et 1,07), un turnover divisé par 1,8 pour A (29,4 → 16,1 × capital/an) et par 2,8 pour B (13,1 → 4,7), mais un drawdown un peu plus profond (A −30,3 %, B −14,5 %). Les paramètres choisis ne sont plus ceux d'avant : A à 25/25/50, B avec momentum 6 mois + 12-1, pondération égale, poids 15/45/40.
- Les frais baissent de 2,23 % à 1,68 % du capital par an pour A, et de 0,97 % à 0,57 % pour B.
- Ces variantes réduisent les frais sans gain de Sharpe : la recommandation du 13 décembre (« Sharpe supérieur ») ne tient plus.

**Couverture calibrée avec le seul passé** (§22).
- Le bêta mesuré sur les cours passés sous-estime en général le bêta réellement subi par le portefeuille.
- Le ratio de couverture est donc multiplié par κ, estimé chaque mois par régression sur les seuls mois précédents.
- Le choix de l'horizon de mesure ne regarde que le bêta réalisé, pas le Sharpe.
- Résultat : le bêta réalisé calculé sur l'ensemble de la période vaut −0,05 pour A et −0,02 pour B, donc dans ±0,10 (fiche, p. 1). Le bêta glissant sur 36 mois en sort par moments, jusqu'à environ +0,4 et −0,4 pour A (fiche, p. 8, graphique ; lecture graphique, valeurs approximatives).

**Validation glissante** (§24 ; fiche, p. 6-7).
- Méthode : chaque année, tout le choix (critères, poids, structure) est refait avec les seules données passées, avec au moins 60 mois d'apprentissage (§1, `WF_MIN_MONTHS`). Le choix est appliqué à l'année suivante. Le test porte sur 131 mois, de 2016 à 2026.

| | Sharpe, choix sur tout l'historique (mêmes mois) | Sharpe, validation glissante | Rendement annualisé (validation) | Max drawdown (validation) |
| --- | --- | --- | --- | --- |
| A | 0,72 | **0,40** | 7,3 % | −41,0 % |
| B | 0,66 | **0,44** | 6,1 % | −21,4 % |

Source : notebook v3 exécuté en local le 15 décembre 2026 (§24), repris dans la fiche, p. 6-7. Le notebook versionné n'a pas de sorties enregistrées (voir l'encart Limites).

Autres résultats de la validation glissante (fiche, p. 7) :
- Le Sharpe appris sur le passé baisse de 2,7 (2016) à 1,2 (2026) à mesure que l'historique s'allonge.
- Les pires années de test pour A sont 2020 (−4 %), 2023 (−27 %) et 2025 (−36 %).

**Raison du passage à l'étape suivante.** La fiche liste ce que le modèle ne contient pas (fiche, p. 8). Ce sont les pistes de l'étape 6.

## 6. Limites et pistes

**Limites établies.**
- **Biais du survivant.** Univers = titres actuellement dans le STOXX 600 (notebook v3, « Hypothèses et limites » ; fiche, p. 7).
  - Le portefeuille équipondéré de l'univers rend 14,5 %/an contre 8,1 %/an pour l'ETF de l'indice.
  - A gagne en moyenne 27 %/an de 2011 à 2019, puis 4 %/an de 2020 à 2025 (B : 13 % puis 2 %). La fiche juge cet affaiblissement compatible avec le biais, plus fort dans les premières années.
- **Optimisme en échantillon.** Sharpe 1,03 / 1,07 en échantillon contre 0,40 / 0,44 en validation glissante (fiche, p. 6-7).
- **Risque de queue sur les shorts.**
  - Juillet 2025 : −24,5 % pour A, −11,1 % pour B (rets_v3.csv ; fiche, p. 3 et p. 5).
  - Novembre 2020, annonce des vaccins : −18,3 % pour A. Quatre titres shortés ont pris entre 56 % et 78 % dans le mois (fiche, p. 3-4).
  - La règle de B réduit le risque seulement après qu'il est apparu. En juillet 2025, elle a amorti le choc parce que l'exposition était déjà à 42 % (fiche, p. 5 ; `B_f` = 0,424 en 2025-07 dans rets_v3.csv).
- **Hypothèses de couverture.** Le coût du future (1 bp) est une hypothèse (fiche, p. 9). Le dividende de l'indice (3,5 %/an) ne s'ajoute plus avec l'ETF dividendes réinvestis (issue #18, corrigée).
- **Dividendes des titres approchés.** Le carry `div_yield/12` est une approximation lissée, car le `Close` de Yahoo n'est pas ajusté des dividendes (notebook v3, « Hypothèses et limites »).

**Pistes** (fiche, p. 4 et p. 8 : ce que le modèle ne contient pas) :
- **Stop-loss sur les positions short.** Absent du modèle. Avec la règle actuelle, un seul titre shorté pèse 8 points de drawdown (fiche, p. 7).
- **Coût d'emprunt par titre.** Le repo est global (ESTER + 40 bps). Abivax et les petites capitalisations sont chers ou introuvables à emprunter (fiche, p. 8).
- Exclusion des titres illiquides ou en offre publique (fiche, p. 4).
- Limites de liquidité par rapport au volume échangé, et impact de marché au-delà du spread (fiche, p. 8).
- Couverture du risque de change (fiche, p. 8).
- Un univers sans biais du survivant (composition historique de l'indice). Question ouverte : aucune source de composition historique n'est identifiée dans le dépôt.

**Devise : décision du propriétaire du projet (14 décembre 2026).**
- Tous les rendements sont en euros, titre par titre : chaque titre est converti en EUR, sans couverture de change. C'est aussi ce que dit la fiche (p. 8 et p. 10).

**Point de vigilance : la convention des chiffres de référence n'est pas prouvée.**
- Le notebook v3 versionné est réglé sur `CONVERT_TO_EUR = False`, c'est-à-dire en devise locale (notebook v3, §1 et « Hypothèses et limites »). Le `data/README.md` indique aussi des prix en devise locale.
- La conversion du notebook (§6, cellule 12) utilise des taux de change mensuels lus dans `benchmark_monthly.csv` (§2).
- Ce fichier est maintenant versionné dans `data/stoxx600_extraction/benchmark_monthly.csv.gz`, avec les taux de change EUR/devise (`EURGBP`, `EURCHF`, …).
- On ne peut pas encore prouver, sans relancer le notebook, que les chiffres de référence ont été produits avec la conversion en euros. Cela concerne le Sharpe de 1,03 pour A et de 1,07 pour B, `resultats/rets_v3.csv` et la fiche.
- À faire : relancer le notebook v3 avec `CONVERT_TO_EUR = True` et le fichier de change, puis comparer à `rets_v3.csv`.

## Questions ouvertes

1. Résultats chiffrés du moteur v1 (Sharpe, rendement, drawdown) : non enregistrés, car le notebook n'a pas de sorties.
2. Poids optimaux de l'étape 2 (`OPT_WEIGHTS`) et résultats du test d'une moitié sur l'autre : non enregistrés.
3. Chiffres du turnover de la v1 (§9) : non enregistrés.
4. Raison d'optimiser les poids plutôt que de garder 1/3 chacun : non écrite.
5. Lien entre l'analyse du turnover et l'ajout de la détention minimale en v2 : non écrit.
6. Raisons d'ajouter chacune des règles de la v2 : non écrites.
7. Résultats de l'ablation règle par règle et de la recherche gloutonne de la v2 : non enregistrés (`RUN_SEARCH = False`).
8. Dans sa version d'origine, le moteur v1 appliquait-il déjà le repo ESTER + 40 bps ?
9. Origine des valeurs « demandées » de repo (ESTER + 40 bps) et de spread (4 bps) : la fiche ne dit pas par qui (fiche, p. 9).
10. Sharpe en validation glissante (0,40 / 0,44) : recalculés le 15 décembre 2026 en relançant le notebook v3 en local (§24). Attribution du pire mois de A à Abivax : présente dans la fiche, non vérifiable dans les fichiers versionnés.
11. Devises : tranché par le propriétaire le 14 décembre 2026, rendements en euros titre par titre (voir l'étape 6). Il reste à vérifier que `rets_v3.csv` et les Sharpe 1,03 / 1,07 ont bien été produits avec `CONVERT_TO_EUR = True`. Le notebook versionné est réglé sur `False` ; le fichier de change `benchmark_monthly.csv` est maintenant dans `data/stoxx600_extraction/`.
12. Source possible d'une composition historique du STOXX 600 pour corriger le biais du survivant.

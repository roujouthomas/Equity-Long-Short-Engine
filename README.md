# Long/short equity bêta-neutre sur le STOXX 600

Projet de l'atelier de Centrale Marseille : deux stratégies long/short sur le STOXX 600, couvertes en bêta par un future sur l'indice, avec un short à ESTER + 40 bps et un spread de 4 bps. A maximise le Sharpe ; B maximise le Sharpe avec un drawdown limité. Les chiffres à jour (Sharpe en échantillon et en validation glissante, Sortino, drawdown, frais) sont sur la page d'accueil de l'application, calculés à partir de l'API. Ils sont optimistes : réglages choisis sur la période présentée, et univers des titres actuels du STOXX 600 (biais du survivant).

Tout le projet est dans [`long_short_stoxx600/`](long_short_stoxx600/) : notebooks d'extraction et de moteur, PDF des fiches des stratégies, résultats, tests et données de l'API. Voir son [README](long_short_stoxx600/README.md).

*Les catégories du projet seront ajoutées ensuite via Orca.*

---

## Kit de départ de l'atelier

Kit de démarrage de l’atelier de Centrale Marseille.

**Sujet libre** : chaque équipe choisit son projet, son approche, ses outils et son interface.

Le kit est un point de départ facultatif : un jeu de données de marché avec un portefeuille fictif, une API Python qui les sert et un tableau de bord d’exemple. Vous pouvez le prolonger, le détourner ou repartir de zéro.

## Démarrer

Dans chaque groupe, une personne crée un fork pour le groupe et invite les autres membres. Clonez ce fork et ouvrez le dossier dans Orca. Utilisez Node.js 24, npm et Python 3.9 ou supérieur (commande `python3`). Le backend utilise la bibliothèque standard de Python.

```sh
npm ci
npm run dev
```

Ouvrez l’adresse locale affichée par Vite.

| Page | Contenu |
| --- | --- |
| **Accueil** | A et B face à l’indice, validation glissante, construction du portefeuille |
| **Stratégies** | Performance, risque, frais, réglages et limites de chaque stratégie |
| **Matrice** | Tous les candidats de la grille ; les critères sont lus dans la réponse de `/api/grid` |
| **Portefeuille** | Positions, attribution et mouvements, mois par mois |
| **Rapport client** | Profil de risque et rapport A4 à exporter en PDF |
| **Titres**, **Portefeuille fictif** | Données du kit de départ : fiches FMP et portefeuille d’exemple |

`Ctrl K` (ou `⌘ K`) ouvre la recherche : page, stratégie, mois ou société. En local, Vite démarre avec le serveur de données et lui transmet la requête `/api/workshop.json`.

| Dossier | Rôle |
| --- | --- |
| `frontend/` | Pages, menu (`shell.ts`, `nav.ts`), libellés français (`labels.ts`) et types du JSON de l’API |
| `backend/` | API Python, validation des CSV, calcul des expositions et export JSON |
| `data/research/` | Instantané CSV et dictionnaire |

Pour lancer seulement l’API, utilisez `npm run dev:backend`, puis ouvrez `http://127.0.0.1:4178/api/workshop.json`.

## Travailler en équipe

1. Vérifiez le nom du fork avec `git remote get-url origin` et votre connexion GitHub avec `gh auth status`. Connectez-vous via `gh auth login --web --git-protocol https` si nécessaire.
2. Faites créer la première issue dans votre fork depuis Orca avec le skill `github-issues`. Si l’onglet Issues manque, le propriétaire l’active dans **Settings → General → Features**.
3. Travaillez sur une branche, relisez le diff, puis utilisez le skill `git-commit`. Ouvrez la PR vers le `main` de votre fork. Une autre personne relit et teste le changement.
4. Si vous voulez visualiser les branches dans Orca, cherchez **Git Graph** dans **Settings → Plugins**. Les deux skills de travail sont versionnés dans le dépôt. Codex et OpenCode les trouvent sous `.agents/skills/`, Claude Code sous `.claude/skills/`.

```sh
npm test
npm run build
```

## Données

Les [CSV de recherche](data/research/) sont inclus dans le clone. Ils donnent les indicateurs de synthèse des 209 émetteurs et les poids des 211 constituants du benchmark. Le fichier [positions.csv](data/research/positions.csv) contient 12 positions fictives. Le portefeuille est entièrement fictif. Le [dictionnaire](data/research/README.md) précise les colonnes, leurs unités et le traitement des données manquantes. Placez les exports dont l’usage est limité dans `data/local/`, en dehors du front public et selon les droits des sources. Gardez les clés d’API (modèles, fournisseurs de données) dans l’environnement de votre serveur ou de votre script local, jamais dans le code.

## Publier une démo

Sur votre fork public, le propriétaire active **Actions**, puis choisit **GitHub Actions** dans **Settings → Pages → Build and deployment → Source**. Dans **Actions → Déployer sur GitHub Pages**, lancez **Run workflow** sur `main`.

Le job publie le dossier `dist/`. Son résultat contient le lien public. Les merges suivants dans `main` redéploient le front. GitHub Pages sert des fichiers statiques. Pendant le build, le backend génère `dist/api/workshop.json` avec la même structure que l’API locale. Le front lit ce fichier dans la démo publiée. Pour la soutenance, faites tourner en local les appels qui demandent une clé. Si vous publiez un scénario préenregistré, indiquez-le dans votre interface.

## Soutenance de janvier

Présentez votre projet sur un cas concret : le problème choisi, ce que vous avez construit, comment vérifier un résultat important et quel choix a le plus compté. Pour la séance de démarrage, visez un premier parcours utilisable et une PR qui permet de reprendre le travail.

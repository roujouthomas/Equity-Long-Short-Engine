"""Helpers des tests de non-régression du projet long/short bêta-neutre STOXX 600.

Ce module n'est pas un test (son nom ne commence pas par « test ») : il regroupe
- les valeurs de référence de la fiche PDF, avec la page où elles figurent ;
- le calcul des statistiques de performance à partir de resultats/rets_v3.csv,
  en bibliothèque standard seulement (aucune dépendance à numpy ou pandas) ;
- la lecture des paramètres figés de la cellule de paramètres du notebook ;
- l'exécution du moteur quotidien exact du notebook (sections 21 à 26) pour les
  frais et le turnover, qui exige numpy et pandas.

Unités : rendements en décimal par mois (rets_v3.csv) ; rendement, volatilité et
max drawdown en décimal (0.22 = 22 %) ; frais en % du capital par an ; turnover en
multiple du capital par an. Provenance : données Yahoo Finance extraites le
9 décembre 2026, moteur long_short_engine_v3.ipynb.
"""

import ast
import contextlib
import csv
import io
import json
import math
import os
import statistics
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJET = ROOT / "long_short_stoxx600"
NOTEBOOK = PROJET / "notebooks" / "long_short_engine_v3.ipynb"
RETS_V3 = PROJET / "resultats" / "rets_v3.csv"
FICHE = "long_short_stoxx600/fiche/Fiches descriptives des stratégies long short bêta-neutres STOXX 600.pdf"
DONNEES_SYNTHETIQUES = PROJET / "tests" / "testdata_synthetique.tar.gz"
PROVENANCE = "données Yahoo Finance extraites le 9 décembre 2026, moteur long_short_engine_v3.ipynb"

# Variable d'environnement qui pointe vers un dossier de CSV réels au format d'entrée
# du moteur (prices_close*.csv avec les colonnes STOXX600 et RF_INDEX,
# metrics_quarterly*.csv, risk_free*.csv). Les fichiers de data/stoxx600_extraction/
# sont à ce format, mais compressés en gzip : les décompresser (gunzip -k) et faire
# pointer cette variable vers leur dossier.
ENV_DONNEES_MOTEUR = "LS_STOXX600_DONNEES_MOTEUR"

# ---------------------------------------------------------------------------
# Chiffres de référence (moteur quotidien exact, après frais, 2011-01 -> 2026-11)
# ---------------------------------------------------------------------------
# Frais, turnover, exposition : recopiés de la fiche PDF. Performance de A et B : notebook v3
# relancé le 14 décembre 2026 après correction du dividende de l'indice, compté deux fois dans la
# fiche du 13 décembre (A 22,0 %/an et Sharpe 1,20 ; B 10,3 % et 1,23 avant correction).
# A et B en service depuis le 23 décembre 2026 (engine/candidate.py) : module moteur, resultats/rets_v3.csv.
REFERENCE_PERF = {
    "A": {"sharpe": 1.647, "ret": 0.120, "vol": 0.067, "maxdd": -0.105, "beta": 0.007},
    "B": {"sharpe": 1.768, "ret": 0.110, "vol": 0.057, "maxdd": -0.069, "beta": 0.011},
    # page 1, colonne « STOXX 600 (prix) », en réalité dividendes réinvestis (ETF) : contrôle de la série d'indice
    "STOXX600": {"sharpe": 0.61, "ret": 0.081, "vol": 0.132, "maxdd": -0.230},
}
REFERENCE_FRAIS = {"A": 1.062, "B": 0.946}  # % du capital par an
REFERENCE_TURNOVER = {"A": 15.01, "B": 13.51}  # × capital par an
REFERENCE_PIRE_MOIS = {"A": -0.0791, "B": -0.0510}  # novembre 2020
REFERENCE_EXPOSITION_MOYENNE = {"A": 1.0, "B": 0.896}  # facteur de réduction du risque
# valeur finale du portefeuille, base 100 (STOXX600 : dividendes réinvestis ; STOXX600_PRIX : indice de prix)
REFERENCE_VALEUR_FINALE = {"A": 603.6, "B": 528.4, "STOXX600": 345, "STOXX600_PRIX": 232}

# A et B du notebook v3 (§24, grille du 21 décembre 2026), en service jusqu'au 23 décembre : A_V3 et B_V3 du module.
# Elles vérifient que le module et le notebook donnent les mêmes chiffres.
REFERENCE_PERF_V3 = {
    # grille du 21 décembre 2026 (indice maison, plafond short, coupe-circuit) ; bêta contre l'indice maison
    "A": {"sharpe": 1.111, "ret": 0.176, "vol": 0.152, "maxdd": -0.216, "beta": -0.094},
    "B": {"sharpe": 1.147, "ret": 0.132, "vol": 0.108, "maxdd": -0.157, "beta": -0.071},
}

# page 5 (tableau « Frais annuels », ligne « Frais totaux »), en % du capital par an
FICHE_FRAIS = {"A": 2.07, "B": 1.49}  # notebook §26 du 21 décembre 2026 (fiche du 13 décembre : 2,23 et 0,97)
# page 1 et page 6 (« Turnover des jambes »), en multiple du capital par an
FICHE_TURNOVER = {"A": 27.78, "B": 19.86}
# pire mois, juillet 2025 (rendement mensuel total, décimal)
REFERENCE_PIRE_MOIS_V3 = {"A": -0.1325, "B": -0.0951}
REFERENCE_VALEUR_FINALE_V3 = {"A": 1319, "B": 719.5}
# exposition moyenne : coupe-circuit 4 % (A), vol cible 10 % et coupe-circuit 4 % (B), notebook §26
REFERENCE_EXPOSITION_MOYENNE_V3 = {"A": 0.925, "B": 0.671}
# page 5 (« Frais annuels ») : taux sans risque moyen crédité sur le capital, 0,61 %/an
FICHE_RF_MOYEN = 0.0061
# page 8 (« Hypothèses et paramètres ») : 191 mois, 2011-01 -> 2026-11
FICHE_PERIODE = {"mois": 191, "debut": "2011-01", "fin": "2026-11"}

# ---------------------------------------------------------------------------
# Configurations figées des stratégies A et B du notebook (A_V3 et B_V3 du module)
# ---------------------------------------------------------------------------
# Pages 2-3 (fiche A) et page 4 (fiche B). Les clés sont celles du dictionnaire
# « candidat » du notebook (fonction decode, section 24 ; fin_run, section 22) :
# lv = définition de la vol (variante « bêta » = bêta 1 an), mo = momentum
# (« 12-1 & retour 1m » = 12 mois hors dernier mois, corrigé de 0,5 fois le dernier
# mois), sc = pondération dans la jambe, hd = détention minimale (mois),
# w = poids low_vol / div_yield / momentum, ovl = règle de réduction du risque.
# A et B de la grille du 21 décembre 2026 (indice maison, plafond short, coupe-circuit) : notebook §24.
CONFIG_A = {"lv": "bêta", "mo": "12-1 & retour 1m", "sc": "invvol", "hd": 0, "w": (0.25, 0.30, 0.45), "scap": 0.10, "ovl": ("none", {"cb": 0.04})}
CONFIG_B = dict(CONFIG_A, ovl=("vol", {"target": 0.10, "cb": 0.04}))


# ---------------------------------------------------------------------------
# Statistiques à partir de rets_v3.csv (bibliothèque standard)
# ---------------------------------------------------------------------------
def lire_rets_v3(path=RETS_V3):
    """Lit rets_v3.csv : date (AAAA-MM), A, B, BENCH (indice maison), STOXX600 (dividendes réinvestis), RF, A_f, B_f, STOXX600_PRIX ; rendements mensuels en décimal."""
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    cols = {k: [float(r[k]) for r in rows] for k in rows[0] if k != "date"}
    cols["date"] = [r["date"] for r in rows]
    return cols


def max_drawdown(r):
    """Même définition que max_drawdown du notebook (section 7) : valeur de départ 1, puis rendements composés."""
    nav = peak = 1.0
    pire = 0.0
    for x in r:
        nav *= 1.0 + x
        peak = max(peak, nav)
        pire = min(pire, nav / peak - 1.0)
    return pire


def stats(r, rf, bench):
    """Reproduit fin_stats (section 22 du notebook) : Sharpe sur l'excès du taux sans risque,
    rendement annualisé composé, volatilité de l'excès (ddof=1), max drawdown, bêta réalisé
    contre l'indice en excès du taux sans risque."""
    ex = [a - b for a, b in zip(r, rf)]
    mk = [a - b for a, b in zip(bench, rf)]
    n = len(r)
    sd = statistics.stdev(ex)
    nav = 1.0
    for x in r:
        nav *= 1.0 + x
    me, mm = statistics.mean(ex), statistics.mean(mk)
    beta = sum((e - me) * (m - mm) for e, m in zip(ex, mk)) / sum((m - mm) ** 2 for m in mk)
    return {
        "sharpe": me * 12 / (sd * math.sqrt(12)),
        "ret": nav ** (12 / n) - 1,
        "vol": sd * math.sqrt(12),
        "maxdd": max_drawdown(r),
        "beta": beta,
        "valeur_finale": 100 * nav,
        "pire_mois": min(r),
    }


# ---------------------------------------------------------------------------
# Paramètres figés du notebook (lecture statique, bibliothèque standard)
# ---------------------------------------------------------------------------
def cellules_code(path=NOTEBOOK):
    nb = json.loads(Path(path).read_text(encoding="utf-8"))
    return ["".join(c["source"]) for c in nb["cells"] if c["cell_type"] == "code"]


def parametres_notebook(path=NOTEBOOK):
    """Valeurs littérales de la cellule de paramètres (section 1), lues avec ast sans exécuter le notebook."""
    src = cellules_code(path)[0]
    out = {}
    for node in ast.parse(src).body:
        if not isinstance(node, ast.Assign):
            continue
        try:
            val = ast.literal_eval(node.value)
        except ValueError:
            # expressions comme 1 / 3 : on les évalue sans nom libre
            val = eval(compile(ast.Expression(node.value), "<param>", "eval"), {"__builtins__": {}})
        for tgt in node.targets:
            if isinstance(tgt, ast.Name):
                out[tgt.id] = val
            elif isinstance(tgt, ast.Tuple):
                for name, v in zip(tgt.elts, val):
                    out[name.id] = v
    return out


# ---------------------------------------------------------------------------
# Moteur quotidien exact du notebook (exige numpy et pandas)
# ---------------------------------------------------------------------------
# Index (parmi les cellules de code) des cellules nécessaires au moteur des
# sections 21 à 26, sans la grille des 9 576 candidats (sections 23-24), qui sert
# seulement à choisir A et B : ici A et B sont donnés par CONFIG_A et CONFIG_B.
#   0 paramètres, 1 import des CSV, 3 variables, 4 scores, 5 moteur, 6 statistiques,
#   11 critères supplémentaires, 12 moteur v2, 22 couverture et moteur quotidien exact.
CELLULES_MOTEUR = (0, 1, 3, 4, 5, 6, 11, 12, 22)
# De ces cellules, on n'exécute que les définitions de fonctions (la cellule 6
# affiche des tableaux qui exigent IPython et jinja2 ; seul max_drawdown sert).
CELLULES_FONCTIONS_SEULES = (6,)
CELLULE_FRAIS = 26  # section 26 : récap des frais et du turnover


def _source(codes, k):
    if k not in CELLULES_FONCTIONS_SEULES:
        return codes[k]
    arbre = ast.parse(codes[k])
    arbre.body = [n for n in arbre.body if isinstance(n, ast.FunctionDef)]
    return ast.unparse(arbre)


def executer_notebook(data_dir, convertir_en_eur=False, frais=True):
    """Exécute les cellules du moteur du notebook sur data_dir et renvoie leur espace de noms
    (CA et CB y sont définis ; OUT, le récap des frais du §26, si frais=True).

    convertir_en_eur=True règle CONVERT_TO_EUR = True dans la cellule de paramètres (issue #17)."""
    import matplotlib

    matplotlib.use("Agg")
    codes = cellules_code()
    code0 = codes[0].replace('DATA_DIR     = "."', f"DATA_DIR     = {str(data_dir)!r}")
    if code0 == codes[0]:
        raise RuntimeError("cellule de paramètres : DATA_DIR introuvable, le notebook a changé")
    if convertir_en_eur:
        avant = code0
        code0 = code0.replace("CONVERT_TO_EUR    = False", "CONVERT_TO_EUR    = True")
        if code0 == avant:
            raise RuntimeError("cellule de paramètres : CONVERT_TO_EUR = False introuvable, le notebook a changé")
    ns = {"__name__": "__main__"}
    cwd = os.getcwd()
    try:
        os.chdir(data_dir)
        with contextlib.redirect_stdout(io.StringIO()):
            exec(compile(code0, "<cellule 0>", "exec"), ns)
            for k in CELLULES_MOTEUR[1:]:
                exec(compile(_source(codes, k), f"<cellule {k}>", "exec"), ns)
            ns["CA"] = _candidat(ns, CONFIG_A)
            ns["CB"] = _candidat(ns, CONFIG_B)
            if frais:
                exec(compile(codes[CELLULE_FRAIS], f"<cellule {CELLULE_FRAIS}>", "exec"), ns)
    finally:
        os.chdir(cwd)
    return ns


def frais_et_turnover(data_dir):
    """Exécute le moteur du notebook sur data_dir et renvoie, pour A et B :
    frais totaux (% du capital par an), turnover des jambes (x capital par an),
    composantes des frais, statistiques du moteur exact et exposition moyenne."""
    ns = executer_notebook(data_dir)
    out = {}
    for lab, c in (("A", ns["CA"]), ("B", ns["CB"])):
        d = ns["OUT"][(lab, ns["FIN_TC_BPS"])]
        t = ns["OUT"][(lab, "turnover")]
        m = ns["fin_run"](c)["monthly"]
        out[lab] = {
            "frais": -d["(pour mémoire) Frais totaux"] * 100,
            "spread": -d["- Spread bid-ask"] * 100,
            "repo_40": -d[ns["K40"]] * 100,
            "repo_ester": -d["- Repo : part ESTER"] * 100,
            "couverture": -d["- Couverture (spread du future)"] * 100,
            "turnover": t["turnover des jambes (x capital / an, moteur exact)"],
            "facteur_moyen": t["réduction du risque : facteur moyen"],
            "stats": ns["fin_stats"](m),
            "mois": len(m),
        }
    return out


def _candidat(ns, cfg):
    ovl = None
    if cfg["ovl"] is not None:
        kind, p = cfg["ovl"]
        ovl = ns["Overlay"](kind, **p)
    return {"lv": cfg["lv"], "mo": cfg["mo"], "sc": cfg["sc"], "hd": cfg["hd"], "w": tuple(cfg["w"]), "ovl": ovl}

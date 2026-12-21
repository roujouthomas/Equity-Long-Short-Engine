"""Paramètres figés des stratégies A et B : ils ne doivent pas changer d'une exécution à l'autre.

Les valeurs de référence sont écrites en dur ci-dessous (fiche PDF, pages 2 à 4 et 8-9)
et comparées à ce que définit le notebook long_short_engine_v3.ipynb. Le notebook est
lu de façon statique (module ast) : le test n'exécute rien et ne demande ni numpy ni
pandas, il tourne donc aussi en CI.

Si un de ces tests échoue, un paramètre de A ou de B a été modifié : les chiffres de la
fiche ne sont plus valables. Corrigez le notebook ou refaites la fiche, mais ne
changez pas la référence ci-dessous sans relecture.
"""

import ast
import unittest

import long_short_reference as ref

# Cellule de paramètres du notebook (section 1), valeurs qui déterminent A et B.
# Unités : bps = points de base ; fractions en décimal (0.10 = 10 %).
PARAMETRES_FIGES = {
    # portefeuille (fiche p. 3 et p. 9 : 20 longs, 20 shorts, jambes à 100 %)
    "N_LONG": 20,
    "N_SHORT": 20,
    "LONG_EXPOSURE": 1.0,
    "SHORT_EXPOSURE": 1.0,
    "START_DATE": "2010-01-01",
    "MIN_UNIVERSE": 100,
    "EXEC_LAG_BD": 0,
    # fenêtres et standardisation des variables
    "VOL_SHORT_DAYS": 30,
    "VOL_LONG_DAYS": 252,
    "MOM_SHORT_DAYS": 15,
    "MOM_LONG_DAYS": 63,
    "MOM_SKIP_DAYS": 0,
    "MIN_OBS_FRAC": 0.8,
    "ANNUALIZATION": 252,
    "WINSOR_Q": (0.01, 0.99),
    "RESTANDARDIZE_PILLARS": True,
    "BETA_WINDOW": 252,
    "BETA_SHRINK": 1 / 3,
    # dividendes et données
    "DIV_YIELD_REPRICE": True,
    "MAX_METRIC_AGE_DAYS": 135,
    "TTM_WARMUP_DAYS": 364,
    "DIVIDEND_MODE": "carry",
    "CONVERT_TO_EUR": False,
    "MAX_ABS_STOCK_RET": None,
    # nettoyage des prix
    "CLEAN_PRICES": True,
    "UNIT_FACTOR": 100.0,
    "UNIT_TOL": 2.5,
    "SPIKE_MOVE": 1.5,
    "SPIKE_OBS": 7,
    "SPIKE_REVERT": 0.25,
    # coûts (fiche p. 9 : ESTER + 40 bps, spread 4 bps, future 1 bp, dividende de l'indice 3,5 %,
    # ajouté seulement si la série de l'indice est en prix)
    "REPO_BPS": 40.0,
    "REPO_ADD_RF": True,
    "FIN_TC_BPS": 4.0,
    "FIN_TC_LOW_BPS": 3.0,
    "HEDGE_TC_BPS": 1.0,
    "BENCH_DIV_YIELD": 0.035,
    # couverture par l'indice (fiche p. 9 : calibration bornée entre 0,5 et 2, égale à 1 les 36 premiers mois)
    "HEDGE_WINDOW": 252,
    "HEDGE_H": "auto",
    "HEDGE_SHRINK": "auto",
    "HEDGE_CALIB": True,
    "HEDGE_CALIB_MIN": 36,
    "KAPPA_BOUNDS": (0.5, 2.0),
    # règles de choix (fiche p. 9 : bêta dans ±0,10, drawdown au-dessus de −20 %, poids de 10 % à 50 % par pas de 5)
    "BETA_TOL": 0.10,
    "DD_TARGET": -0.20,
    "FIN_STEP": 0.05,
    "FIN_MIN_W": 0.10,
    "FIN_MAX_W": 0.50,
    "FIN_CAP": 0.10,
    "FIN_HOLDS": (0, 3),
    "FIN_SCHEMES": ("equal", "invvol"),
    "WF_MIN_MONTHS": 60,
    "FIN_CAPITAL_EUR": 100e6,
}

# Stratégies retenues (fiche p. 2-3 pour A, p. 4 pour B).
# Grille du 21 décembre 2026 (indice maison, plafond short, coupe-circuit) : A = coupe-circuit 4 % ; B = vol cible 10 % + coupe-circuit 4 %.
CONFIG_A_REFERENCE = {"lv": "bêta", "mo": "12-1 & retour 1m", "sc": "invvol", "hd": 0, "w": (0.25, 0.30, 0.45), "scap": 0.10,
                      "ovl": ("none", {"cb": 0.04})}
CONFIG_B_REFERENCE = dict(CONFIG_A_REFERENCE, ovl=("vol", {"target": 0.10, "cb": 0.04}))
# Définition des critères choisis (section 11 du notebook ; fiche p. 2) :
# pilier faible risque = bêta 1 an ; momentum = 12 mois hors dernier mois, corrigé de 0,5 fois le dernier mois.
VARIANTE_VOL_A_B = {"beta_1y": 1.0}
VARIANTE_MOMENTUM_A_B = {"mom_12_1": 1.0, "mom_1m": -0.5}
# Règle de réduction du risque de B (fiche p. 4) : f = min(1 ; 6 % / vol des 12 derniers mois), borné à 0,25.
OVERLAY_DEFAUTS = {"fmin": 0.25, "lookback": 12, "min_obs": 6}


def _dict_cle(noeud_dict, cle):
    for k, v in zip(noeud_dict.keys, noeud_dict.values):
        if isinstance(k, ast.Constant) and k.value == cle:
            return ast.literal_eval(v)
    raise KeyError(cle)


def _premiere_affectation(src, nom):
    for node in ast.walk(ast.parse(src)):
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == nom for t in node.targets):
            return node.value
    raise KeyError(nom)


class ParametresFiges(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.codes = ref.cellules_code()
        cls.params = ref.parametres_notebook()

    def test_cellule_de_parametres(self):
        for nom, attendu in PARAMETRES_FIGES.items():
            with self.subTest(parametre=nom):
                self.assertIn(nom, self.params, f"{nom} n'est plus défini dans la cellule de paramètres du notebook")
                obtenu = self.params[nom]
                if isinstance(attendu, float):
                    self.assertAlmostEqual(obtenu, attendu, places=12, msg=f"{nom} = {obtenu!r} dans le notebook, référence figée = {attendu!r}")
                else:
                    self.assertEqual(obtenu, attendu, f"{nom} = {obtenu!r} dans le notebook, référence figée = {attendu!r}")

    def test_lecture_reproductible(self):
        # deux lectures successives du notebook donnent les mêmes paramètres
        self.assertEqual(ref.parametres_notebook(), self.params)

    def test_configurations_a_et_b_du_helper(self):
        # le helper qui relance le moteur (frais, turnover) utilise bien les configurations de la fiche
        self.assertEqual(ref.CONFIG_A, CONFIG_A_REFERENCE)
        self.assertEqual(ref.CONFIG_B, CONFIG_B_REFERENCE)

    def test_poids_dans_la_grille(self):
        # 25 % / 30 % / 45 % : multiples du pas, entre les bornes, somme 100 %
        w = CONFIG_A_REFERENCE["w"]
        self.assertAlmostEqual(sum(w), 1.0, places=12)
        for x in w:
            self.assertTrue(PARAMETRES_FIGES["FIN_MIN_W"] - 1e-12 <= x <= PARAMETRES_FIGES["FIN_MAX_W"] + 1e-12, f"poids {x} hors de la grille")
            self.assertAlmostEqual(x / PARAMETRES_FIGES["FIN_STEP"], round(x / PARAMETRES_FIGES["FIN_STEP"]), places=9)
        self.assertIn(CONFIG_A_REFERENCE["hd"], PARAMETRES_FIGES["FIN_HOLDS"])
        self.assertIn(CONFIG_A_REFERENCE["sc"], PARAMETRES_FIGES["FIN_SCHEMES"])

    def test_definition_des_criteres(self):
        src = self.codes[11]  # section 11 : variantes de vol et de momentum
        lv = _premiere_affectation(src, "LOWVOL_VARIANTS")
        mo = _premiere_affectation(src, "MOM_VARIANTS")
        self.assertEqual(_dict_cle(lv, CONFIG_A_REFERENCE["lv"]), VARIANTE_VOL_A_B, "définition de la vol « bêta » modifiée (section 11)")
        self.assertEqual(_dict_cle(mo, CONFIG_A_REFERENCE["mo"]), VARIANTE_MOMENTUM_A_B, "définition du momentum « 12-1 & retour 1m » modifiée (section 11)")

    def test_regle_de_reduction_du_risque_de_b(self):
        # la vol cible de 6 % fait partie des règles proposées (section 24)
        ovls = _premiere_affectation(self.codes[24], "OVLS")
        regles = set()
        for c in ovls.elts:
            if isinstance(c, ast.Call):
                kind = ast.literal_eval(c.args[0])
                kw = tuple(sorted((k.arg, ast.literal_eval(k.value)) for k in c.keywords))
                regles.add((kind, kw))
        self.assertIn(("vol", (("target", 0.06),)), regles, "la règle « vol cible 6 % » de B n'est plus proposée (section 24)")
        # valeurs par défaut de la classe Overlay (section 22) : plancher 0,25, 12 mois, 6 observations minimum
        defauts = {}
        for node in ast.walk(ast.parse(self.codes[22])):
            if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "get"
                    and isinstance(node.func.value, ast.Name) and node.func.value.id == "p" and len(node.args) == 2):
                defauts[ast.literal_eval(node.args[0])] = ast.literal_eval(node.args[1])
        for k, v in OVERLAY_DEFAUTS.items():
            self.assertEqual(defauts.get(k), v, f"Overlay : valeur par défaut de {k} = {defauts.get(k)!r}, référence figée = {v!r} (fiche p. 4)")


if __name__ == "__main__":
    unittest.main()

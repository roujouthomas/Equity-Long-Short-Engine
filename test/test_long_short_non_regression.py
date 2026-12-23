"""Non-régression des chiffres des stratégies A et B (long/short bêta-neutre STOXX 600).

Trois groupes de tests :
1. PerformanceRetsV3 (A et B en service) : Sharpe, rendement, volatilité, max drawdown, bêta, pire mois,
   valeur finale, recalculés depuis resultats/rets_v3.csv (bibliothèque standard
   seulement) et comparés aux chiffres de référence du moteur.
2. FraisTurnoverDonneesReelles (A et B du notebook, A_V3 et B_V3) : frais totaux et turnover, recalculés en relançant le
   moteur quotidien exact du notebook sur les CSV réels ; saute proprement si numpy,
   pandas ou les CSV réels au format du moteur sont absents.
3. MoteurDonneesSynthetiques (A et B du notebook) : le même calcul de frais et de turnover sur les données
   synthétiques du dépôt, comparé à un instantané du moteur ; saute sans numpy/pandas.

Unités : rendements mensuels en décimal (rets_v3.csv) ; rendement, volatilité et max
drawdown annualisés en décimal ; frais en % du capital par an ; turnover en multiple
du capital par an. Provenance : données Yahoo Finance extraites le 9 décembre 2026.
"""

import gzip
import importlib.util
import os
import shutil
import tarfile
import tempfile
import unittest
from pathlib import Path

import long_short_reference as ref

# --- Tolérances (justification) ---------------------------------------------------
# La fiche imprime ses chiffres arrondis : rendement, volatilité et max drawdown à
# 0,1 point de % près (18,5 %), le bêta à 0,01 près, les frais à 0,01 % près, le
# turnover à 0,1 près. Un recalcul juste peut donc s'écarter du chiffre imprimé
# d'une demi-unité du dernier chiffre affiché. On ajoute une petite marge pour
# l'arrondi de rets_v3.csv, dont les rendements mensuels sont écrits à 5 décimales
# (erreur <= 5e-6 par mois, soit moins de 1e-4 sur un chiffre annualisé).
MARGE_CSV = 1e-4
TOL = {
    "sharpe": 0.0005 + 0.0005,  # Sharpe de référence à 3 décimales (1,032 ; 1,069)
    "ret": 0.0005 + MARGE_CSV,  # 18,5 % : demi-unité de 0,1 point de %
    "vol": 0.0005 + MARGE_CSV,
    "maxdd": 0.0005 + MARGE_CSV,
    "beta": 0.005 + MARGE_CSV,  # −0,05 : demi-unité de 0,01
}
TOL_SHARPE_INDICE = 0.005 + MARGE_CSV  # Sharpe du STOXX 600 imprimé à 2 décimales (0,61)
TOL_PIRE_MOIS = 0.0005 + 5e-6  # −24,45 % : demi-unité de 0,1 point, plus l'arrondi d'un seul mois du CSV
TOL_VALEUR_FINALE = 0.5 + 0.5  # base 100, affichée à l'unité sur le graphique de la page 2 ; marge CSV ~0,5
TOL_EXPOSITION = 0.005  # 44 % : demi-unité de 1 point de %
TOL_RF = 0.00005  # 0,61 %/an : demi-unité de 0,01 point de %
TOL_FRAIS = 0.005  # 2,23 % du capital par an : demi-unité de 0,01 point
TOL_TURNOVER = 0.05  # 29,4 x capital par an : demi-unité de 0,1

LIBELLES = {
    "sharpe": "Sharpe (excès sur ESTER, annualisé)",
    "ret": "rendement annuel composé (décimal)",
    "vol": "volatilité annuelle de l'excès (décimal)",
    "maxdd": "max drawdown (décimal)",
    "beta": "bêta réalisé contre l'indice maison",
}
PAGE = {"A": "page 1 et page 3", "B": "page 1 et page 5", "STOXX600": "page 1", "STOXX600_PRIX": "page 1"}

# IPython : la cellule 1 du notebook importe IPython.display ; sans lui, le moteur plante au lieu d'être sauté.
NUMPY_PANDAS = all(importlib.util.find_spec(m) is not None for m in ("numpy", "pandas", "matplotlib", "IPython"))
MSG_NUMPY = (
    "numpy, pandas, matplotlib ou IPython absents : le moteur du notebook ne peut pas tourner "
    "(versions figées dans backend/requirements.txt ; pip install -r backend/requirements.txt)"
)


@unittest.skipUnless(ref.RETS_V3.is_file(), f"{ref.RETS_V3} absent : rendements mensuels de A et B introuvables")
class PerformanceRetsV3(unittest.TestCase):
    """Chiffres de référence recalculés depuis rets_v3.csv (rendements mensuels du moteur exact)."""

    @classmethod
    def setUpClass(cls):
        cls.cols = ref.lire_rets_v3()
        cls.stats = {k: ref.stats(cls.cols[k], cls.cols["RF"], cls.cols["BENCH"]) for k in ("A", "B", "STOXX600", "STOXX600_PRIX")}

    def msg(self, strat, cle, obtenu, attendu, tol, page=None):
        return (
            f"{strat} : {LIBELLES.get(cle, cle)} recalculé = {obtenu:.6f}, référence = {attendu} "
            f"(équivalent {page or PAGE[strat]} de la fiche), tolérance ±{tol:g}. "
            f"Source : resultats/rets_v3.csv, rendements mensuels en décimal, {ref.PROVENANCE}."
        )

    def test_periode(self):
        dates = self.cols["date"]
        attendu = ref.FICHE_PERIODE
        self.assertEqual(
            (len(dates), dates[0], dates[-1]),
            (attendu["mois"], attendu["debut"], attendu["fin"]),
            "rets_v3.csv doit couvrir 2011-01 -> 2026-11, 191 mois (fiche page 8)",
        )

    def test_strategies_a_et_b(self):
        for strat in ("A", "B"):
            for cle, attendu in ref.REFERENCE_PERF[strat].items():
                with self.subTest(strategie=strat, statistique=cle):
                    obtenu = self.stats[strat][cle]
                    self.assertAlmostEqual(obtenu, attendu, delta=TOL[cle], msg=self.msg(strat, cle, obtenu, attendu, TOL[cle]))

    def test_indice_stoxx600(self):
        # contrôle de la série d'indice (STOXX600 = ETF dividendes réinvestis) et du taux sans risque
        for cle, attendu in ref.REFERENCE_PERF["STOXX600"].items():
            tol = TOL_SHARPE_INDICE if cle == "sharpe" else TOL[cle]
            with self.subTest(statistique=cle):
                obtenu = self.stats["STOXX600"][cle]
                self.assertAlmostEqual(obtenu, attendu, delta=tol, msg=self.msg("STOXX600", cle, obtenu, attendu, tol))

    def test_pire_mois(self):
        for strat, attendu in ref.REFERENCE_PIRE_MOIS.items():
            with self.subTest(strategie=strat):
                obtenu = self.stats[strat]["pire_mois"]
                page = "page 3" if strat == "A" else "page 5"
                self.assertAlmostEqual(
                    obtenu, attendu, delta=TOL_PIRE_MOIS,
                    msg=self.msg(strat, "pire mois (rendement mensuel, décimal)", obtenu, attendu, TOL_PIRE_MOIS, page),
                )

    def test_valeur_finale_base_100(self):
        for strat, attendu in ref.REFERENCE_VALEUR_FINALE.items():
            with self.subTest(strategie=strat):
                obtenu = self.stats[strat]["valeur_finale"]
                self.assertAlmostEqual(
                    obtenu, attendu, delta=TOL_VALEUR_FINALE,
                    msg=self.msg(strat, "valeur finale, base 100", obtenu, attendu, TOL_VALEUR_FINALE, "page 2 (graphique)"),
                )

    def test_exposition_moyenne_b_et_taux_sans_risque(self):
        f = self.cols["B_f"]
        expo = sum(f) / len(f)
        self.assertAlmostEqual(
            expo, ref.REFERENCE_EXPOSITION_MOYENNE["B"], delta=TOL_EXPOSITION,
            msg=self.msg("B", "exposition moyenne (facteur f de la vol cible, fraction du capital)", expo,
                         ref.REFERENCE_EXPOSITION_MOYENNE["B"], TOL_EXPOSITION, "page 4 et page 5"),
        )
        # vol cible : f ≥ 0,25
        self.assertTrue(all(0.25 - 1e-9 <= x <= 1 + 1e-9 for x in f), "facteur f de B hors de [0,25 ; 1]")
        self.assertEqual(set(self.cols["A_f"]), {1.0}, "A n'a pas de réduction du risque")
        rf = sum(self.cols["RF"]) / len(self.cols["RF"]) * 12
        self.assertAlmostEqual(
            rf, ref.FICHE_RF_MOYEN, delta=TOL_RF,
            msg=self.msg("RF", "taux sans risque moyen (décimal par an)", rf, ref.FICHE_RF_MOYEN, TOL_RF, "page 5"),
        )


def _dossier_donnees_reelles():
    """Dossier des CSV réels au format d'entrée du moteur, ou None."""
    candidats = []
    if os.environ.get(ref.ENV_DONNEES_MOTEUR):
        candidats.append(Path(os.environ[ref.ENV_DONNEES_MOTEUR]))
    candidats.append(ref.ROOT / "data" / "local" / "stoxx600_moteur")
    for d in candidats:
        if d.is_dir() and all(any(d.glob(f"*{s}*.csv")) for s in ("prices_close", "metrics_quarterly", "risk_free")):
            return d
    return None


def _decompresser_donnees_versionnees():
    """Décompresse les CSV versionnés (long_short_stoxx600/data/stoxx600_extraction/*.csv.gz, PR #5)
    dans un dossier temporaire, au format lu par le notebook. Renvoie (dossier temporaire, dossier) ou (None, None)."""
    source = ref.PROJET / "data" / "stoxx600_extraction"
    fichiers = sorted(source.glob("*.csv.gz"))
    if not all((source / f"{s}.csv.gz").is_file() for s in ("prices_close", "metrics_quarterly", "risk_free")):
        return None, None
    tmp = tempfile.mkdtemp(prefix="ls_reel_")
    for f in fichiers:
        with gzip.open(f, "rb") as src, open(Path(tmp) / f.name[: -len(".gz")], "wb") as dst:
            shutil.copyfileobj(src, dst)
    return tmp, Path(tmp)


MSG_DONNEES_REELLES = (
    "données réelles au format du moteur absentes : placez prices_close.csv (colonnes STOXX600 et RF_INDEX), "
    "metrics_quarterly.csv et risk_free.csv dans data/local/stoxx600_moteur/ ou indiquez leur dossier dans "
    f"{ref.ENV_DONNEES_MOTEUR}. Les fichiers de long_short_stoxx600/data/stoxx600_extraction/ sont à ce format "
    "mais compressés en gzip : les décompresser (gunzip -k) dans ce dossier puis y faire pointer la variable."
)


@unittest.skipUnless(NUMPY_PANDAS, MSG_NUMPY)
class FraisTurnoverDonneesReelles(unittest.TestCase):
    """Frais totaux (page 5) et turnover des jambes (pages 1 et 6), moteur exact sur les données réelles."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = None
        cls.dossier = _dossier_donnees_reelles()
        if cls.dossier is None:
            cls.tmp, cls.dossier = _decompresser_donnees_versionnees()
        if cls.dossier is None:
            raise unittest.SkipTest(MSG_DONNEES_REELLES)
        try:
            cls.res = ref.frais_et_turnover(cls.dossier)
        except BaseException:
            cls.tearDownClass()
            raise

    @classmethod
    def tearDownClass(cls):
        if cls.tmp:
            shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_frais_totaux(self):
        for strat, attendu in ref.FICHE_FRAIS.items():
            with self.subTest(strategie=strat):
                obtenu = float(self.res[strat]["frais"])
                self.assertAlmostEqual(
                    obtenu, attendu, delta=TOL_FRAIS,
                    msg=f"{strat} : frais totaux recalculés = {obtenu:.4f} % du capital par an, fiche = {attendu} "
                        f"(page 5), tolérance ±{TOL_FRAIS}. Données : {self.dossier}, {ref.PROVENANCE}.",
                )

    def test_turnover(self):
        for strat, attendu in ref.FICHE_TURNOVER.items():
            with self.subTest(strategie=strat):
                obtenu = float(self.res[strat]["turnover"])
                self.assertAlmostEqual(
                    obtenu, attendu, delta=TOL_TURNOVER,
                    msg=f"{strat} : turnover des jambes recalculé = {obtenu:.3f} x capital par an, fiche = {attendu} "
                        f"(pages 1 et 6), tolérance ±{TOL_TURNOVER}. Données : {self.dossier}, {ref.PROVENANCE}.",
                )

    def test_moteur_reproduit_la_reference(self):
        for strat in ("A", "B"):
            for cle, attendu in ref.REFERENCE_PERF_V3[strat].items():
                with self.subTest(strategie=strat, statistique=cle):
                    obtenu = float(self.res[strat]["stats"][cle])
                    self.assertAlmostEqual(
                        obtenu, attendu, delta=TOL[cle],
                        msg=f"{strat} : {LIBELLES[cle]} du moteur = {obtenu:.6f}, référence = {attendu} ({PAGE[strat]}), "
                            f"tolérance ±{TOL[cle]:g}. Données : {self.dossier}.",
                    )


# Instantané du moteur sur les données synthétiques (tests/testdata_synthetique.tar.gz),
# pris le 21 décembre 2026 avec CONFIG_A et CONFIG_B (coupe-circuit 4 %, vol cible 10 % pour B, indice maison). Ces chiffres
# ne viennent pas de la fiche : ils servent à détecter tout changement du calcul des
# frais et du turnover quand les données réelles ne sont pas là. Frais et composantes
# en % du capital par an, turnover en multiple du capital par an.
INSTANTANE_SYNTHETIQUE = {
    "A": {"frais": 2.355400, "spread": 1.166304, "repo_40": 0.372683, "repo_ester": 0.811380,
          "couverture": 0.005033, "turnover": 29.157594, "facteur_moyen": 0.929319},
    "B": {"frais": 2.130164, "spread": 1.038145, "repo_40": 0.331829, "repo_ester": 0.755536,
          "couverture": 0.004654, "turnover": 25.953629, "facteur_moyen": 0.827309},
}
# Le calcul est déterministe ; la tolérance absorbe seulement les écarts d'arrondi
# flottant entre versions de numpy/pandas et l'arrondi à 6 décimales de l'instantané.
# Elle reste 100 fois plus fine que la précision affichée dans la fiche (0,01).
TOL_INSTANTANE = 1e-4


@unittest.skipUnless(NUMPY_PANDAS, MSG_NUMPY)
@unittest.skipUnless(ref.DONNEES_SYNTHETIQUES.is_file(), f"{ref.DONNEES_SYNTHETIQUES} absent")
class MoteurDonneesSynthetiques(unittest.TestCase):
    """Frais et turnover de A et B sur données synthétiques : identités comptables et instantané."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="ls_synth_")
        cls.res = ref.frais_et_turnover(_donnees_synthetiques(cls.tmp))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_frais_somme_des_composantes(self):
        for strat in ("A", "B"):
            r = self.res[strat]
            somme = r["spread"] + r["repo_40"] + r["repo_ester"] + r["couverture"]
            self.assertAlmostEqual(
                r["frais"], somme, places=9,
                msg=f"{strat} : frais totaux ({r['frais']:.6f} % du capital par an) différents de spread + repo "
                    f"(40 bps et ESTER) + couverture ({somme:.6f}), tableau page 5 de la fiche",
            )

    def test_repo_40_bps_sur_notionnel_short(self):
        # A est 100 % short (fiche page 6) : la part 40 bps du repo vaut 0,40 % du capital par an ;
        # B est réduit par le facteur f : 0,40 % x exposition moyenne, aux rognages quotidiens près.
        for strat in ("A", "B"):
            r = self.res[strat]
            attendu = 0.40 * r["facteur_moyen"]
            self.assertAlmostEqual(
                r["repo_40"], attendu, delta=0.02,
                msg=f"{strat} : repo, part 40 bps = {r['repo_40']:.4f} % du capital par an, attendu ~{attendu:.4f}",
            )

    def test_b_a_moins_de_frais_et_de_turnover_que_a(self):
        self.assertLess(self.res["B"]["frais"], self.res["A"]["frais"], "B (réduit par la vol cible) doit coûter moins que A")
        self.assertLess(self.res["B"]["turnover"], self.res["A"]["turnover"], "B doit tourner moins que A")
        # A n'a qu'un coupe-circuit (exposition ÷ 2 après un mois sous −4 %) : facteur moyen proche de 1.
        self.assertLessEqual(self.res["A"]["facteur_moyen"], 1.0)
        self.assertGreater(self.res["A"]["facteur_moyen"], self.res["B"]["facteur_moyen"], "B ajoute une vol cible")

    def test_instantane(self):
        for strat, attendu in INSTANTANE_SYNTHETIQUE.items():
            for cle, v in attendu.items():
                with self.subTest(strategie=strat, grandeur=cle):
                    obtenu = float(self.res[strat][cle])
                    self.assertAlmostEqual(
                        obtenu, v, delta=TOL_INSTANTANE,
                        msg=f"{strat} : {cle} = {obtenu:.6f} sur données synthétiques, instantané = {v} "
                            f"(% du capital par an ou x capital par an), tolérance ±{TOL_INSTANTANE}. "
                            "Le moteur des sections 21 à 26 a changé.",
                    )


def _donnees_synthetiques(dossier):
    with tarfile.open(ref.DONNEES_SYNTHETIQUES) as tar:
        if hasattr(tarfile, "data_filter"):  # Python >= 3.12 (et correctifs 3.9-3.11)
            tar.extractall(dossier, filter="data")
        else:
            tar.extractall(dossier)
    return Path(dossier) / "testdata"


@unittest.skipUnless(NUMPY_PANDAS, MSG_NUMPY)
@unittest.skipUnless(ref.DONNEES_SYNTHETIQUES.is_file(), f"{ref.DONNEES_SYNTHETIQUES} absent")
class DividendeDeLIndice(unittest.TestCase):
    """Le dividende de l'indice entre une seule fois dans le rendement du future de couverture."""

    def verifie(self, avec_etf, dividende_annuel):
        with tempfile.TemporaryDirectory(prefix="ls_div_") as tmp:
            dossier = _donnees_synthetiques(tmp)
            if not avec_etf:
                (dossier / "benchmark_monthly.csv").unlink()
            ns = ref.executer_notebook(dossier)
        # HUNIT : P&L du future, sur la série du STOXX 600 (HOLD["hedge"]) ; HOLD["bench"] est l'indice maison.
        ecart = ns["HUNIT"] - (ns["HOLD"]["hedge"].fillna(0.0).values - ns["HOLD_RF"])
        for x in ecart:
            self.assertAlmostEqual(float(x), dividende_annuel / 12, places=12)

    def test_serie_dividendes_reinvestis_sans_ajout(self):
        self.verifie(avec_etf=True, dividende_annuel=0.0)

    def test_indice_de_prix_avec_dividende_ajoute(self):
        self.verifie(avec_etf=False, dividende_annuel=0.035)


if __name__ == "__main__":
    unittest.main()

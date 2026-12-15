"""Non-régression du module moteur long_short_stoxx600/engine/ (issue #7).

1. ModuleReproduitLaFiche : le module, lancé sur les données versionnées
   (long_short_stoxx600/data/stoxx600_extraction/*.csv.gz), retrouve les chiffres de la fiche
   (statistiques, frais, turnover, pire mois, valeur finale, exposition de B) avec les mêmes
   tolérances que test_long_short_non_regression.py, et les rendements de resultats/rets_v3.csv.
2. Attribution : long + short + couverture + taux sans risque − repo − frais = rendement, à 1e-9
   près chaque mois ; contributions par titre cohérentes avec les jambes.
3. ModuleIdentiqueAuNotebook : mêmes colonnes mensuelles que le notebook exécuté (fin_run,
   §22), au bit près, sur les données réelles (devise locale et euros) et synthétiques.
4. ModuleDonneesSynthetiques : frais et turnover égaux à l'instantané du notebook.
5. CleDeCandidat : clés de A et B, clés hors grille refusées.

Unités : rendements mensuels en décimal ; rendement, vol et max drawdown annualisés en décimal ;
frais en % du capital par an ; turnover en multiple du capital par an.
Provenance : données Yahoo Finance extraites le 9 décembre 2026, moteur long_short_engine_v3.ipynb.
Exige numpy et pandas (issue #15) ; la comparaison au notebook exige aussi matplotlib et IPython.
"""

import importlib.util
import shutil
import tarfile
import tempfile
import unittest
from pathlib import Path

import long_short_reference as ref
import test_long_short_non_regression as nr

NUMPY_PANDAS = all(importlib.util.find_spec(m) is not None for m in ("numpy", "pandas"))
NOTEBOOK_OK = NUMPY_PANDAS and all(importlib.util.find_spec(m) is not None for m in ("matplotlib", "IPython"))
MSG_NUMPY = "numpy ou pandas absents : le module moteur ne peut pas tourner (décision en cours, issue #15)"
MSG_NOTEBOOK = "matplotlib ou IPython absents : le notebook ne peut pas être exécuté pour comparaison"

DONNEES = ref.PROJET / "data" / "stoxx600_extraction"
DONNEES_OK = all((DONNEES / f"{s}.csv.gz").is_file() for s in ("prices_close", "metrics_quarterly", "risk_free", "universe", "benchmark_monthly"))
MSG_DONNEES = f"{DONNEES} incomplet : CSV d'entrée du moteur absents"

if NUMPY_PANDAS:
    import numpy as np

    from long_short_stoxx600.engine import A, B, EngineConfig, load_engine, parse_key, run, summary

# Colonnes mensuelles du notebook (fin_engine, §22) que le module doit reproduire au bit près.
COLONNES_NOTEBOOK = ("long_pnl", "short_pnl", "repo", "tc", "hedge", "hedge_tc", "ret_total", "ret_excess", "rf", "bench",
                     "traded", "trimmed", "f", "beta_hedge", "n_long", "n_short", "long_exp", "short_exp")
# Arrondi de rets_v3.csv (5 décimales) : écart maximal admis entre le module et le fichier.
TOL_RETS_V3 = 5e-6 + 1e-12
TOL_ATTRIBUTION = 1e-9

# Moteur en euros (convert_to_eur=True, issue #17), sur les données versionnées. Instantané pris le
# 15 décembre 2026 avec ce module, dividende de l'indice corrigé (issue #18), identique au bit près au notebook réglé sur CONVERT_TO_EUR = True
# (voir ModuleIdentiqueAuNotebook). Ces chiffres ne sont pas ceux de la fiche, qui est en devise locale.
INSTANTANE_EUR = {
    "A": {"sharpe": 0.95345, "ret": 0.172736, "vol": 0.178796, "maxdd": -0.293036, "beta": -0.027058, "frais": 2.228126, "turnover": 29.427017},
    "B": {"sharpe": 0.971012, "ret": 0.081252, "vol": 0.077488, "maxdd": -0.136708, "beta": -0.003453, "frais": 0.949481, "turnover": 12.752182},
}


def _extraire_synthetique():
    tmp = tempfile.mkdtemp(prefix="ls_synth_")
    with tarfile.open(ref.DONNEES_SYNTHETIQUES) as tar:
        if hasattr(tarfile, "data_filter"):
            tar.extractall(tmp, filter="data")
        else:
            tar.extractall(tmp)
    return tmp, Path(tmp) / "testdata"


@unittest.skipUnless(NUMPY_PANDAS, MSG_NUMPY)
@unittest.skipUnless(DONNEES_OK, MSG_DONNEES)
class ModuleReproduitLaFiche(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.eng = load_engine()
        cls.res = {lab: summary(cls.eng, c) for lab, c in (("A", A), ("B", B))}

    def test_periode(self):
        m = self.res["A"]["result"].monthly
        attendu = ref.FICHE_PERIODE
        self.assertEqual((len(m), m.index[0].strftime("%Y-%m"), m.index[-1].strftime("%Y-%m")),
                         (attendu["mois"], attendu["debut"], attendu["fin"]), "période de la fiche (page 8) : 2011-01 -> 2026-11, 191 mois")

    def test_statistiques_a_et_b(self):
        for strat in ("A", "B"):
            for cle, attendu in ref.REFERENCE_PERF[strat].items():
                with self.subTest(strategie=strat, statistique=cle):
                    obtenu = float(self.res[strat]["stats"][cle])
                    self.assertAlmostEqual(
                        obtenu, attendu, delta=nr.TOL[cle],
                        msg=f"{strat} : {nr.LIBELLES[cle]} du module = {obtenu:.6f}, référence = {attendu} (équivalent {nr.PAGE[strat]} de "
                            f"{ref.FICHE}), tolérance ±{nr.TOL[cle]:g}. Données : {DONNEES}, {ref.PROVENANCE}.")

    def test_frais_et_turnover(self):
        for strat in ("A", "B"):
            with self.subTest(strategie=strat, grandeur="frais"):
                obtenu = self.res[strat]["costsPct"]["total"]
                self.assertAlmostEqual(obtenu, ref.FICHE_FRAIS[strat], delta=nr.TOL_FRAIS,
                                       msg=f"{strat} : frais totaux du module = {obtenu:.4f} % du capital par an, fiche = "
                                           f"{ref.FICHE_FRAIS[strat]} (page 5), tolérance ±{nr.TOL_FRAIS}")
            with self.subTest(strategie=strat, grandeur="turnover"):
                obtenu = self.res[strat]["turnover"]
                self.assertAlmostEqual(obtenu, ref.FICHE_TURNOVER[strat], delta=nr.TOL_TURNOVER,
                                       msg=f"{strat} : turnover du module = {obtenu:.3f} x capital par an, fiche = "
                                           f"{ref.FICHE_TURNOVER[strat]} (pages 1 et 6), tolérance ±{nr.TOL_TURNOVER}")

    def test_frais_somme_des_postes(self):
        for strat in ("A", "B"):
            c = self.res[strat]["costsPct"]
            self.assertAlmostEqual(c["total"], c["spread"] + c["repoMargin"] + c["repoEster"] + c["hedge"], places=12)

    def test_pire_mois_valeur_finale_exposition(self):
        for strat in ("A", "B"):
            r = self.res[strat]["result"].monthly["ret_total"].values
            with self.subTest(strategie=strat, grandeur="pire mois"):
                self.assertAlmostEqual(float(r.min()), ref.REFERENCE_PIRE_MOIS[strat], delta=nr.TOL_PIRE_MOIS)
            with self.subTest(strategie=strat, grandeur="valeur finale base 100"):
                self.assertAlmostEqual(float(100 * np.prod(1 + r)), ref.REFERENCE_VALEUR_FINALE[strat], delta=nr.TOL_VALEUR_FINALE)
        self.assertAlmostEqual(self.res["B"]["meanExposure"], ref.FICHE_EXPOSITION_MOYENNE_B, delta=nr.TOL_EXPOSITION,
                               msg="exposition moyenne de B (facteur de la vol cible), fiche pages 4 et 5")
        self.assertEqual(self.res["A"]["meanExposure"], 1.0, "A n'a pas de règle de risque (fiche page 3)")

    def test_rendements_de_rets_v3(self):
        cols = ref.lire_rets_v3()
        mA, mB = self.res["A"]["result"].monthly, self.res["B"]["result"].monthly
        self.assertEqual([d.strftime("%Y-%m") for d in mA.index], cols["date"])
        series = {"A": mA["ret_total"], "B": mB["ret_total"], "STOXX600": mA["bench"], "RF": mA["rf"], "B_f": mB["f"]}
        for nom, s in series.items():
            with self.subTest(colonne=nom):
                ecart = float(np.max(np.abs(s.values - np.array(cols[nom]))))
                self.assertLessEqual(ecart, TOL_RETS_V3, f"{nom} : écart max {ecart:.2e} avec resultats/rets_v3.csv (arrondi à 5 décimales)")

    def test_pire_mois_de_a_vient_d_abivax(self):
        # Garde-fou affiché par l'API (limits) : juillet 2025, un seul titre shorté.
        res = self.res["A"]["result"]
        m = res.monthly
        k = int(np.argmin(m["ret_total"].values))
        self.assertEqual(m.index[k].strftime("%Y-%m"), "2025-07")
        j = int(np.argmin(res.sim.contrib[k]))
        self.assertEqual(self.eng.market.tickers[j], "ABVX.PA")
        self.assertLess(res.sim.targets[k][j], 0, "Abivax est dans la jambe short")
        self.assertLess(res.sim.contrib[k][j], -0.20, "Abivax coûte plus de 20 % du capital à A en juillet 2025")

    def test_attribution_exacte(self):
        for strat, cand, kw in (("A", A, {}), ("B", B, {}), ("A, spread 10 bps", A, {"spread_bps": 10.0})):
            m = run(self.eng, cand, **kw).monthly
            somme = m.long_pnl + m.short_pnl + m.hedge + m.rf_pnl - m.repo - (m.tc_rebal + m.trim_cost + m.hedge_tc)
            ecart = float(np.max(np.abs(somme - m.ret_total)))
            with self.subTest(strategie=strat):
                self.assertLessEqual(ecart, TOL_ATTRIBUTION, f"{strat} : long + short + couverture + taux sans risque − repo − frais "
                                                             f"s'écarte du rendement de {ecart:.2e} (décimal du capital)")

    def test_contributions_par_titre(self):
        for strat in ("A", "B"):
            res = self.res[strat]["result"]
            m, c, t = res.monthly, res.sim.contrib, res.sim.targets
            longs = np.where(t > 0, c, 0.0).sum(axis=1); shorts = np.where(t < 0, c, 0.0).sum(axis=1)
            with self.subTest(strategie=strat):
                self.assertLess(float(np.max(np.abs(longs - m.long_pnl.values))), 1e-12)
                self.assertLess(float(np.max(np.abs(shorts - m.short_pnl.values))), 1e-12)
                self.assertTrue(((t > 0).sum(axis=1) == 20).all() and ((t < 0).sum(axis=1) == 20).all(), "20 longs et 20 shorts chaque mois")
                self.assertLessEqual(float(np.abs(t).max()), 0.10 + 1e-12, "plafond de 10 % par titre au rebalancement")

    def test_euros_instantane(self):
        eng = load_engine(cfg=EngineConfig(convert_to_eur=True))
        for strat, cand in (("A", A), ("B", B)):
            s = summary(eng, cand)
            obtenu = {**{k: float(s["stats"][k]) for k in ("sharpe", "ret", "vol", "maxdd", "beta")},
                      "frais": s["costsPct"]["total"], "turnover": s["turnover"]}
            for cle, v in INSTANTANE_EUR[strat].items():
                with self.subTest(strategie=strat, grandeur=cle):
                    self.assertAlmostEqual(obtenu[cle], v, delta=nr.TOL_INSTANTANE,
                                           msg=f"{strat} en euros : {cle} = {obtenu[cle]:.6f}, instantané = {v} (issue #17)")


@unittest.skipUnless(NOTEBOOK_OK, MSG_NOTEBOOK)
@unittest.skipUnless(DONNEES_OK, MSG_DONNEES)
class ModuleIdentiqueAuNotebook(unittest.TestCase):
    """Le module et le notebook exécuté donnent les mêmes colonnes mensuelles, au bit près."""

    def comparer(self, dossier, eur=False):
        ns = ref.executer_notebook(dossier, convertir_en_eur=eur, frais=False)
        eng = load_engine(dossier, EngineConfig(convert_to_eur=eur))
        self.assertEqual((eng.hedge.h, eng.hedge.s), (ns["HEDGE_H_"], ns["HEDGE_S_"]), "mesure du bêta de la couverture")
        for strat, c_nb, cand in (("A", ns["CA"], A), ("B", ns["CB"], B)):
            mn, mm = ns["fin_run"](c_nb)["monthly"], run(eng, cand).monthly
            with self.subTest(donnees=str(dossier), eur=eur, strategie=strat):
                self.assertTrue((mn.index == mm.index).all())
                for col in COLONNES_NOTEBOOK:
                    np.testing.assert_array_equal(mm[col].values.astype(float), mn[col].values.astype(float),
                                                  err_msg=f"{strat}, colonne {col} : le module s'écarte du notebook (§22)")

    def test_donnees_reelles_devise_locale_et_euros(self):
        tmp, dossier = nr._decompresser_donnees_versionnees()
        try:
            self.comparer(dossier, eur=False)
            self.comparer(dossier, eur=True)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    @unittest.skipUnless(ref.DONNEES_SYNTHETIQUES.is_file(), f"{ref.DONNEES_SYNTHETIQUES} absent")
    def test_donnees_synthetiques(self):
        tmp, dossier = _extraire_synthetique()
        try:
            self.comparer(dossier)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(NUMPY_PANDAS, MSG_NUMPY)
@unittest.skipUnless(ref.DONNEES_SYNTHETIQUES.is_file(), f"{ref.DONNEES_SYNTHETIQUES} absent")
class ModuleDonneesSynthetiques(unittest.TestCase):
    """Sans matplotlib ni IPython : frais et turnover du module = instantané du notebook (test_long_short_non_regression)."""

    def test_instantane_du_notebook(self):
        tmp, dossier = _extraire_synthetique()
        try:
            eng = load_engine(dossier)
            for strat, cand in (("A", A), ("B", B)):
                s = summary(eng, cand)
                c = s["costsPct"]
                obtenu = {"frais": c["total"], "spread": c["spread"], "repo_40": c["repoMargin"], "repo_ester": c["repoEster"],
                          "couverture": c["hedge"], "turnover": s["turnover"], "facteur_moyen": s["meanExposure"]}
                for cle, v in nr.INSTANTANE_SYNTHETIQUE[strat].items():
                    with self.subTest(strategie=strat, grandeur=cle):
                        self.assertAlmostEqual(obtenu[cle], v, delta=nr.TOL_INSTANTANE)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(NUMPY_PANDAS, MSG_NUMPY)
@unittest.skipUnless(ref.DONNEES_SYNTHETIQUES.is_file(), f"{ref.DONNEES_SYNTHETIQUES} absent")
class CouvertureSansDoubleComptage(unittest.TestCase):
    """Issue #18 : avec l'ETF dividendes réinvestis, la couverture n'ajoute pas les 3,5 %/an de dividende."""

    def test_dividende_ajoute_seulement_a_un_indice_de_prix(self):
        tmp, dossier = _extraire_synthetique()
        try:
            eng = load_engine(dossier)
            self.assertIn("dividendes réinvestis", eng.market.bench_name)
            self.assertEqual(eng.hedge.index_div_yield, 0.0)
            # P&L du future par mois = indice − taux sans risque, sans dividende
            np.testing.assert_allclose(eng.hedge.hunit, eng.market.bench - eng.market.hold_rf, atol=1e-15)
            # indice de prix (pas de benchmark_monthly) : le dividende de la config s'ajoute, 3,5 %/an
            avec = load_engine(dossier, index_div_yield=0.035)
            np.testing.assert_allclose(avec.hedge.hunit - eng.hedge.hunit, 0.035 / 12, atol=1e-15)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_double_comptage_gonfle_la_performance(self):
        tmp, dossier = _extraire_synthetique()
        try:
            sans = summary(load_engine(dossier), A)["stats"]["ret"]
            avec = summary(load_engine(dossier, index_div_yield=0.035), A)["stats"]["ret"]
            self.assertGreater(avec, sans)  # la couverture est en moyenne acheteuse de l'indice
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(NUMPY_PANDAS, MSG_NUMPY)
class CleDeCandidat(unittest.TestCase):
    def test_cles_de_a_et_b(self):
        self.assertEqual(A.key, "beta1y.mom12_1_rev1m.ivol.h0.w20-35-45.none")
        self.assertEqual(B.key, "beta1y.mom12_1_rev1m.ivol.h0.w20-35-45.vt6")
        self.assertEqual(parse_key(A.key), A)
        self.assertEqual(parse_key(B.key), B)
        self.assertEqual(A.weights, (0.20, 0.35, 0.45))

    def test_cles_hors_grille(self):
        for cle in ("beta1y.mom12_1_rev1m.ivol.h0.w20-35-45", "inconnu.mom12_1_rev1m.ivol.h0.w20-35-45.none",
                    "beta1y.mom12_1_rev1m.ivol.h1.w20-35-45.none", "beta1y.mom12_1_rev1m.ivol.h0.w20-35-40.none",
                    "beta1y.mom12_1_rev1m.ivol.h0.w5-45-50.none", "beta1y.mom12_1_rev1m.ivol.h0.w22-33-45.none",
                    "beta1y.mom12_1_rev1m.ivol.h0.w20-35-45.vt7", "beta1y.mom12_1_rev1m.xx.h0.w20-35-45.none"):
            with self.subTest(cle=cle):
                with self.assertRaises(ValueError):
                    parse_key(cle)


if __name__ == "__main__":
    unittest.main()

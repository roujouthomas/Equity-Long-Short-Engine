"""Critères de la matrice élargie du 22 décembre 2026 : neutralité sectorielle, titres par jambe, taille minimale,
short au bêta de la jambe longue, correction du biais du survivant et grille vectorisée.

Exige numpy, pandas et les données versionnées (extraction Yahoo Finance du 9 décembre 2026).
Unités : poids en fraction du capital, rendements mensuels en décimal, capitalisation en euros.
"""
import importlib.util
import json
import unittest
from dataclasses import replace

import long_short_reference as ref
from backend.strategies import handle

NUMPY_PANDAS = all(importlib.util.find_spec(m) is not None for m in ("numpy", "pandas"))
MSG = "numpy ou pandas absents"
GRILLE = ref.PROJET / "resultats" / "grille_v4.json"

if NUMPY_PANDAS:
    import numpy as np

    from long_short_stoxx600.engine import A, A_PROPOSED, B_PROPOSED, Candidate, load_engine, parse_key, run
    from long_short_stoxx600.engine.stats import fin_stats, sharpe_of, sortino_of


@unittest.skipUnless(NUMPY_PANDAS, MSG)
class ClesElargies(unittest.TestCase):
    def test_aller_retour(self):
        self.assertEqual(A_PROPOSED.key, "beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.none.n60.sec.cap1.xb")
        for c in (A, A_PROPOSED, B_PROPOSED, replace(A, sector_neutral=True), replace(A, short_cap_pct=6, leg_size=40), replace(A, short_exposure="beta")):
            self.assertEqual(parse_key(c.key), c)

    def test_segments_invalides(self):
        for suffixe in (".n30", ".n20x", ".cap5", ".xb.sec", ".sec.sec", ".zz", "."):
            with self.subTest(suffixe=suffixe), self.assertRaises(ValueError):
                parse_key(A.key + suffixe)


@unittest.skipUnless(NUMPY_PANDAS, MSG)
class CriteresElargis(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.eng = load_engine()
        cls.res = {c: run(cls.eng, c) for c in (A, A_PROPOSED, B_PROPOSED)}

    def test_jambes(self):
        from long_short_stoxx600.engine.benchmark import reconstructed_mcap_eur
        m, h = self.eng.market, self.eng.hedge
        r = self.res[A_PROPOSED]; rows = m.rows
        long_w, short_w = r.long_w[rows], r.short_w[rows]
        self.assertTrue(((long_w > 0).sum(axis=1) == 60).all() and ((short_w > 0).sum(axis=1) == 60).all())
        np.testing.assert_allclose(long_w.sum(axis=1), 1.0)
        # taille : aucun titre détenu sous 1 Md EUR à la date du signal
        cap = reconstructed_mcap_eur(m.inputs, m.sig)[rows]
        self.assertGreaterEqual(cap[(long_w > 0) | (short_w > 0)].min(), 1e9)
        # bêta : les deux jambes se compensent tant que le facteur n'est pas à sa borne
        beta_l, beta_s = (long_w * h.betax[rows]).sum(axis=1), (short_w * h.betax[rows]).sum(axis=1)
        libre = (short_w.sum(axis=1) > 0.3 + 1e-9) & (short_w.sum(axis=1) < 1 - 1e-9)
        self.assertGreater(libre.mean(), 0.9)
        np.testing.assert_allclose(beta_l[libre], beta_s[libre], atol=1e-12)

    def test_neutralite_sectorielle(self):
        """L'écart de poids moyen entre jambes par secteur, rapporté au notionnel de chaque jambe, baisse avec le critère."""
        m = self.eng.market
        secteur = m.inputs.universe["sector"].reindex(m.tickers).fillna("inconnu").values

        def ecart(c):
            r = run(self.eng, c); l, s = r.long_w[m.rows], r.short_w[m.rows]
            d = l / l.sum(axis=1, keepdims=True) - s / s.sum(axis=1, keepdims=True)
            return np.mean([np.abs(d[:, secteur == x].sum(axis=1)).mean() for x in np.unique(secteur)])
        self.assertLess(ecart(A_PROPOSED), 0.6 * ecart(replace(A_PROPOSED, sector_neutral=False)))

    def test_pas_de_regard_vers_le_futur(self):
        """Effacer la fin de l'historique ne change aucun score d'une date antérieure (secteur ; le filtre de taille
        dépend de la capitalisation actuelle par construction, voir reconstructed_mcap_eur)."""
        from long_short_stoxx600.engine.market import pillar_arrays
        m = self.eng.market; k = 100
        complet = pillar_arrays(m, "beta1y", "mom12_1_rev1m", True, 0)
        tronque = replace(m, lv_z={x: np.where(np.arange(m.T)[:, None] <= k, z, np.nan) for x, z in m.lv_z.items()})
        np.testing.assert_array_equal(pillar_arrays(tronque, "beta1y", "mom12_1_rev1m", True, 0)[0][:k + 1], complet[0][:k + 1])

    def test_instantane(self):
        """Moteur quotidien exact, 22 décembre 2026. Le Sharpe corrigé retire le biais du survivant."""
        from long_short_stoxx600.engine.survivorship import corrected_excess
        attendu = {A_PROPOSED: (1.65, 3.02, -0.105, 1.21), B_PROPOSED: (1.77, 3.55, -0.069, 1.31), A: (1.11, 1.99, -0.216, 1.11)}
        for c, (sharpe, sortino, perte, corrige) in attendu.items():
            with self.subTest(c.key):
                s = fin_stats(self.res[c].monthly)
                self.assertAlmostEqual(s["sharpe"], sharpe, delta=0.006)
                self.assertAlmostEqual(s["sortino"], sortino, delta=0.006)
                self.assertAlmostEqual(s["maxdd"], perte, delta=0.0006)
                self.assertAlmostEqual(sharpe_of(corrected_excess(self.eng, self.res[c])), corrige, delta=0.006)

    def test_correction_nulle_a_100_100(self):
        from long_short_stoxx600.engine.survivorship import corrected_excess
        np.testing.assert_allclose(corrected_excess(self.eng, self.res[A]), self.res[A].monthly["ret_excess"].values, atol=1e-12)

    def test_grille_vectorisee_identique_aux_jambes(self):
        from long_short_stoxx600.engine.grid import WEIGHTS_PCT, family_returns
        from long_short_stoxx600.engine.hedge import cand_from_legs
        m, h, cfg = self.eng.market, self.eng.hedge, self.eng.cfg
        for secteur, taille in ((False, 0), (True, 1)):
            ex, net, traded = family_returns(self.eng, "beta1y", "mom12_1_rev1m", secteur, taille)
            for w, n, x in (((35, 30, 35), 60, "beta"), ((25, 30, 45), 20, "full")):
                c = Candidate("beta1y", "mom12_1_rev1m", "ivol", 0, w, "none", 10, n, secteur, taille, x)
                r = run(self.eng, c)
                g, tn, ht, *_ = cand_from_legs(m, r.long_w, r.short_w, h.betax, h.hunit, h.repo_row, True, 0.10)
                j = WEIGHTS_PCT.index(w) * 6 + (20, 40, 60).index(n) * 2 + ("full", "beta").index(x)
                np.testing.assert_allclose(ex[:, j], g - tn * cfg.spread_bps / 1e4 - ht * cfg.hedge_tc_bps / 1e4, atol=1e-7)
                np.testing.assert_allclose(traded[:, j], tn, atol=1e-5)
                np.testing.assert_allclose(net[:, j], (r.long_w.sum(axis=1) - r.short_w.sum(axis=1))[m.rows], atol=1e-9)

    def test_sortino(self):
        self.assertAlmostEqual(sortino_of([0.02, -0.01, 0.03, -0.02]), 0.005 * 12 / (np.sqrt((0.01 ** 2 + 0.02 ** 2) / 4) * np.sqrt(12)))


class MatriceElargieServie(unittest.TestCase):
    def test_route(self):
        statut, corps = handle({}, "/api/grid/extended")
        self.assertEqual(statut, 200)
        c = corps["candidates"]
        self.assertEqual({len(v) for v in c.values()}, {corps["count"]})
        for s, cle in (("A", "none"), ("B", "vt6")):
            self.assertEqual(c["key"][corps["selected"][s]], f"beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.{cle}.n60.sec.cap1.xb")

    def test_meme_chiffres_que_la_grille_v3(self):
        """Les candidats communs aux deux grilles ont les mêmes statistiques, à l'arrondi près."""
        v3 = json.loads((ref.PROJET / "resultats" / "grille_v3.json").read_text(encoding="utf-8"))["candidates"]
        v4 = json.loads(GRILLE.read_text(encoding="utf-8"))["candidates"]
        ligne = {k: i for i, k in enumerate(v3["key"])}
        communs = [(ligne[k], i) for i, k in enumerate(v4["key"]) if k in ligne]
        self.assertEqual(len(communs), 2 * 6 * 57 * 6)
        for champ, tol in (("sharpe", 0.0011), ("maxDrawdown", 0.00011), ("beta", 0.0011)):
            self.assertLessEqual(max(abs(v3[champ][a] - v4[champ][b]) for a, b in communs), tol, champ)


if __name__ == "__main__":
    unittest.main()

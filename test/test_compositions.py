"""Composition figée (backend/compositions.py, backend/API.md « Composition figée »).

Une réponse = série, attribution et positions de tous les mois d'une stratégie aux paramètres figés.
A et B au réglage par défaut (spread 4 bps, plafond 10 %) sont servies sans numpy, à partir de
positions_v3.json et rets_v3.csv ; un candidat figé est relu depuis resultats/compositions/, sans numpy ;
les autres sont calculés à la demande par le module moteur.
Unités : rendements et contributions en décimal ; poids et notionnel en % du capital.
"""
import importlib.util
import shutil
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from backend import compositions, live_engine
from backend.errors import ApiError
from backend.strategies import KEYS, export_strategies, handle, load_strategies

DATA = load_strategies()
MOTEUR = all(importlib.util.find_spec(m) is not None for m in ("numpy", "pandas"))
CANDIDAT = "vol1y.mom6m.eq.h3.w30-30-40.vt8"


def sans_moteur(test):
    """Fait échouer l'import du module moteur, comme un Python sans numpy (backend lancé par npm run dev)."""
    live_engine.candidate_positions.cache_clear()
    test.addCleanup(live_engine.candidate_positions.cache_clear)
    absent = {name: None for name in ("long_short_stoxx600.engine", "long_short_stoxx600.engine.positions")}
    for patch in (mock.patch.dict("sys.modules", absent), mock.patch.object(live_engine, "_engine", None)):
        patch.start()
        test.addCleanup(patch.stop)


def sans_enveloppe(body):
    return {k: v for k, v in body.items() if k not in ("source", "units", "limits", "strategy")}


class CompositionAetB(unittest.TestCase):
    """A et B au réglage par défaut : la composition redonne exactement /series et /positions."""

    def setUp(self):
        sans_moteur(self)

    def test_identique_a_series_et_positions(self):
        for ref in ("A", "B"):
            with self.subTest(strategie=ref):
                status, c = handle(DATA, f"/api/strategies/{ref}/composition/s4-c10")
                self.assertEqual(status, 200, c.get("error"))
                _, s = handle(DATA, f"/api/strategies/{ref}/series")
                for champ in ("months", "returns", "stoxx600", "stoxx600Tr", "riskFree", "attribution"):
                    self.assertEqual(c["series"][champ], s[champ], champ)
                self.assertEqual(len(c["positions"]), len(s["months"]))
                for k in (0, 100, c["series"]["months"].index("2025-07"), len(s["months"]) - 1):
                    month = s["months"][k]
                    _, p = handle(DATA, f"/api/strategies/{ref}/positions", f"month={month}")
                    self.assertEqual(c["positions"][k], sans_enveloppe(p), month)
                self.assertEqual((c["key"], c["params"], c["engine"], c["frozen"], c["frozenOn"]),
                                 (KEYS[ref], {"spreadBps": 4.0, "capPct": 10.0}, "daily-exact", False, None))

    def test_statistiques_comme_l_onglet_strategies(self):
        _, resume = handle(DATA, "/api/strategies")
        for ref in ("A", "B"):
            attendu = next(s["stats"] for s in resume["strategies"] if s["id"] == ref)
            _, c = handle(DATA, f"/api/strategies/{ref}/composition")
            for champ in ("sharpe", "annualReturn", "volatility", "maxDrawdown", "beta"):
                self.assertAlmostEqual(c["stats"][champ], attendu[champ], places=12, msg=f"{ref} : {champ}")

    def test_segment_par_defaut_et_erreurs(self):
        self.assertEqual(handle(DATA, "/api/strategies/A/composition")[1], handle(DATA, "/api/strategies/A/composition/s4-c10")[1])
        self.assertEqual(handle(DATA, "/api/strategies/A/composition/s4.0-c10.0")[1]["params"], {"spreadBps": 4.0, "capPct": 10.0})
        for segment in ("s4", "c10-s4", "s-1-c10", "s11-c10", "s4-c0", "s4-c101", "abc"):
            with self.subTest(segment=segment):
                status, body = handle(DATA, f"/api/strategies/A/composition/{segment}")
                self.assertEqual(status, 400)
                self.assertIn("error", body)

    def test_candidat_sans_moteur_503(self):
        status, body = handle(DATA, f"/api/strategies/{CANDIDAT}/composition/s4-c10")
        self.assertEqual(status, 503)
        self.assertIn("pip install numpy pandas", body["error"])

    def test_index_et_export(self):
        with tempfile.TemporaryDirectory() as vide, mock.patch.object(compositions, "FROZEN_DIR", Path(vide)):
            _, index = handle(DATA, "/api/compositions")
            self.assertEqual([e["path"] for e in index["compositions"]],
                             ["api/strategies/A/composition/s4-c10", "api/strategies/B/composition/s4-c10"])
            with tempfile.TemporaryDirectory() as tmp:
                ecrits = export_strategies(DATA, Path(tmp))
        for nom in ("compositions.json", "strategies/A/composition/s4-c10.json", "strategies/B/composition/s4-c10.json"):
            self.assertIn(nom, ecrits)

    def test_figer_a_ou_b_par_defaut_refuse(self):
        with self.assertRaises(ApiError) as erreur:
            compositions.freeze(DATA, "A", 4, 10, folder=tempfile.gettempdir())
        self.assertEqual(erreur.exception.status, 400)


@unittest.skipUnless(MOTEUR, "numpy et pandas absents : le figeage demande le module moteur (issue #15)")
class CompositionFigee(unittest.TestCase):
    """Un candidat figé est relu sans le moteur et donne la même composition que le calcul à la demande."""

    @classmethod
    def setUpClass(cls):
        cls.dossier = Path(tempfile.mkdtemp(prefix="compositions_"))
        cls.chemin = compositions.freeze(DATA, CANDIDAT, 2.5, 7.5, folder=cls.dossier, today=date(2026, 12, 16))
        cls.direct = compositions.composition_response(DATA, CANDIDAT, "s2.5-c7.5", folder=Path(tempfile.mkdtemp()))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dossier, ignore_errors=True)

    def test_fichier_ecrit(self):
        self.assertEqual(self.chemin.name, f"{CANDIDAT}.s2.5-c7.5.json.gz")
        self.assertLess(self.chemin.stat().st_size, 400_000, "un candidat figé doit rester petit (≈ 180 Ko gzip)")

    def test_relu_sans_moteur_identique_au_calcul(self):
        sans_moteur(self)
        with mock.patch.object(compositions, "FROZEN_DIR", self.dossier):
            status, figee = handle(DATA, f"/api/strategies/{CANDIDAT}/composition/s2.5-c7.5")
        self.assertEqual(status, 200, figee.get("error"))
        self.assertEqual((figee["frozen"], figee["frozenOn"]), (True, "2026-12-16"))
        self.assertFalse(self.direct["frozen"])
        for champ in ("key", "params", "stats", "series", "positions"):
            self.assertEqual(figee[champ], self.direct[champ], champ)

    def test_composition_coherente(self):
        c = self.direct
        a, s = c["series"]["attribution"], c["series"]
        self.assertEqual(s["months"], DATA["months"])
        for k in range(len(s["months"])):
            total = a["long"][k] + a["short"][k] + a["hedge"][k] + a["riskFree"][k] - a["repo"][k] - a["costs"][k]
            self.assertAlmostEqual(total, s["returns"][k], delta=1e-5, msg=s["months"][k])
            p = c["positions"][k]
            self.assertEqual(p["month"], s["months"][k])
            self.assertEqual(p["summary"]["count"], 40)
            self.assertLessEqual(max(h["weightPct"] for h in p["holdings"]), 7.5 + 1e-9, "plafond de 7,5 % par titre")

    def test_index_et_export_statique(self):
        index = compositions.index_response(DATA, self.dossier)
        self.assertIn({"strategy": CANDIDAT, "key": CANDIDAT, "params": {"spreadBps": 2.5, "capPct": 7.5},
                       "path": f"api/strategies/{CANDIDAT}/composition/s2.5-c7.5", "frozen": True, "frozenOn": "2026-12-16"},
                      index["compositions"])
        fichiers = compositions.export(DATA, self.dossier)
        statique = fichiers[f"strategies/{CANDIDAT}/composition/s2.5-c7.5.json"]
        self.assertEqual(statique["positions"], self.direct["positions"])


if __name__ == "__main__":
    unittest.main()

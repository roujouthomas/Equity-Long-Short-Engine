"""Routes A et B de l'API du moteur (backend/strategies.py), contrat backend/API.md.

Les valeurs attendues viennent du notebook v3 relancé le 14 décembre 2026 (dividende de l'indice corrigé),
de la fiche PDF pour les frais, et de resultats/rets_v3.csv.
Les sensibilités au spread et au repo (moteur exact) ne servent pas au calcul : elles le vérifient.
"""
import json
import math
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from backend.server import create_api_server
from backend.strategies import DEFAULTS, costs, export_strategies, handle, load_strategies
from backend.workshop import load_workshop

DATA = load_strategies()


def get(path, query=""):
    return handle(DATA, path, query)


def summary(strategy_id):
    status, body = get("/api/strategies")
    assert status == 200
    return next(s for s in body["strategies"] if s["id"] == strategy_id)


def cost(strategy_id, **params):
    return costs(DATA, strategy_id, {**DEFAULTS, **params})


class DonneesTests(unittest.TestCase):
    def test_periode_et_alignement(self):
        months = DATA["months"]
        self.assertEqual((len(months), months[0], months[-1]), (191, "2011-01", "2026-11"))
        for name in ("stoxx600", "stoxx600Tr", "riskFree"):
            self.assertEqual(len(DATA[name]), 191, name)
        # ETF dividendes réinvestis : niveaux 2010-12 → 2011-01 de benchmark_monthly.csv.gz.
        self.assertAlmostEqual(DATA["stoxx600Tr"][0], 18.7463 / 18.5477 - 1, places=9)
        # Indice de prix : 232 fin 2026-11 (base 100 fin 2010) ; dividendes réinvestis : 345.
        self.assertAlmostEqual(100 * math.prod(1 + r for r in DATA["stoxx600"]), 232.4, delta=0.2)
        self.assertAlmostEqual(100 * math.prod(1 + r for r in DATA["stoxx600Tr"]), 345.0, delta=0.1)
        self.assertEqual(DATA["exposure"]["A"], [1.0] * 191)
        self.assertAlmostEqual(sum(DATA["exposure"]["B"]) / 191, 0.44, places=2)  # fiche, p. 5


class StrategiesTests(unittest.TestCase):
    def test_statistiques_du_moteur(self):
        a, b = summary("A")["stats"], summary("B")["stats"]
        self.assertAlmostEqual(a["sharpe"], 1.032, delta=0.005)
        self.assertAlmostEqual(b["sharpe"], 1.069, delta=0.005)
        # B : rendement 8,9 %/an, volatilité 7,7 %, max drawdown −13,5 %, bêta −0,02.
        self.assertAlmostEqual(a["annualReturn"], 0.185, delta=0.0005)
        self.assertAlmostEqual(b["annualReturn"], 0.0887, delta=0.0005)
        self.assertAlmostEqual(b["volatility"], 0.077, delta=0.0005)
        self.assertAlmostEqual(b["maxDrawdown"], -0.135, delta=0.001)
        self.assertAlmostEqual(b["beta"], -0.02, delta=0.005)
        self.assertAlmostEqual(a["maxDrawdown"], -0.288, delta=0.001)
        self.assertAlmostEqual(a["totalCostPct"], 2.23, delta=0.005)
        self.assertAlmostEqual(b["totalCostPct"], 0.98, delta=0.005)
        self.assertEqual((a["walkForwardSharpe"], b["walkForwardSharpe"]), (0.40, 0.44))

    def test_cles_et_parametres(self):
        a, b = summary("A"), summary("B")
        self.assertEqual(a["key"], "beta1y.mom12_1_rev1m.ivol.h0.w20-35-45.none")
        self.assertEqual(b["key"], "beta1y.mom12_1_rev1m.ivol.h0.w20-35-45.vt6")
        self.assertEqual((a["params"]["volTargetPct"], b["params"]["volTargetPct"]), (None, 6))
        self.assertEqual(sum(a["params"]["pillarWeights"].values()), 100)

    def test_series(self):
        status, body = get("/api/strategies/B/series")
        self.assertEqual(status, 200)
        self.assertEqual(body["engine"], "daily-exact")
        self.assertEqual(body["returns"], DATA["returns"]["B"])
        self.assertAlmostEqual(min(body["returns"]), -0.111, delta=0.0005)  # juillet 2025
        self.assertTrue(body["limits"])


class FraisTests(unittest.TestCase):
    def test_scenario_par_defaut_redonne_rets_v3(self):
        expected = {  # fiche, p. 5, % du capital par an
            "A": {"spread": 1.17, "repoMargin": 0.40, "repoEster": 0.61, "hedge": 0.04, "total": 2.23},
            "B": {"spread": 0.52, "repoMargin": 0.18, "repoEster": 0.26, "hedge": 0.02, "total": 0.98},
        }
        for strategy_id, lines in expected.items():
            with self.subTest(strategy=strategy_id):
                body = cost(strategy_id)
                self.assertEqual(body["netReturns"], DATA["returns"][strategy_id])
                # Tolérance : arrondi de la fiche (±0,005) + turnover arrondi à ±0,05 × 4 bps (±0,002).
                for name, pct in lines.items():
                    self.assertAlmostEqual(body["costs"][name]["pctPerYear"], pct, delta=0.0075, msg=name)
                total = body["costs"]["total"]
                self.assertAlmostEqual(total["eurPerYear"], total["pctPerYear"] / 100 * 100e6)

    def test_sensibilites_du_moteur(self):
        # Moteur exact : de 0 à 10 bps de spread, Sharpe de A 1,10 → 0,93 et de B 1,13 → 0,97.
        for strategy_id, (at0, at10) in {"A": (1.099, 0.931), "B": (1.135, 0.969)}.items():
            with self.subTest(strategy=strategy_id):
                self.assertAlmostEqual(cost(strategy_id, spread_bps=0)["sharpe"], at0, delta=0.005)
                self.assertAlmostEqual(cost(strategy_id, spread_bps=10)["sharpe"], at10, delta=0.005)
        # Fiche p. 6 : à 3 bps, frais totaux 1,93 % (A) et 0,84 % (B).
        self.assertAlmostEqual(cost("A", spread_bps=3)["costs"]["total"]["pctPerYear"], 1.93, delta=0.006)
        self.assertAlmostEqual(cost("B", spread_bps=3)["costs"]["total"]["pctPerYear"], 0.84, delta=0.007)
        # Moteur exact : un repo à ESTER + 100 bps coûte 0,035 point de Sharpe à A.
        drop = cost("A")["sharpe"] - cost("A", repo_bps=100)["sharpe"]
        self.assertAlmostEqual(drop, 0.035, delta=0.006)

    def test_serie_nette_coherente_avec_les_frais(self):
        for strategy_id in ("A", "B"):
            base, other = cost(strategy_id), cost(strategy_id, spread_bps=7, repo_bps=80)
            gap = sum(r - n for r, n in zip(base["netReturns"], other["netReturns"])) / 191 * 12 * 100
            delta = other["costs"]["total"]["pctPerYear"] - base["costs"]["total"]["pctPerYear"]
            self.assertAlmostEqual(gap, delta, places=9)

    def test_requete(self):
        status, body = get("/api/strategies/A/costs", "spread_bps=3&repo_bps=40&index_div_pct=0&capital_eur=50000000")
        self.assertEqual(status, 200)
        self.assertEqual(body["params"], {"spreadBps": 3, "repoBps": 40, "indexDivPct": 0, "capitalEur": 50e6})


class ErreursTests(unittest.TestCase):
    def test_parametres_invalides(self):
        for query, message in (
            ("spread_bps=11", "spread_bps"),
            ("repo_bps=20", "repo_bps"),
            ("spread_bps=abc", "spread_bps"),
            ("spread_bps=nan", "spread_bps"),
            ("capital_eur=0", "capital_eur"),
            ("index_div_pct=4", "moteur"),
        ):
            with self.subTest(query=query):
                status, body = get("/api/strategies/A/costs", query)
                self.assertEqual(status, 400)
                self.assertIn(message, body["error"])

    def test_ressources_absentes(self):
        for path in (
            "/api/strategies/C/series",
            "/api/strategies/beta1y.mom3m.eq.h0.w20-30-50.none/series",
            "/api/strategies/A/positions",
            "/api/grid",
            "/api/strategies/A/inconnu",
            "/api/inconnu",
        ):
            with self.subTest(path=path):
                status, body = get(path)
                self.assertEqual(status, 404)
                self.assertTrue(body["error"])


class HttpEtExportTests(unittest.TestCase):
    def test_http_et_export_identiques(self):
        with tempfile.TemporaryDirectory() as tmp, create_api_server(load_workshop(), 0, DATA) as api:
            thread = threading.Thread(target=api.serve_forever)
            thread.start()
            try:
                base = f"http://127.0.0.1:{api.server_port}"
                folder = Path(tmp)
                written = export_strategies(DATA, folder)
                self.assertIn("strategies/B/costs.json", written)
                for name in written:
                    route = "/api/" + name.removesuffix(".json")
                    with urlopen(base + route, timeout=5) as response:
                        live = json.loads(response.read())
                    static = json.loads((folder / name).read_text(encoding="utf-8"))
                    self.assertIs(static.pop("prerecorded"), True)
                    self.assertEqual(live, static, name)
                for path, method, status in (
                    ("/api/strategies", "POST", 405),
                    ("/api/grid", "GET", 404),
                    ("/api/strategies/A/costs?spread_bps=50", "GET", 400),
                ):
                    with self.subTest(path=path, method=method):
                        with self.assertRaises(HTTPError) as error:
                            urlopen(Request(base + path, method=method), timeout=5)
                        self.assertEqual(error.exception.code, status)
            finally:
                api.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()

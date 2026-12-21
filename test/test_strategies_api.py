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
        # Coupe-circuit 4 % (A et B) et vol cible 10 % (B) : exposition moyenne 0,93 et 0,67 (notebook §26).
        self.assertAlmostEqual(sum(DATA["exposure"]["A"]) / 191, 0.925, places=3)
        self.assertAlmostEqual(sum(DATA["exposure"]["B"]) / 191, 0.671, places=3)
        # Indice maison (référence et bêta) : 330 fin 2026-11, base 100 fin 2010.
        self.assertEqual(len(DATA["benchmark"]), 191)
        self.assertAlmostEqual(100 * math.prod(1 + r for r in DATA["benchmark"]), 330.2, delta=0.2)


class StrategiesTests(unittest.TestCase):
    def test_statistiques_du_moteur(self):
        a, b = summary("A")["stats"], summary("B")["stats"]
        # Grille du 21 décembre 2026 (notebook §25-26) ; bêta contre l'indice maison.
        self.assertAlmostEqual(a["sharpe"], 1.111, delta=0.005)
        self.assertAlmostEqual(b["sharpe"], 1.147, delta=0.005)
        # B : rendement 13,2 %/an, volatilité 10,8 %, max drawdown −15,7 %, bêta −0,07.
        self.assertAlmostEqual(a["annualReturn"], 0.176, delta=0.0005)
        self.assertAlmostEqual(b["annualReturn"], 0.132, delta=0.0005)
        self.assertAlmostEqual(b["volatility"], 0.108, delta=0.0005)
        self.assertAlmostEqual(b["maxDrawdown"], -0.157, delta=0.001)
        self.assertAlmostEqual(b["beta"], -0.071, delta=0.005)
        self.assertAlmostEqual(a["beta"], -0.094, delta=0.005)
        self.assertAlmostEqual(a["maxDrawdown"], -0.216, delta=0.001)
        self.assertAlmostEqual(a["totalCostPct"], 2.07, delta=0.005)
        self.assertAlmostEqual(b["totalCostPct"], 1.49, delta=0.005)
        self.assertEqual((a["walkForwardSharpe"], b["walkForwardSharpe"]), (0.38, 0.42))

    def test_cles_et_parametres(self):
        a, b = summary("A"), summary("B")
        self.assertEqual(a["key"], "beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.cb4")
        self.assertEqual(b["key"], "beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.vt10_cb4")
        self.assertEqual((a["params"]["volTargetPct"], b["params"]["volTargetPct"]), (None, 10))
        self.assertEqual(a["params"]["circuitBreakerPct"], 4)
        self.assertEqual(sum(a["params"]["pillarWeights"].values()), 100)

    def test_series(self):
        status, body = get("/api/strategies/B/series")
        self.assertEqual(status, 200)
        self.assertEqual(body["engine"], "daily-exact")
        self.assertEqual(body["returns"], DATA["returns"]["B"])
        self.assertAlmostEqual(min(body["returns"]), -0.0951, delta=0.0005)  # juillet 2025
        self.assertEqual(len(body["benchmark"]), len(body["months"]))
        self.assertTrue(body["limits"])


class FraisTests(unittest.TestCase):
    def test_scenario_par_defaut_redonne_rets_v3(self):
        expected = {  # notebook §26 du 21 décembre 2026, % du capital par an
            "A": {"spread": 1.11, "repoMargin": 0.37, "repoEster": 0.55, "hedge": 0.04, "total": 2.07},
            "B": {"spread": 0.79, "repoMargin": 0.27, "repoEster": 0.40, "hedge": 0.03, "total": 1.49},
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
        # De 0 à 10 bps de spread, Sharpe de A 1,18 → 1,00 et de B 1,22 → 1,04 (moteur exact : 1,18 → 1,02 et 1,22 → 1,04).
        for strategy_id, (at0, at10) in {"A": (1.184, 1.001), "B": (1.219, 1.039)}.items():
            with self.subTest(strategy=strategy_id):
                self.assertAlmostEqual(cost(strategy_id, spread_bps=0)["sharpe"], at0, delta=0.006)
                self.assertAlmostEqual(cost(strategy_id, spread_bps=10)["sharpe"], at10, delta=0.005)
        # Notebook §26 : à 3 bps, frais totaux 1,79 % (A) et 1,29 % (B).
        self.assertAlmostEqual(cost("A", spread_bps=3)["costs"]["total"]["pctPerYear"], 1.79, delta=0.006)
        self.assertAlmostEqual(cost("B", spread_bps=3)["costs"]["total"]["pctPerYear"], 1.29, delta=0.007)
        # Moteur exact : un repo à ESTER + 100 bps coûte 0,04 point de Sharpe à A.
        drop = cost("A")["sharpe"] - cost("A", repo_bps=100)["sharpe"]
        self.assertAlmostEqual(drop, 0.036, delta=0.006)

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
            "/api/strategies/C/costs",
            "/api/strategies/beta1y.mom3m.eq.h0.w20-30-50.none/costs",
            "/api/strategies/A/inconnu",
            "/api/inconnu",
        ):
            with self.subTest(path=path):
                status, body = get(path)
                self.assertEqual(status, 404)
                self.assertTrue(body["error"])


def positions(strategy_id, month):
    status, body = get(f"/api/strategies/{strategy_id}/positions", f"month={month}")
    assert status == 200, body
    return body


class PositionsTests(unittest.TestCase):
    """Onglet Portefeuille (issue #10) : resultats/positions_v3.json, produit par export_positions_v3.py."""

    def test_attribution_redonne_rets_v3(self):
        for strategy_id in ("A", "B"):
            _, series = get(f"/api/strategies/{strategy_id}/series")
            a = series["attribution"]
            for k, ret in enumerate(series["returns"]):
                somme = a["long"][k] + a["short"][k] + a["hedge"][k] + a["riskFree"][k] - a["repo"][k] - a["costs"][k]
                self.assertAlmostEqual(somme, ret, delta=1e-5, msg=f"{strategy_id} {series['months'][k]}")
                self.assertAlmostEqual(a["returns"][k], ret, delta=1e-5)

    def test_index_des_mois(self):
        status, body = get("/api/strategies/B/positions")
        self.assertEqual(status, 200)
        self.assertEqual(body["months"], DATA["months"])

    def test_juillet_2025_abivax(self):
        # Exemple de l'issue #10 : le short sur Abivax explique la perte de A en juillet 2025. Le coupe-circuit
        # avait réduit l'exposition de moitié (perte de juin) : 1,77 % du capital au lieu de 3,54 %.
        p = positions("A", "2025-07")
        self.assertEqual(p["rebalanceDate"], "2025-06-30")
        abvx = next(h for h in p["holdings"] if h["ticker"] == "ABVX.PA")
        self.assertEqual((abvx["side"], abvx["monthsHeld"]), ("short", 1))
        self.assertAlmostEqual(abvx["weightPct"], 1.77, delta=0.005)
        self.assertAlmostEqual(abvx["returnEur"], 8.64, delta=0.005)       # +864 %
        self.assertAlmostEqual(abvx["contribution"], -0.1413, delta=5e-5)  # −14,1 points de capital
        self.assertEqual(min(p["holdings"], key=lambda h: h["contribution"])["ticker"], "ABVX.PA")
        self.assertIn({"ticker": "ABVX.PA", "name": "ABIVAX Société Anonyme", "side": "short"}, p["entered"])
        # Somme des contributions de la jambe short = P&L short de l'attribution.
        _, series = get("/api/strategies/A/series")
        k = series["months"].index("2025-07")
        shorts = sum(h["contribution"] for h in p["holdings"] if h["side"] == "short")
        self.assertAlmostEqual(shorts, series["attribution"]["short"][k], delta=1e-4)
        self.assertAlmostEqual(series["returns"][k], -0.13247, delta=1e-5)

    def test_jambes_et_couverture(self):
        for strategy_id, exposure in (("A", 0.5), ("B", 0.3397)):
            p = positions(strategy_id, "2025-07")
            s = p["summary"]
            self.assertEqual(s["count"], 40)
            self.assertEqual(sum(h["side"] == "long" for h in p["holdings"]), 20)
            self.assertAlmostEqual(s["longPct"], exposure * 100, delta=0.01)
            self.assertAlmostEqual(s["shortPct"], exposure * 100, delta=0.01)
            self.assertAlmostEqual(s["netPct"], 0, delta=0.01)
            self.assertTrue(all(h["weightPct"] <= 10 * exposure + 1e-6 for h in p["holdings"]), "plafond 10 % par titre")
            self.assertEqual((p["hedge"]["beta"], p["hedge"]["kappa"]), (-0.8159, 1.1597))
        self.assertAlmostEqual(positions("A", "2025-07")["hedge"]["notionalPct"], 47.313, delta=1e-3)

    def test_entrees_sorties_et_anciennete(self):
        premier = positions("A", "2011-01")
        self.assertEqual((len(premier["entered"]), premier["exited"]), (40, []))
        p = positions("A", "2025-07")
        self.assertEqual(len(p["entered"]), len(p["exited"]))
        avant = {h["ticker"]: h["side"] for h in positions("A", "2025-06")["holdings"]}
        maintenant = {h["ticker"]: h["side"] for h in p["holdings"]}
        self.assertEqual({m["ticker"] for m in p["entered"]}, {t for t, side in maintenant.items() if avant.get(t) != side})
        self.assertEqual({m["ticker"] for m in p["exited"]}, {t for t, side in avant.items() if maintenant.get(t) != side})
        for h in p["holdings"]:
            self.assertEqual(h["monthsHeld"] == 1, h["ticker"] in {m["ticker"] for m in p["entered"]}, h["ticker"])

    def test_erreurs(self):
        self.assertEqual(get("/api/strategies/A/positions", "month=2030-01")[0], 404)
        self.assertEqual(get("/api/strategies/A/positions", "month=juillet")[0], 400)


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
                self.assertIn("strategies/A/positions/2025-07.json", written)
                for name in written:
                    route = "/api/" + name.removesuffix(".json")
                    if "/positions/" in route:  # un fichier par mois ↔ ?month=
                        route = route.replace("/positions/", "/positions?month=")
                    with urlopen(base + route, timeout=5) as response:
                        live = json.loads(response.read())
                    static = json.loads((folder / name).read_text(encoding="utf-8"))
                    self.assertIs(static.pop("prerecorded"), True)
                    self.assertEqual(live, static, name)
                for path, method, status in (
                    ("/api/strategies", "POST", 405),
                    ("/api/inconnu", "GET", 404),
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


try:
    import numpy  # noqa: F401
    import pandas  # noqa: F401
    MOTEUR = True
except ImportError:
    MOTEUR = False

CLE_A = "beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.cb4"


class GrilleEtCandidatsTests(unittest.TestCase):
    def test_grille_servie(self):
        status, body = handle(DATA, "/api/grid")
        self.assertEqual(status, 200)
        self.assertEqual(body["count"], len(body["candidates"]["key"]))

    def test_parametres_hors_bornes(self):
        for query in ("cap_pct=0", "cap_pct=120", "spread_bps=-1", "spread_bps=abc"):
            status, body = handle(DATA, f"/api/strategies/{CLE_A}/series", query)
            self.assertEqual(status, 400, query)
            self.assertIn("error", body)

    def test_ressource_inconnue_pour_un_candidat(self):
        self.assertEqual(handle(DATA, f"/api/strategies/{CLE_A}/costs")[0], 404)

    @unittest.skipUnless(MOTEUR, "numpy et pandas absents")
    def test_cle_invalide(self):
        self.assertEqual(handle(DATA, "/api/strategies/pas.une.cle/series")[0], 400)

    @unittest.skipUnless(MOTEUR, "numpy et pandas absents")
    def test_la_cle_de_A_redonne_A(self):
        _, a = handle(DATA, "/api/strategies/A/series")
        _, k = handle(DATA, f"/api/strategies/{CLE_A}/series", "spread_bps=4&cap_pct=10")
        self.assertEqual(k["months"], a["months"])
        self.assertLess(max(abs(x - y) for x, y in zip(a["returns"], k["returns"])), 1e-5)
        _, pa = handle(DATA, "/api/strategies/A/positions", "month=2025-07")
        _, pk = handle(DATA, f"/api/strategies/{CLE_A}/positions", "month=2025-07&spread_bps=4&cap_pct=10")
        self.assertEqual([h["ticker"] for h in pk["holdings"]], [h["ticker"] for h in pa["holdings"]])
        self.assertEqual(pk["exited"], pa["exited"])
        self.assertTrue(all(m["name"] for m in pk["exited"]))

    @unittest.skipUnless(MOTEUR, "numpy et pandas absents")
    def test_plafond_respecte(self):
        key = "vol1y.mom6m.eq.h3.w30-30-40.none"
        _, p = handle(DATA, f"/api/strategies/{key}/positions", "month=2025-07&cap_pct=5")
        self.assertLessEqual(max(h["weightPct"] for h in p["holdings"]), 5 + 1e-9)
        _, s = handle(DATA, f"/api/strategies/{key}/series", "cap_pct=5")
        a = s["attribution"]
        for k in (0, 100, len(s["months"]) - 1):
            total = a["long"][k] + a["short"][k] + a["hedge"][k] + a["riskFree"][k] - a["repo"][k] - a["costs"][k]
            self.assertAlmostEqual(total, s["returns"][k], places=5)


class SansNumpyTests(unittest.TestCase):
    """Backend lancé par un Python sans numpy ni pandas (npm run dev avec le python3 du système)."""

    def setUp(self):
        from unittest import mock

        from backend import live_engine
        live_engine.candidate_positions.cache_clear()
        self.addCleanup(live_engine.candidate_positions.cache_clear)
        # Un module à None dans sys.modules fait échouer son import par ImportError, comme sans numpy.
        absent = {name: None for name in ("long_short_stoxx600.engine", "long_short_stoxx600.engine.positions")}
        for patch in (mock.patch.dict("sys.modules", absent), mock.patch.object(live_engine, "_engine", None)):
            patch.start()
            self.addCleanup(patch.stop)

    def test_candidat_503_avec_message(self):
        for resource, query in (("series", "spread_bps=4&cap_pct=10"), ("positions", "month=2025-07&spread_bps=4&cap_pct=10")):
            with self.subTest(resource=resource):
                status, body = handle(DATA, f"/api/strategies/{CLE_A}/{resource}", query)
                self.assertEqual(status, 503)
                self.assertIn("numpy et pandas", body["error"])
                self.assertIn("pip install numpy pandas", body["error"])

    def test_a_et_b_restent_servies(self):
        self.assertEqual(handle(DATA, "/api/strategies/A/series")[0], 200)
        self.assertEqual(handle(DATA, "/api/strategies/B/positions", "month=2025-07")[0], 200)

    def test_http_repond_503_en_json(self):
        with create_api_server(load_workshop(), 0, DATA) as api:
            thread = threading.Thread(target=api.serve_forever)
            thread.start()
            try:
                url = f"http://127.0.0.1:{api.server_port}/api/strategies/{CLE_A}/series?spread_bps=4&cap_pct=10"
                with self.assertRaises(HTTPError) as error:
                    urlopen(url, timeout=5)
                self.assertEqual(error.exception.code, 503)
                self.assertIn("numpy", json.loads(error.exception.read())["error"])
            finally:
                api.shutdown()
                thread.join()


class ErreurInterneTests(unittest.TestCase):
    def test_exception_imprevue_donne_500_en_json(self):
        from unittest import mock

        from backend import strategies as engine_api

        def panne(*args):
            raise RuntimeError("panne simulée")

        with mock.patch.object(engine_api, "handle", panne), mock.patch("traceback.print_exc"), \
                create_api_server(load_workshop(), 0, DATA) as api:
            thread = threading.Thread(target=api.serve_forever)
            thread.start()
            try:
                with self.assertRaises(HTTPError) as error:
                    urlopen(f"http://127.0.0.1:{api.server_port}/api/strategies", timeout=5)
                self.assertEqual(error.exception.code, 500)
                self.assertIn("panne simulée", json.loads(error.exception.read())["error"])
            finally:
                api.shutdown()
                thread.join()

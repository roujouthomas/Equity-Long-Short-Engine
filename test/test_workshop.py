import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from backend.extend_universe import extend, new_row
from backend.workshop import DATA_DIR, export_snapshot, load_workshop
from backend.server import create_api_server


class WorkshopTests(unittest.TestCase):
    def test_joins_positions_and_exposures(self):
        data = load_workshop()
        self.assertEqual(len(data["issuers"]), 612)
        benchmark = data["benchmark"]
        self.assertEqual(len(benchmark["constituents"]), 211)
        self.assertEqual(benchmark["matched"], 209)

        portfolio = data["portfolio"]
        self.assertEqual(len(portfolio["positions"]), 12)
        self.assertEqual(portfolio["totalWeight"], 100)
        self.assertTrue(portfolio["simulated"])
        position = portfolio["positions"][0]
        self.assertEqual(position["issuerId"], "ASML.AS")
        self.assertEqual(position["weight"], "12")
        self.assertAlmostEqual(position["activeWeight"], 12 - float(position["benchmarkWeight"]))
        for groups in portfolio["exposures"].values():
            self.assertAlmostEqual(sum(row["fundWeight"] for row in groups), 100)
            self.assertAlmostEqual(sum(row["benchmarkWeight"] for row in groups), benchmark["totalWeight"])
            for row in groups:
                self.assertAlmostEqual(row["activeWeight"], row["fundWeight"] - row["benchmarkWeight"])

    def test_rejects_bad_csv(self):
        cases = [
            ("positions.csv", "ASML.AS,12", "UNKNOWN,12", "UNKNOWN"),
            ("positions.csv", "ASML.AS,12", "SIE.DE,12", "SIE.DE"),
            ("positions.csv", "ASML.AS,12", "ASML.AS,NaN", "Poids"),
            ("positions.csv", "ASML.AS,12", "ASML.AS,100", "100"),
            ("benchmark.csv", "ASML.AS,ASML.AS", "UNKNOWN,ASML.AS", "UNKNOWN"),
            ("benchmark.csv", ",7.1416100,", ",,", "Poids"),
            ("universe.csv", "A5G.IR,AIB Group plc", "ABN.AS,AIB Group plc", "ABN.AS"),
        ]
        for filename, old, new, error in cases:
            with self.subTest(filename=filename, new=new), tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp)
                for name in ("positions.csv", "benchmark.csv", "universe.csv"):
                    contents = (DATA_DIR / name).read_text(encoding="utf-8")
                    if name == filename:
                        self.assertIn(old, contents)
                        contents = contents.replace(old, new, 1)
                    (folder / name).write_text(contents, encoding="utf-8")
                with self.assertRaisesRegex(ValueError, error):
                    load_workshop(folder)

    def test_http_and_export_serve_identical_data(self):
        snapshot = load_workshop()
        with tempfile.TemporaryDirectory() as tmp, create_api_server(snapshot, port=0) as api:
            thread = threading.Thread(target=api.serve_forever)
            thread.start()
            try:
                output = Path(tmp) / "api" / "workshop.json"
                export_snapshot(snapshot, output)
                base = f"http://127.0.0.1:{api.server_port}"
                with urlopen(base + "/api/workshop.json", timeout=5) as response:
                    self.assertEqual(response.read(), output.read_bytes())
                with urlopen(Request(base + "/api/workshop.json", method="HEAD"), timeout=5) as response:
                    self.assertEqual(response.read(), b"")
                self.assertEqual(json.loads(output.read_text(encoding="utf-8")), snapshot)
                for path, method, status in (
                    ("/api/workshop.json", "POST", 405), ("/unknown", "GET", 404)
                ):
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(base + path, method=method), timeout=5)
                    self.assertEqual(error.exception.code, status)
            finally:
                api.shutdown()
                thread.join()


class ExtendUniverseTests(unittest.TestCase):
    def test_new_row_computes_returns_from_prices(self):
        from datetime import date
        series = [(date(2025, 12, 11), 100.0), (date(2025, 12, 12), 80.0), (date(2026, 11, 9), 90.0), (date(2026, 12, 9), 99.0)]
        info = {"name": "X", "sector": "Utilities", "country": "United Kingdom", "currency": "GBp", "mcap_eur": "5000"}
        row = new_row("X.L", info, series)
        self.assertEqual(row["country"], "GB")
        self.assertEqual(row["return1mPercent"], "10.00")
        self.assertEqual(row["return1yPercent"], "23.75")
        self.assertEqual(row["vsBenchmarkPoints"], "12.94")
        self.assertEqual(row["marketCap"], "")

    def test_without_history_returns_are_empty(self):
        from datetime import date
        info = {"name": "Y", "sector": "Utilities", "country": "France", "currency": "EUR", "mcap_eur": "5000"}
        row = new_row("Y.PA", info, [(date(2026, 6, 1), 10.0), (date(2026, 12, 9), 12.0)])
        self.assertEqual(row["return1yPercent"], "")
        self.assertEqual(row["vsBenchmarkSince"], "")
        self.assertEqual(row["marketCap"], "5000")

    def test_extension_keeps_existing_rows_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "universe.csv"
            path.write_bytes((DATA_DIR / "universe.csv").read_bytes())
            before = path.read_text(encoding="utf-8")
            self.assertEqual(extend(path), (612, 0))
            self.assertEqual(path.read_text(encoding="utf-8"), before)

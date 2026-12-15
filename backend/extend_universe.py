"""Étend data/research/universe.csv aux titres de l'extraction STOXX 600 (Yahoo Finance, 9 décembre 2026).

Les lignes existantes (Financial Modeling Prep) sont conservées telles quelles. Seuls les titres absents du
fichier sont ajoutés, avec ce que l'extraction permet de calculer. Une valeur vide signifie « indisponible ».

Usage : python3 -m backend.extend_universe
"""
import csv
import gzip
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXTRACTION = ROOT / "long_short_stoxx600" / "data" / "stoxx600_extraction"
UNIVERSE = ROOT / "data" / "research" / "universe.csv"

SINCE = date(2025, 12, 12)          # même origine que vsBenchmarkSince des lignes FMP
BENCHMARK_RETURN = 10.81            # rendement de la référence depuis SINCE, déduit de return1y - vsBenchmark des lignes FMP
SOURCE_EXISTING, SOURCE_NEW = "fmp", "yahoo_extraction"
COUNTRY = {
    "Austria": "AT", "Belgium": "BE", "Bermuda": "BM", "Cyprus": "CY", "Denmark": "DK", "Finland": "FI",
    "France": "FR", "Germany": "DE", "Ireland": "IE", "Isle of Man": "IM", "Italy": "IT", "Jersey": "JE",
    "Luxembourg": "LU", "Netherlands": "NL", "Norway": "NO", "Poland": "PL", "Portugal": "PT", "Spain": "ES",
    "Sweden": "SE", "Switzerland": "CH", "United Kingdom": "GB",
}


def month_before(day):
    year, month = (day.year, day.month - 1) if day.month > 1 else (day.year - 1, 12)
    for last in (31, 30, 29, 28):
        try:
            return date(year, month, min(day.day, last))
        except ValueError:
            continue


def price_on_or_before(series, day):
    """Dernier cours (date, valeur) à la date donnée ou avant ; None si l'historique commence après."""
    found = None
    for current, value in series:
        if current > day:
            break
        found = (current, value)
    return found


def percent_change(last, reference):
    return None if reference is None or reference <= 0 else (last / reference - 1) * 100


def number(value, digits=2):
    return "" if value is None else f"{value:.{digits}f}"


def read_prices(path):
    with gzip.open(path, "rt", encoding="utf-8", newline="") as file:
        reader = csv.reader(file)
        header = next(reader)
        series = {name: [] for name in header[1:]}
        for row in reader:
            day = date.fromisoformat(row[0])
            for name, cell in zip(header[1:], row[1:]):
                if cell:
                    series[name].append((day, float(cell)))
    return series


def new_row(ticker, info, series):
    last_day, last = series[-1]
    reference_month = price_on_or_before(series, month_before(last_day))
    reference_since = price_on_or_before(series, SINCE)
    return_1y = percent_change(last, reference_since[1] if reference_since else None)
    # La capitalisation de l'extraction est en euros : elle n'est affichée que pour les titres cotés en euros.
    market_cap = info["mcap_eur"] if info["currency"] == "EUR" and info["mcap_eur"] else ""
    return {
        "issuer_id": ticker,
        "name": info["name"],
        "isin": "",
        "sector": info["sector"],
        "country": COUNTRY[info["country"]],
        "currency": info["currency"],
        "close": repr(round(last, 4)),
        "closeDate": last_day.isoformat(),
        "return1mPercent": number(percent_change(last, reference_month[1] if reference_month else None)),
        "return1yPercent": number(return_1y),
        "vsBenchmarkPoints": number(None if return_1y is None else return_1y - BENCHMARK_RETURN),
        "vsBenchmarkSince": SINCE.isoformat() if return_1y is not None else "",
        "marketCap": str(int(float(market_cap))) if market_cap else "",
        "evToEbitda": "", "netDebtToEbitda": "", "revenueGrowthPercent": "", "operatingMarginPercent": "",
        "news.latest.title": "", "news.latest.publishedAt": "", "news.latest.publisher": "", "news.latest.url": "",
        "dataSource": SOURCE_NEW,
    }


def extend(universe_path=UNIVERSE, extraction=EXTRACTION):
    with universe_path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file)
        columns = [name for name in reader.fieldnames if name != "dataSource"] + ["dataSource"]
        rows = [{**row, "dataSource": row.get("dataSource") or SOURCE_EXISTING} for row in reader]
    known = {row["issuer_id"] for row in rows}
    prices = read_prices(extraction / "prices_close.csv.gz")
    with gzip.open(extraction / "universe.csv.gz", "rt", encoding="utf-8", newline="") as file:
        tickers = list(csv.DictReader(file))
    added = [
        new_row(info["ticker"], info, prices[info["ticker"]])
        for info in sorted(tickers, key=lambda info: info["ticker"])
        if info["ticker"] not in known and prices.get(info["ticker"])
    ]
    with universe_path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows + added)
    return len(rows), len(added)


if __name__ == "__main__":
    existing, added = extend()
    print(f"{existing} lignes conservées, {added} ajoutées, {existing + added} au total.")

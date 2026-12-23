"""Routes A et B de l'API du moteur long/short STOXX 600 (contrat : backend/API.md).

A et B sont celles en service depuis le 23 décembre 2026 (engine/candidate.py). Les séries viennent de
long_short_stoxx600/resultats/rets_v3.csv (module moteur quotidien exact) ; turnover et spread du future,
qui n'y figurent pas, viennent du même module (`summary`). Le Sharpe en validation glissante est celui de la
matrice élargie (resultats/analyse_criteres_v4.txt), net du biais du survivant.
Unités : rendements mensuels en décimal ; nom en `Pct` = % ; montants en EUR.
"""
import csv
import gzip
import functools
import json
import math
from pathlib import Path
from urllib.parse import parse_qs

from . import live_engine
from .errors import ApiError  # noqa: F401  (réexportée : les tests et server.py l’importent d’ici)

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / "long_short_stoxx600"
RETS = PROJECT / "resultats" / "rets_v3.csv"
POSITIONS = PROJECT / "resultats" / "positions_v3.json"
GRID = PROJECT / "resultats" / "grille_v3.json"
EXTENDED_GRID = PROJECT / "resultats" / "grille_v4.json"
BENCHMARK = PROJECT / "data" / "stoxx600_extraction" / "benchmark_monthly.csv.gz"
OUTPUT = ROOT / "dist" / "api"

IDS = ("A", "B")

# Scénario de frais de rets_v3.csv (fiche, p. 9) et bornes acceptées (frontend/strategies/api.ts).
DEFAULTS = {"spread_bps": 4.0, "repo_bps": 40.0, "index_div_pct": 0.0, "capital_eur": 100e6}
BOUNDS = {"spread_bps": (0.0, 10.0), "repo_bps": (30.0, 100.0), "index_div_pct": (0.0, 6.0)}

# Dividende ajouté à l'indice : 0, car la série de couverture (ETF) est déjà dividendes réinvestis.

# Données absentes de rets_v3.csv : module moteur (`summary`, 23 décembre 2026) et, pour walkForwardSharpe,
# resultats/analyse_criteres_v4.txt (règle « meilleur Sharpe », matrice complète, corrigé du biais du survivant ;
# brut : 1,22 pour A et 1,12 pour B).
FICHE = {
    "A": {
        "name": "Stratégie A (Sharpe)",
        "turnover": 15.01,  # × capital par an, achats + ventes
        "hedgePct": 0.0,  # spread du future, % du capital par an : moins de 0,005 %, le bêta des deux jambes s'annule presque
        "walkForwardSharpe": 0.89,
        "volTargetPct": None,
    },
    "B": {
        "name": "Stratégie B (Sharpe + drawdown limité)",
        "turnover": 13.51,
        "hedgePct": 0.0,
        "walkForwardSharpe": 0.73,
        "volTargetPct": 6,
    },
}

# Paramètres communs à A et B (engine/candidate.py ; backend/API.md, clé de candidat).
PARAMS = {
    "pillarWeights": {"lowRisk": 35, "dividendYield": 30, "momentum": 35},
    "longCount": 60,
    "shortCount": 60,
    "weighting": "inverse de la volatilité",
    "maxWeightPct": 10,
    "rebalancing": "mensuel",
    "hedge": "short au bêta de la jambe longue, future sur l'indice pour l'écart restant",
    "circuitBreakerPct": None,
    "shortMaxWeightPct": 10,
    "sectorNeutral": True,  # scores comparés à ceux du même secteur
    "minCapBn": 1,  # capitalisation minimale à la date du signal, Md EUR
    "shortExposure": "beta",  # notionnel short réduit pour égaler le bêta de la jambe longue (« full » : 100 % du capital)
}
KEYS = {
    "A": "beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.none.n60.sec.cap1.xb",
    "B": "beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.vt6.n60.sec.cap1.xb",
}

SOURCE = {
    "provider": "Yahoo Finance",
    "extractedOn": "2026-12-09",
    "engine": "long_short_stoxx600/engine (moteur quotidien exact) : resultats/rets_v3.csv",
}
UNITS = {
    "returns": "rendement mensuel en décimal",
    "costs": "% du capital par an",
    "amounts": "EUR par an",
    "turnover": "× capital par an (achats + ventes)",
}
LIMITS = [
    "Sharpe en échantillon optimiste : critères et paramètres choisis en partie sur l'historique qui les évalue. "
    "En validation glissante sur la matrice élargie, net du biais du survivant : 0,89 (A) et 0,73 (B). 2019-2026 n'est plus une période de test vierge.",
    "Univers = composition actuelle du STOXX 600 (biais du survivant). Le short ne vaut que 47 % du capital en moyenne (A) : "
    "la stratégie est nette acheteuse et profite de ce biais. Net du biais, le Sharpe est de 1,21 (A) et 1,31 (B).",
    "La référence (benchmark) est l'indice maison, qui a le même biais : titres actuels pondérés par une capitalisation reconstituée, achat-conservation depuis 2010.",
    "Le bêta est mesuré contre l'indice maison ; la couverture reste un future sur le STOXX 600.",
    "Le pire mois de A (−7,9 %, novembre 2020) est un rebond général des titres risqués, vendus à découvert. Ni stop-loss intra-mois ni coût d'emprunt par titre.",
    "Le Sharpe net du biais est bien plus faible depuis 2019 (0,79 pour A, 0,82 pour B) qu'avant.",
    "stoxx600 : indice de prix ; stoxx600Tr : dividendes réinvestis (ETF, série du future) ; benchmark : indice maison.",
    "Frais recalculés sans le moteur : spread réparti au prorata de l'exposition mensuelle, repo sur le notionnel short du mois, "
    "turnover et couverture repris du moteur ; le dividende de l'indice vaut 0 %/an, car la référence contient déjà les dividendes.",
]


def _float(value, name):
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"Valeur non numérique pour {name} : {value!r}.") from None
    if not math.isfinite(number):
        raise ValueError(f"Valeur non finie pour {name}.")
    return number


def load_strategies(rets_path=RETS, benchmark_path=BENCHMARK, positions_path=POSITIONS):
    """Lit rets_v3.csv, le STOXX 600 dividendes réinvestis (ETF) de benchmark_monthly.csv.gz et,
    s'il existe, positions_v3.json (positions mensuelles et attribution, module moteur)."""
    with rets_path.open(encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file, strict=True))
    required = {"date", "A", "B", "BENCH", "STOXX600", "STOXX600_PRIX", "RF", "A_f", "B_f", "A_short", "B_short", "A_corr", "B_corr"}
    if not rows or not required.issubset(rows[0]):
        raise ValueError(f"{rets_path.name} ne contient pas les colonnes {sorted(required)}.")
    months = [row["date"] for row in rows]
    if months != sorted(set(months)):
        raise ValueError(f"Mois en double ou non triés dans {rets_path.name}.")
    column = lambda name: [_float(row[name], f"{name} ({row['date']})") for row in rows]

    with gzip.open(benchmark_path, "rt", encoding="utf-8", newline="") as file:
        levels = {row["date"][:7]: _float(row["stoxx600_tr_etf"], "stoxx600_tr_etf") for row in csv.DictReader(file)}
    previous = {month: _previous_month(month) for month in months}
    missing = [m for m in months if m not in levels or previous[m] not in levels]
    if missing:
        raise ValueError(f"stoxx600_tr_etf manque pour {missing[:3]} dans {benchmark_path.name}.")

    return {
        "months": months,
        "returns": {"A": column("A"), "B": column("B")},
        # Facteur de réduction du risque (vol cible de B), appliqué aux deux jambes.
        "exposure": {"A": column("A_f"), "B": column("B_f")},
        # Notionnel short au rebalancement, en fraction du capital : assiette du repo.
        "short": {"A": column("A_short"), "B": column("B_short")},
        # Rendements nets du biais du survivant (engine/survivorship.py).
        "corrected": {"A": column("A_corr"), "B": column("B_corr")},
        # Indice de prix. La colonne STOXX600 est la série du moteur : le même ETF que stoxx600Tr, arrondi à 5 décimales.
        "stoxx600": column("STOXX600_PRIX"),
        "stoxx600Tr": [levels[m] / levels[previous[m]] - 1 for m in months],
        # Indice maison (référence et bêta) : titres actuels du STOXX 600, capitalisation reconstituée, achat-conservation.
        "benchmark": column("BENCH"),
        "riskFree": column("RF"),
        "positions": load_positions(positions_path, months),
    }


def load_positions(path, months):
    """positions_v3.json (export_positions_v3.py) ; None si absent. Ses mois doivent être ceux de rets_v3.csv."""
    if not path.is_file():
        return None
    body = json.loads(path.read_text(encoding="utf-8"))
    for strategy_id in IDS:
        s = body["strategies"][strategy_id]
        if s["months"] != months:
            raise ValueError(f"{path.name} : les mois de {strategy_id} diffèrent de ceux de rets_v3.csv. "
                             "Relancer long_short_stoxx600/resultats/export_positions_v3.py.")
        s["index"] = {month: i for i, month in enumerate(s["months"])}
    return body


def _previous_month(month):
    year, m = map(int, month.split("-"))
    return f"{year - 1}-12" if m == 1 else f"{year}-{m - 1:02d}"


# --- Statistiques (mêmes formules que frontend/strategies/calc.ts) -----------

def _mean(values):
    return sum(values) / len(values)


def _variance(values):
    mean = _mean(values)
    return sum((v - mean) ** 2 for v in values) / (len(values) - 1)


def sharpe(returns, risk_free):
    excess = [r - f for r, f in zip(returns, risk_free)]
    return _mean(excess) * 12 / (math.sqrt(_variance(excess)) * math.sqrt(12))


def sortino(returns, risk_free):
    """Excès moyen annualisé ÷ écart-type des seuls mois sous le taux sans risque."""
    excess = [r - f for r, f in zip(returns, risk_free)]
    return _mean(excess) * 12 / (math.sqrt(_mean([min(x, 0.0) ** 2 for x in excess])) * math.sqrt(12))


def annual_return(returns):
    return math.prod(1 + r for r in returns) ** (12 / len(returns)) - 1


def max_drawdown(returns):
    value, peak, worst = 1.0, 1.0, 0.0
    for r in returns:
        value *= 1 + r
        peak = max(peak, value)
        worst = min(worst, value / peak - 1)
    return worst


def beta(returns, market, risk_free):
    y = [r - f for r, f in zip(returns, risk_free)]
    x = [m - f for m, f in zip(market, risk_free)]
    mx, my = _mean(x), _mean(y)
    cov = sum((a - mx) * (b - my) for a, b in zip(x, y)) / (len(x) - 1)
    return cov / _variance(x)


# --- Frais -------------------------------------------------------------------

def cost_params(query):
    """Paramètres de frais d'une requête, avec valeurs par défaut et bornes. ApiError 400 si invalide."""
    values = parse_qs(query, keep_blank_values=True)
    params = {}
    for name, default in DEFAULTS.items():
        raw = values.get(name, [None])[-1]
        try:
            params[name] = default if raw in (None, "") else _float(raw, name)
        except ValueError as error:
            raise ApiError(400, str(error)) from None
        if name in BOUNDS:
            low, high = BOUNDS[name]
            if not low <= params[name] <= high:
                raise ApiError(400, f"{name} doit être compris entre {low:g} et {high:g}.")
    if params["capital_eur"] <= 0:
        raise ApiError(400, "capital_eur doit être strictement positif.")
    if abs(params["index_div_pct"] - DEFAULTS["index_div_pct"]) > 1e-9:
        raise ApiError(400, "Le dividende de l'indice ne peut être changé qu'avec le moteur (issue #7) : "
                            "rets_v3.csv ne contient pas le notionnel de couverture. Valeur actuelle : 0 %/an (la référence contient déjà les dividendes).")
    return params


def costs(data, strategy_id, params):
    """Frais par poste (% du capital par an) et série nette recalculée.

    Spread = turnover × spread ; repo, part fixe = repo × notionnel short moyen ;
    repo, part ESTER = moyenne(ESTER × notionnel short) ; couverture = module moteur.
    La série nette part de rets_v3.csv (scénario 4 bps / 40 bps) et retire chaque mois l'écart de frais :
    l'écart de spread au prorata de l'exposition du mois, l'écart de repo × notionnel short du mois.
    """
    fiche = FICHE[strategy_id]
    exposure, short = data["exposure"][strategy_id], data["short"][strategy_id]
    mean_exposure = _mean(exposure)
    spread, repo = params["spread_bps"], params["repo_bps"]

    lines = {
        "spread": fiche["turnover"] * spread / 100,
        "repoMargin": repo / 100 * _mean(short),
        "repoEster": _mean([rf * x for rf, x in zip(data["riskFree"], short)]) * 12 * 100,
        "hedge": fiche["hedgePct"],
    }
    lines["total"] = sum(lines.values())

    d_spread = (spread - DEFAULTS["spread_bps"]) / 1e4 * fiche["turnover"] / 12
    d_repo = (repo - DEFAULTS["repo_bps"]) / 1e4 / 12
    net = [
        r - d_spread * e / mean_exposure - d_repo * x
        for r, e, x in zip(data["returns"][strategy_id], exposure, short)
    ]
    capital = params["capital_eur"]
    return {
        **_envelope(),
        "strategy": strategy_id,
        "params": {
            "spreadBps": spread,
            "repoBps": repo,
            "indexDivPct": params["index_div_pct"],
            "capitalEur": capital,
        },
        "costs": {name: {"pctPerYear": pct, "eurPerYear": pct / 100 * capital} for name, pct in lines.items()},
        "turnover": fiche["turnover"],
        "sharpe": sharpe(net, data["riskFree"]),
        "annualReturn": annual_return(net),
        "months": data["months"],
        "netReturns": net,
    }


# --- Réponses ----------------------------------------------------------------

def _envelope():
    return {"source": SOURCE, "units": UNITS, "limits": LIMITS}


def strategies_response(data):
    summaries = []
    for strategy_id in IDS:
        returns, fiche = data["returns"][strategy_id], FICHE[strategy_id]
        default_costs = costs(data, strategy_id, DEFAULTS)
        summaries.append({
            "id": strategy_id,
            "key": KEYS[strategy_id],
            "name": fiche["name"],
            "params": {**PARAMS, "volTargetPct": fiche["volTargetPct"]},
            "stats": {
                "sharpe": sharpe(returns, data["riskFree"]),
                "sharpeCorrected": sharpe(data["corrected"][strategy_id], data["riskFree"]),
                "sortino": sortino(returns, data["riskFree"]),
                "annualReturn": annual_return(returns),
                "volatility": math.sqrt(_variance(returns)) * math.sqrt(12),
                "maxDrawdown": max_drawdown(returns),
                "beta": beta(returns, data["benchmark"], data["riskFree"]),
                "turnover": fiche["turnover"],
                "totalCostPct": default_costs["costs"]["total"]["pctPerYear"],
                "walkForwardSharpe": fiche["walkForwardSharpe"],
            },
        })
    return {**_envelope(), "strategies": summaries}


def series_response(data, strategy_id):
    return {
        **_envelope(),
        "strategy": strategy_id,
        "engine": "daily-exact",
        "months": data["months"],
        "returns": data["returns"][strategy_id],
        "stoxx600": data["stoxx600"],
        "stoxx600Tr": data["stoxx600Tr"],
        "benchmark": data["benchmark"],
        "riskFree": data["riskFree"],
        **({"attribution": _attribution(data, strategy_id)} if data.get("positions") else {}),
    }


def _attribution(data, strategy_id):
    return data["positions"]["strategies"][strategy_id]["attribution"]


# --- Positions (positions_v3.json) --------------------------------------------

POSITION_UNITS = {
    "weightPct": "% du capital au rebalancement",
    "returnEur": "rendement du titre sur le mois de détention, décimal, en devise locale (moteur en devise locale, issue #17)",
    "contribution": "décimal du capital",
    "score": "z-score",
    "notionalPct": "% du capital, positif = indice acheté",
}


def _positions_envelope(data):
    return _envelope_of(data["positions"], "resultats/positions_v3.json")


def _envelope_of(p, origin):
    return {"source": {**p["source"], "engine": p["source"]["engine"] + " : " + origin},
            "units": POSITION_UNITS, "limits": LIMITS}


def positions_index(data, strategy_id):
    return {**_positions_envelope(data), "strategy": strategy_id,
            "months": data["positions"]["strategies"][strategy_id]["months"]}


def _sides(month_rows):
    return {row[0]: "long" if row[1] > 0 else "short" for row in month_rows}


def positions_month(data, strategy_id, month):
    """Lignes du mois de détention `month`, entrées et sorties, couverture. ApiError 404 si mois inconnu."""
    return _month(data["positions"], strategy_id, month, _positions_envelope(data))


def _month(p, strategy_id, month, envelope):
    s = p["strategies"][strategy_id]
    k = s["index"].get(month)
    if k is None:
        raise ApiError(404, f"Mois inconnu : {month}. Mois disponibles : {s['months'][0]} à {s['months'][-1]}.")
    stocks, rows = p["stocks"], s["holdings"][k]
    sides = _sides(rows)
    before = _sides(s["holdings"][k - 1]) if k > 0 else {}

    def months_held(j):
        n, i = 1, k - 1
        while i >= 0 and _sides(s["holdings"][i]).get(j) == sides[j]:
            n, i = n + 1, i - 1
        return n

    holdings = [{
        "ticker": stocks["ticker"][j], "name": stocks["name"][j], "sector": stocks["sector"][j],
        "country": stocks["country"][j], "currency": stocks["currency"][j], "side": sides[j],
        "weightPct": round(abs(w) * 100, 4), "score": score,
        "pillarScores": {"lowRisk": lv, "dividendYield": dy, "momentum": mo},
        "returnEur": ret, "contribution": contribution, "monthsHeld": months_held(j),
    } for j, w, ret, contribution, score, lv, dy, mo in rows]
    long_pct = sum(h["weightPct"] for h in holdings if h["side"] == "long")
    short_pct = sum(h["weightPct"] for h in holdings if h["side"] == "short")
    moves = lambda a, b: [{"ticker": stocks["ticker"][j], "name": stocks["name"][j], "side": a[j]}
                          for j in sorted(a, key=lambda j: stocks["ticker"][j]) if b.get(j) != a[j]]
    h = s["hedge"]
    return {
        **envelope,
        "strategy": strategy_id,
        "month": month,
        "rebalanceDate": s["rebalanceDates"][k],
        "holdings": holdings,
        "entered": moves(sides, before),
        "exited": moves(before, sides),
        "hedge": {"beta": h["beta"][k], "kappa": h["kappa"][k], "notionalPct": round(h["notional"][k] * 100, 4)},
        "exposure": s["exposure"][k],
        "summary": {"longPct": round(long_pct, 4), "shortPct": round(short_pct, 4), "grossPct": round(long_pct + short_pct, 4),
                    "netPct": round(long_pct - short_pct, 4), "count": len(holdings)},
    }


# --- Grille et candidats hors A et B (module moteur, calcul à la demande) ----------

@functools.lru_cache(maxsize=2)
def _grid(path=GRID):
    return json.loads(path.read_text(encoding="utf-8"))


def grid_response():
    """Grille du notebook v3 (format fixé, issue #16). `selected` y désigne le choix du notebook, en service jusqu'au 23 décembre 2026."""
    if not GRID.is_file():
        raise ApiError(404, "Grille absente : lancer long_short_stoxx600/resultats/export_grille_v3.py.")
    return _grid()


def extended_grid_response():
    """Matrice élargie du 22 décembre 2026, au même format, avec sharpeCorrected et sortino (backend/API.md)."""
    if not EXTENDED_GRID.is_file():
        raise ApiError(404, "Matrice élargie absente : lancer long_short_stoxx600/resultats/export_grille_v4.py.")
    return _grid(EXTENDED_GRID)


def _month_param(query):
    month = parse_qs(query).get("month", [None])[-1]
    if month is not None and (len(month) != 7 or month[4] != "-" or not (month[:4] + month[5:]).isdigit()):
        raise ApiError(400, f"Mois invalide : {month!r}. Format attendu : AAAA-MM.")
    return month


def candidate_params(query):
    """spread_bps (défaut 4) et cap_pct (défaut 10), comme les réglages de l'onglet Paramètres."""
    values = parse_qs(query)
    out = {}
    for name, default, (low, high) in (("spread_bps", DEFAULTS["spread_bps"], live_engine.SPREAD_BOUNDS),
                                       ("cap_pct", 10.0, live_engine.CAP_BOUNDS)):
        try:
            value = _float(values.get(name, [default])[-1], name)
        except ValueError as error:
            raise ApiError(400, str(error)) from None
        if not low <= value <= high:
            raise ApiError(400, f"{name} doit être compris entre {low:g} et {high:g}.")
        out[name] = value
    return out


def candidate_route(data, key, resource, query):
    """Série et positions d'un candidat quelconque de la grille, au spread et au plafond choisis."""
    if resource not in ("series", "positions"):
        raise ApiError(404, f"Pour un candidat hors A et B, seules series et positions sont calculées (pas {resource}).")
    params = candidate_params(query)
    body = live_engine.candidate_positions(key, params["spread_bps"], params["cap_pct"])
    s = body["strategies"][key]
    origin = f"calcul à la demande, spread {params['spread_bps']:g} bps, plafond {params['cap_pct']:g} %"
    if resource == "positions":
        month = _month_param(query)
        envelope = _envelope_of(body, origin)
        if month is None:
            return {**envelope, "strategy": key, "months": s["months"]}
        return _month(body, key, month, envelope)
    by_month = {m: i for i, m in enumerate(data["months"])}
    missing = [m for m in s["months"] if m not in by_month]
    if missing:
        raise ApiError(500, f"Mois du candidat absents de rets_v3.csv : {missing[:3]}.")
    pick = lambda values: [values[by_month[m]] for m in s["months"]]
    return {
        **_envelope(),
        "source": {**body["source"], "engine": body["source"]["engine"] + " : " + origin},
        "strategy": key,
        "engine": "daily-exact",
        "params": s["params"],
        "months": s["months"],
        "returns": s["attribution"]["returns"],
        "stoxx600": pick(data["stoxx600"]),
        "stoxx600Tr": pick(data["stoxx600Tr"]),
        "benchmark": pick(data["benchmark"]),
        "riskFree": pick(data["riskFree"]),
        "attribution": s["attribution"],
    }


def universe_response():
    return {**_envelope(), "available": False}


def handle(data, path, query=""):
    """Route une requête GET de l'API du moteur. Renvoie (statut, corps) ; corps = {"error": …} si statut ≠ 200."""
    try:
        return 200, _route(data, path.rstrip("/"), query)
    except ApiError as error:
        return error.status, {"error": str(error)}


def _route(data, path, query):
    if path == "/api/strategies":
        return strategies_response(data)
    if path == "/api/universe":
        return universe_response()
    if path == "/api/grid":
        return grid_response()
    if path == "/api/grid/extended":
        return extended_grid_response()
    parts = path.split("/")
    if path == "/api/compositions" or (len(parts) in (5, 6) and parts[:3] == ["", "api", "strategies"] and parts[4] == "composition"):
        from . import compositions
        if path == "/api/compositions":
            return compositions.index_response(data)
        return compositions.composition_response(data, parts[3], parts[5] if len(parts) == 6 else None)
    if len(parts) == 5 and parts[:3] == ["", "api", "strategies"]:
        ref, resource = parts[3], parts[4]
        if ref not in IDS:
            return candidate_route(data, ref, resource, query)
        if resource == "series":
            return series_response(data, ref)
        if resource == "costs":
            return costs(data, ref, cost_params(query))
        if resource == "positions":
            if not data.get("positions"):
                raise ApiError(404, "Positions absentes : lancer long_short_stoxx600/resultats/export_positions_v3.py.")
            month = parse_qs(query).get("month", [None])[-1]
            if month is None:
                return positions_index(data, ref)
            if len(month) != 7 or month[4] != "-" or not (month[:4] + month[5:]).isdigit():
                raise ApiError(400, f"Mois invalide : {month!r}. Format attendu : AAAA-MM.")
            return positions_month(data, ref, month)
    raise ApiError(404, "Ressource introuvable")


def encode(body):
    return json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def export_strategies(data, folder=OUTPUT):
    """JSON statiques de la démo publiée (prerecorded), lus par frontend/strategies/api.ts."""
    files = {
        "strategies.json": strategies_response(data),
        "universe.json": universe_response(),
    }
    for strategy_id in IDS:
        files[f"strategies/{strategy_id}/series.json"] = series_response(data, strategy_id)
        files[f"strategies/{strategy_id}/costs.json"] = costs(data, strategy_id, DEFAULTS)
        if data.get("positions"):
            files[f"strategies/{strategy_id}/positions.json"] = positions_index(data, strategy_id)
            for month in data["positions"]["strategies"][strategy_id]["months"]:
                files[f"strategies/{strategy_id}/positions/{month}.json"] = positions_month(data, strategy_id, month)
    from . import compositions
    files.update(compositions.export(data))
    for name, body in files.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(encode({**body, "prerecorded": True}))
    return sorted(files)

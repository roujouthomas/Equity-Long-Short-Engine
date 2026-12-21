"""Composition figée d'une stratégie : série, attribution et positions de tous les mois, en une réponse.

Une fois les paramètres figés dans l'onglet Paramètres (clé du candidat, spread, plafond par titre),
le front charge la composition une seule fois, puis change de mois sans autre appel.

Route : GET /api/strategies/{ref}/composition/s{spread}-c{plafond}, par exemple
/api/strategies/A/composition/s4-c10 ; sans le dernier segment, spread 4 bps et plafond 10 %.
Index : GET /api/compositions (compositions disponibles sans le moteur).

Trois sources, dans cet ordre :
1. A et B au réglage par défaut : resultats/positions_v3.json et rets_v3.csv (sans numpy) ;
2. un fichier figé de resultats/compositions/ (sans numpy, publié avec la démo GitHub Pages) ;
3. sinon, le module moteur à la demande (numpy et pandas, backend local seulement).

Figer un candidat (écrit le fichier, à versionner pour la démo publiée) :
    python3 -m backend --freeze <clé|A|B> [--spread-bps 4] [--cap-pct 10]

Unités : poids et montants en % du capital (`Pct`), rendements et contributions en décimal ;
rendements des titres en devise locale (issue #17).
"""
from datetime import date
import gzip
import json
import math
import re
from pathlib import Path

from . import live_engine
from . import strategies as api
from .errors import ApiError

FROZEN_DIR = api.PROJECT / "resultats" / "compositions"
DEFAULT = (api.DEFAULTS["spread_bps"], 10.0)
TOKEN = re.compile(r"^s(\d+(?:\.\d+)?)-c(\d+(?:\.\d+)?)$")

COMPOSITION_UNITS = {
    **api.POSITION_UNITS,
    "returns": "rendement mensuel net de frais, décimal",
    "attribution": "décimal du capital ; long + short + hedge + riskFree − repo − costs = returns (arrondi à 1e-6)",
    "stats": "Sharpe en excès du taux sans risque ; rendement, volatilité et max drawdown annualisés en décimal",
}


def token(spread_bps, cap_pct):
    """Segment de route et de nom de fichier : s4-c10, s4.5-c7.5."""
    return f"s{spread_bps:g}-c{cap_pct:g}"


def parse_token(text):
    """s{spread}-c{plafond} → (spread en bps, plafond en %). ApiError 400 si invalide ou hors bornes."""
    if text is None:
        return DEFAULT
    match = TOKEN.match(text)
    if not match:
        raise ApiError(400, f"Paramètres de composition invalides : {text!r}. Format attendu : s<spread bps>-c<plafond %>, par exemple s4-c10.")
    spread, cap = float(match.group(1)), float(match.group(2))
    for name, value, (low, high) in (("spread", spread, live_engine.SPREAD_BOUNDS), ("plafond", cap, live_engine.CAP_BOUNDS)):
        if not low <= value <= high:
            raise ApiError(400, f"Le {name} doit être compris entre {low:g} et {high:g}.")
    return spread, cap


def key_of(ref):
    return api.KEYS.get(ref, ref)


def frozen_path(ref, spread_bps, cap_pct, folder=None):
    return Path(folder or FROZEN_DIR) / f"{key_of(ref)}.{token(spread_bps, cap_pct)}.json.gz"


def _read_frozen(path):
    with gzip.open(path, "rt", encoding="utf-8") as file:
        return json.load(file)


def _stats(returns, data):
    return {
        "sharpe": api.sharpe(returns, data["riskFree"]),
        "annualReturn": api.annual_return(returns),
        "volatility": math.sqrt(api._variance(returns)) * math.sqrt(12),
        "maxDrawdown": api.max_drawdown(returns),
        "beta": api.beta(returns, data["benchmark"], data["riskFree"]),
    }


def build(data, ref, body, sid, spread_bps, cap_pct, origin, frozen_on=None, returns=None):
    """Réponse complète à partir d'un corps au format positions_v3.json (stratégie `sid`).

    `returns` : rendements à servir à la place de ceux de l'attribution (A et B : ceux de rets_v3.csv, comme /series)."""
    s = dict(body["strategies"][sid])
    s["index"] = {month: i for i, month in enumerate(s["months"])}
    body = {**body, "strategies": {sid: s}}
    by_month = {m: i for i, m in enumerate(data["months"])}
    missing = [m for m in s["months"] if m not in by_month]
    if missing:
        raise ApiError(500, f"Mois de la composition absents de rets_v3.csv : {missing[:3]}.")
    pick = lambda values: [values[by_month[m]] for m in s["months"]]
    envelope = {"source": {**body["source"], "engine": body["source"]["engine"] + " : " + origin},
                "units": COMPOSITION_UNITS, "limits": api.LIMITS}
    returns = s["attribution"]["returns"] if returns is None else returns
    strip = lambda month: {k: v for k, v in api._month(body, sid, month, {}).items() if k != "strategy"}
    return {
        **envelope,
        "strategy": ref,
        "key": key_of(ref),
        "params": {"spreadBps": spread_bps, "capPct": cap_pct},
        "engine": "daily-exact",
        "frozen": frozen_on is not None,
        "frozenOn": frozen_on,
        "stats": _stats(returns, data),
        "series": {
            "months": s["months"],
            "returns": returns,
            "stoxx600": pick(data["stoxx600"]),
            "stoxx600Tr": pick(data["stoxx600Tr"]),
            "benchmark": pick(data["benchmark"]),
            "riskFree": pick(data["riskFree"]),
            "attribution": s["attribution"],
        },
        "positions": [strip(month) for month in s["months"]],
    }


def composition_response(data, ref, text=None, folder=None):
    spread, cap = parse_token(text)
    origin = f"spread {spread:g} bps, plafond {cap:g} %"
    if ref in api.IDS and (spread, cap) == DEFAULT and data.get("positions"):
        return build(data, ref, data["positions"], ref, spread, cap, "resultats/positions_v3.json et rets_v3.csv, " + origin,
                     returns=data["returns"][ref])
    path = frozen_path(ref, spread, cap, folder)
    if path.is_file():
        stored = _read_frozen(path)
        return build(data, ref, stored["body"], stored["sid"], spread, cap,
                     f"composition figée le {stored['frozenOn']} (resultats/compositions/{path.name}), {origin}", stored["frozenOn"])
    key = key_of(ref)
    live_engine.parse(key)
    body = live_engine.candidate_positions(key, spread, cap)
    return build(data, ref, body, key, spread, cap, "calcul à la demande, " + origin)


def freeze(data, ref, spread_bps=DEFAULT[0], cap_pct=DEFAULT[1], folder=None, today=None):
    """Calcule la composition avec le module moteur et l'écrit dans resultats/compositions/. Renvoie le chemin."""
    spread, cap = parse_token(token(spread_bps, cap_pct))
    if ref in api.IDS and (spread, cap) == DEFAULT:
        raise ApiError(400, f"{ref} au spread de {spread:g} bps et au plafond de {cap:g} % est déjà servie (positions_v3.json) : rien à figer.")
    key = key_of(ref)
    live_engine.parse(key)
    body = live_engine.candidate_positions(key, spread, cap)
    frozen_on = (today or date.today()).isoformat()
    stored = {"ref": ref, "sid": key, "params": {"spreadBps": spread, "capPct": cap}, "frozenOn": frozen_on,
              "body": {k: v for k, v in body.items()}}
    stored["body"]["strategies"] = {key: {k: v for k, v in body["strategies"][key].items() if k != "index"}}
    build(data, ref, stored["body"], key, spread, cap, "contrôle avant écriture", frozen_on)
    path = frozen_path(ref, spread, cap, folder)
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt", encoding="utf-8") as file:
        json.dump(stored, file, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return path


def frozen_list(folder=None):
    """[(ref, spread, cap, frozenOn)] des fichiers figés, triés par nom."""
    out = []
    for path in sorted(Path(folder or FROZEN_DIR).glob("*.json.gz")):
        stored = _read_frozen(path)
        p = stored["params"]
        out.append((stored["ref"], p["spreadBps"], p["capPct"], stored["frozenOn"]))
    return out


def index_response(data, folder=None):
    """Compositions servies sans le moteur : A et B au réglage par défaut, puis les fichiers figés."""
    entries = [(ref, *DEFAULT, None) for ref in api.IDS if data.get("positions")] + frozen_list(folder)
    return {
        **api._envelope(),
        "compositions": [{
            "strategy": ref, "key": key_of(ref), "params": {"spreadBps": spread, "capPct": cap},
            "path": f"api/strategies/{ref}/composition/{token(spread, cap)}", "frozen": frozen_on is not None, "frozenOn": frozen_on,
        } for ref, spread, cap, frozen_on in entries],
    }


def export(data, folder=None):
    """Fichiers statiques de la démo publiée : {chemin relatif à dist/api : corps}."""
    files = {"compositions.json": index_response(data, folder)}
    for entry in files["compositions.json"]["compositions"]:
        p = entry["params"]
        text = token(p["spreadBps"], p["capPct"])
        files[f"strategies/{entry['strategy']}/composition/{text}.json"] = composition_response(data, entry["strategy"], text, folder)
    return files

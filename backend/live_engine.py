"""Calcul à la demande d'un candidat de la grille avec le module moteur (long_short_stoxx600/engine).

Le reste du backend est en Python standard. Ce module importe numpy et pandas seulement au premier
appel : sans eux, l'API répond 503 pour un candidat hors A et B, et A et B restent servis par les
fichiers pré-calculés (issue #15). Le moteur est chargé une fois (≈ 3 s), puis chaque candidat
prend ≈ 0,1 s ; les derniers résultats restent en cache.
"""
from functools import lru_cache
import threading

from .errors import ApiError

_lock = threading.Lock()
_engine = None

# Bornes acceptées, comme l'onglet Paramètres : spread de 0 à 10 bps, plafond par titre de 1 à 100 %.
SPREAD_BOUNDS = (0.0, 10.0)
CAP_BOUNDS = (1.0, 100.0)


def _load():
    global _engine
    with _lock:
        if _engine is None:
            try:
                from long_short_stoxx600.engine import load_engine
            except ImportError as error:
                raise ApiError(503, "Le calcul d'un candidat demande numpy et pandas dans le Python qui lance le backend "
                                    "(python3 -m pip install numpy pandas, puis relancer npm run dev ; issue #15). "
                                    f"Seules A et B sont pré-calculées. Détail : {error}.") from None
            _engine = load_engine()
        return _engine


def parse(key):
    """Clé de candidat → Candidate. ApiError 400 si la clé est hors grille, 503 sans numpy et pandas."""
    _load()
    from long_short_stoxx600.engine import parse_key
    try:
        return parse_key(key)
    except ValueError as error:
        raise ApiError(400, str(error)) from None


@lru_cache(maxsize=16)
def candidate_positions(key, spread_bps, cap_pct):
    """Corps au format de positions_v3.json, avec une seule stratégie, identifiée par sa clé."""
    # _load() d'abord : sans numpy, l'import du module moteur lèverait ImportError hors de son 503.
    engine = _load()
    from long_short_stoxx600.engine.positions import positions_body
    body = positions_body(engine, {key: parse(key)}, spread_bps=spread_bps, position_cap=cap_pct / 100)
    s = body["strategies"][key]
    s["index"] = {month: i for i, month in enumerate(s["months"])}
    s["params"] = {"spreadBps": spread_bps, "capPct": cap_pct}
    return body

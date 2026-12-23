"""Moteur long/short bêta-neutre STOXX 600, extrait du notebook long_short_engine_v3.ipynb (§21 à §26).

Fonctions sans état global : le marché et la couverture sont préparés une fois (`load_engine`),
puis chaque candidat est simulé par `run`. Hypothèses et unités : voir config.py et
backend/API.md. Exige numpy et pandas (issue #15).
"""
from .candidate import A, A_V3, B, B_V3, STRATEGIES, STRATEGIES_V3, Candidate, parse_key
from .config import DEFAULT_CONFIG, EngineConfig
from .core import Engine, RunResult, load_engine, run, summary
from .data import DEFAULT_DATA_DIR, EXTRACTED_ON, PROVIDER

__all__ = ["A", "B", "A_V3", "B_V3", "STRATEGIES", "STRATEGIES_V3", "Candidate", "parse_key", "DEFAULT_CONFIG", "EngineConfig", "Engine", "RunResult",
           "load_engine", "run", "summary", "DEFAULT_DATA_DIR", "EXTRACTED_ON", "PROVIDER"]

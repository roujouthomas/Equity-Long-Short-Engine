"""Exporte les positions mensuelles de A et B et l'attribution de leur rendement : positions_v3.json.

Lu par l'API (backend/strategies.py, routes /positions et `attribution` de /series) et par la
démo du front. Le backend reste en Python standard : seul ce script a besoin de numpy et pandas
(module long_short_stoxx600/engine, issue #15).

    python3 long_short_stoxx600/resultats/export_positions_v3.py

Unités : poids, rendements et contributions en décimal (0,01 = 1 %) ; poids signés (short < 0),
fraction du capital au rebalancement, après facteur de risque de B ; rendements des titres en
devise locale (réglage par défaut du moteur, issue #17) ; scores = z-scores.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from long_short_stoxx600.engine import STRATEGIES, load_engine  # noqa: E402
from long_short_stoxx600.engine.positions import positions_body  # noqa: E402

OUTPUT = Path(__file__).with_name("positions_v3.json")


def export(engine):
    return positions_body(engine, STRATEGIES)


if __name__ == "__main__":
    body = export(load_engine())
    OUTPUT.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    print(f"{OUTPUT.name} : {OUTPUT.stat().st_size / 1e6:.2f} Mo, {len(body['stocks']['ticker'])} titres")

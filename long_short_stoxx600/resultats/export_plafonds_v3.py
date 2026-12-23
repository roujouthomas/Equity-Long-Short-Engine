"""Ajoute à grille_v3.json les chiffres du moteur quotidien exact pour les A et B du notebook, selon le plafond par titre.

La grille (export_grille_v3.py) est en approximation mensuelle, avec un plafond de 10 % par titre.
Ce script simule A_V3 et B_V3, les stratégies que le notebook choisit dans cette grille (en service jusqu'au 23 décembre 2026), avec le module moteur (long_short_stoxx600/engine, identique au notebook v3)
pour plusieurs plafonds, et écrit le bloc `dailyExact` de GridResponse (frontend/types.ts).
À 10 %, il retrouve le notebook : Sharpe 1,11 (A) et 1,15 (B).

Usage (numpy et pandas requis, comme le module moteur) :
    python3 long_short_stoxx600/resultats/export_plafonds_v3.py
"""
import json
import sys
import time
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RACINE))

from long_short_stoxx600.engine import DEFAULT_CONFIG, STRATEGIES_V3, load_engine, summary  # noqa: E402

SORTIE = Path(__file__).with_name("grille_v3.json")
# Plafonds proposés au PM, en % du capital par titre. 10 % = moteur de la fiche.
PLAFONDS_PCT = [5, 7.5, 10, 15, 20]


def stats(s):
    st = s["stats"]
    return {
        "sharpe": round(float(st["sharpe"]), 3),
        "annualReturn": round(float(st["ret"]), 4),
        "volatility": round(float(st["vol"]), 4),
        "maxDrawdown": round(float(st["maxdd"]), 4),
        "beta": round(float(st["beta"]), 3),
        "turnover": round(float(s["turnover"]), 2),
        "totalCostPct": round(float(s["costsPct"]["total"]), 3),
    }


def main():
    grille = json.loads(SORTIE.read_text(encoding="utf-8"))
    par = {sid: [] for sid in STRATEGIES_V3}
    for cap in PLAFONDS_PCT:
        t = time.time()
        eng = load_engine(cfg=DEFAULT_CONFIG.with_(position_cap=cap / 100))
        for sid, cand in STRATEGIES_V3.items():
            par[sid].append(stats(summary(eng, cand)))
        print(f"plafond {cap} % : A {par['A'][-1]['sharpe']}, B {par['B'][-1]['sharpe']} ({time.time() - t:.0f} s)", file=sys.stderr, flush=True)
    grille["dailyExact"] = {
        "engine": "daily-exact",
        "source": "long_short_stoxx600/engine (module moteur, notebook v3 §21-26), frais par défaut",
        "capsPct": PLAFONDS_PCT,
        "referenceCapPct": DEFAULT_CONFIG.position_cap * 100,
        "stats": par,
    }
    SORTIE.write_text(json.dumps(grille, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    main()

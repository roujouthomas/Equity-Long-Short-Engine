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

import numpy as np  # noqa: E402

from long_short_stoxx600.engine import EXTRACTED_ON, PROVIDER, STRATEGIES, load_engine, run  # noqa: E402
from long_short_stoxx600.engine.market import score_np  # noqa: E402

OUTPUT = Path(__file__).with_name("positions_v3.json")


def r6(x):
    return round(float(x), 6)


def r4(x):
    x = float(x)
    return None if not np.isfinite(x) else round(x, 4)


def export(engine):
    m = engine.market
    held = set()
    strategies = {}
    for sid, cand in STRATEGIES.items():
        res = run(engine, cand)
        mo, sim = res.monthly, res.sim
        score = score_np(m, cand.weights, cand.low_risk, cand.momentum)
        lv, dy, mm = m.lv_z[cand.low_risk], m.dy_z, m.mo_z[cand.momentum]
        holdings = []
        for k, row in enumerate(sim.rows):
            t, c = sim.targets[k], sim.contrib[k]
            idx = np.flatnonzero(t)
            held.update(int(j) for j in idx)
            holdings.append([[int(j), r6(t[j]), r6(m.trv[row, j]), r6(c[j]), r4(score[row, j]),
                              r4(lv[row, j]), r4(dy[row, j]), r4(mm[row, j])]
                             for j in idx[np.argsort(-t[idx])]])
        f = mo["f"].values
        costs = mo["tc_rebal"] + mo["trim_cost"] + mo["hedge_tc"]
        strategies[sid] = {
            "key": cand.key,
            "months": [d.strftime("%Y-%m") for d in mo.index],
            "rebalanceDates": [m.sig[row].strftime("%Y-%m-%d") for row in sim.rows],
            "exposure": [r6(x) for x in f],
            "hedge": {
                # Bêta ex ante du portefeuille (avant κ et avant couverture), κ, notionnel du future
                # en fraction du capital (positif = indice acheté, négatif = vendu).
                "beta": [r4(res.beta_ex_ante[row]) for row in sim.rows],
                "kappa": [r4(res.kappa[row]) for row in sim.rows],
                "notional": [r6(-res.hedge_beta[row] * fk) for row, fk in zip(sim.rows, f)],
            },
            "attribution": {
                "long": [r6(x) for x in mo["long_pnl"]],
                "short": [r6(x) for x in mo["short_pnl"]],
                "hedge": [r6(x) for x in mo["hedge"]],
                "riskFree": [r6(x) for x in mo["rf_pnl"]],
                "repo": [r6(x) for x in mo["repo"]],
                "costs": [r6(x) for x in costs],
                "returns": [r6(x) for x in mo["ret_total"]],
            },
            # Une liste par mois : [titre, poids, rendement du titre, contribution, score total,
            # score faible risque, score dividende, score momentum], du plus long au plus short.
            "holdings": holdings,
        }
    order = sorted(held, key=lambda j: m.tickers[j])
    remap = {j: i for i, j in enumerate(order)}
    for s in strategies.values():
        s["holdings"] = [[[remap[h[0]], *h[1:]] for h in month] for month in s["holdings"]]
    uni = m.inputs.universe
    meta = lambda j, col: None if uni is None or m.tickers[j] not in uni.index else str(uni.at[m.tickers[j], col])
    return {
        "source": {"provider": PROVIDER, "extractedOn": EXTRACTED_ON,
                   "engine": "long_short_stoxx600/engine (moteur quotidien exact, notebook v3 §22)"},
        "units": {
            "weight": "fraction du capital au rebalancement, short < 0",
            "return": "rendement du titre sur le mois de détention, devise locale, décimal",
            "contribution": "décimal du capital",
            "attribution": "décimal du capital ; long + short + hedge + riskFree − repo − costs = returns",
            "score": "z-score",
        },
        "benchmark": m.bench_name,
        "stocks": {
            "ticker": [m.tickers[j] for j in order],
            **{key: [meta(j, col) for j in order] for key, col in
               (("name", "name"), ("sector", "sector"), ("country", "country"), ("currency", "currency"))},
        },
        "strategies": strategies,
    }


if __name__ == "__main__":
    body = export(load_engine())
    OUTPUT.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    print(f"{OUTPUT.name} : {OUTPUT.stat().st_size / 1e6:.2f} Mo, {len(body['stocks']['ticker'])} titres")

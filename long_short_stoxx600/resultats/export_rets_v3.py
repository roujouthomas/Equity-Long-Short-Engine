"""Réécrit rets_v3.csv avec le module moteur : A et B en service (engine/candidate.py), au moteur quotidien exact.

    python3 long_short_stoxx600/resultats/export_rets_v3.py

Colonnes (rendements mensuels en décimal, mois AAAA-MM de fin de détention) :
A, B : rendement total après frais ; BENCH : indice maison (référence et bêta) ; STOXX600 : ETF STOXX 600
dividendes réinvestis (série du future de couverture) ; RF : taux sans risque ; A_f, B_f : facteur d'exposition
(réduction du risque) ; A_short, B_short : notionnel short au rebalancement, en fraction du capital ; A_corr, B_corr :
rendement total net du biais du survivant (engine/survivorship.py) ; STOXX600_PRIX : STOXX 600 indice de prix (colonne STOXX600 de prices_close).
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import pandas as pd  # noqa: E402

from long_short_stoxx600.engine import STRATEGIES, load_engine, run  # noqa: E402
from long_short_stoxx600.engine.survivorship import corrected_excess  # noqa: E402

OUTPUT = Path(__file__).with_name("rets_v3.csv")


def export(engine):
    res = {sid: run(engine, cand) for sid, cand in STRATEGIES.items()}
    m = {sid: r.monthly for sid, r in res.items()}
    a, b = m["A"], m["B"]
    if not a.index.equals(b.index):
        raise ValueError("A et B n'ont pas les mêmes mois")
    mk = engine.market
    px = mk.inputs.bench_px
    start = pd.DatetimeIndex(mk.hold["start"].values[mk.rows])
    end = pd.DatetimeIndex(mk.hold["end"].values[mk.rows])
    prix = pd.Series(px.asof(end).values / px.asof(start).values - 1, index=pd.DatetimeIndex(mk.dates))
    out = pd.DataFrame({"A": a["ret_total"], "B": b["ret_total"], "BENCH": a["bench"], "STOXX600": a["hedge_index"], "RF": a["rf"],
                        "A_f": a["f"], "B_f": b["f"], "A_short": a["short_exp"], "B_short": b["short_exp"],
                        **{f"{sid}_corr": corrected_excess(engine, r) + r.monthly["rf"].values for sid, r in res.items()},
                        "STOXX600_PRIX": prix.reindex(a.index).values}, index=a.index)
    out.index = out.index.strftime("%Y-%m")
    return out


if __name__ == "__main__":
    out = export(load_engine())
    out.round(5).to_csv(OUTPUT, index_label="date")
    print(f"{OUTPUT.name} : {len(out)} mois, {out.index[0]} → {out.index[-1]}")

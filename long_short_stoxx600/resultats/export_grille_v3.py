"""Exporte la grille des candidats du moteur v3 (sections 21 à 24) pour l'onglet « Paramètres » du front.

Le notebook calcule les 9 576 candidats (structure x jeu de poids des piliers) puis leur applique des
règles de réduction du risque, mais ne les enregistre nulle part. Ce script exécute les cellules de code
du notebook jusqu'à la section 24 incluse, dans le même ordre, puis écrit `grille_v3.json` à côté de lui.

Usage (numpy, pandas et matplotlib requis, comme pour le notebook) :

    cd long_short_stoxx600/data/stoxx600_extraction && gunzip -k *.csv.gz && cd -
    python3 long_short_stoxx600/resultats/export_grille_v3.py long_short_stoxx600/data/stoxx600_extraction

Puis, pour les chiffres exacts de A et B selon le plafond par titre (bloc dailyExact) :
    python3 long_short_stoxx600/resultats/export_plafonds_v3.py

Pour seulement recalculer les clés de candidat d’un export existant :
    python3 long_short_stoxx600/resultats/export_grille_v3.py --cles

Unités du JSON : rendements, volatilités et drawdowns en décimal annuel (0.1 = 10 %) ; Sharpe sans unité
(excès sur ESTER, annualisé) ; turnover en multiple du capital par an ; poids des piliers en %.
Les statistiques sont celles de l'approximation mensuelle qui sert au classement dans le notebook
(section 23), au spread de référence FIN_TC_BPS. Le moteur quotidien exact (section 25) donne des chiffres
un peu différents pour A et B : la fiche PDF cite ceux du moteur exact.
"""

import json
import os
import sys
import time
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

plt.show = lambda *a, **k: None

ICI = Path(__file__).resolve().parent
NOTEBOOK = ICI.parent / "notebooks" / "long_short_engine_v3.ipynb"
SORTIE = ICI / "grille_v3.json"
DERNIERE_CELLULE = 49  # section 24 : choix de A et B, frontière, validation glissante

# Règles de réduction du risque exportées (indices dans OVLS du notebook) : aucune, les trois cibles de vol,
# plus les règles de A et de B (coupe-circuit) si elles n'y sont pas.
# Le notebook cherche A et B dans toutes les règles (24) ; les autres ne sont pas exportées (taille du fichier).
POOLS = (0, 1, 2, 3)
POOLS_COUPE_CIRCUIT = ()

EXPORT = r'''
import json as _json
_dates = DATES
_half = np.asarray(_dates < pd.Timestamp("2019-01-01"))

def _tol(V):
    # seuil de |bêta| réellement appliqué par bmask (élargi aux 5 % les plus proches de 0 si besoin), arrondi vers le haut au millième
    a = np.abs(V["beta"]); t = BETA_TOL if (a <= BETA_TOL).mean() >= 0.05 else float(np.sort(a)[max(int(0.05 * len(a)) - 1, 0)])
    return float(np.ceil(t * 1000 - 1e-9) / 1000)

def _rule_key(ov):
    if ov is None: return "none"
    base = {"vol": lambda: f"vt{round(ov.p['target'] * 100)}", "dd": lambda: f"dd{round(ov.p['d0'] * 100)}-{round(ov.p['d1'] * 100)}"}.get(ov.kind, lambda: "")()
    cb = f"cb{round(ov.p['cb'] * 100)}" if ov.p.get("cb") else ""
    return "_".join(x for x in (base, cb) if x) or "none"

_EXP = list(EXPORT_POOLS)
for _o in [o for o, ov in enumerate(OVLS) if _rule_key(ov) in EXPORT_EXTRA_RULES] + [CA["o"], CB["o"]]:
    if _o not in _EXP: _EXP.append(_o)
EXPORT_POOLS = _EXP

def _r(a, d):
    return [round(float(x), d) for x in np.asarray(a, dtype=np.float64)]

def _ex_at(o, tc):
    return net_matrix(tc) if o == 0 else overlay_matrix(OVLS[o], tc=tc)

_cols = {k: [] for k in ("structure", "weights", "riskReduction", "sharpe", "annualReturn", "volatility", "maxDrawdown",
                          "beta", "turnover", "sharpeFirstHalf", "sharpeSecondHalf")}
_structs, _sidx = [], {}
for _k in range(K_):
    _m = META.iloc[_k]
    _key = (_m["vol"], _m["mom"], _m["scheme"], int(_m["hold"]), int(round(100 * _m["scap"])))
    if _key not in _sidx:
        _sidx[_key] = len(_structs)
        _structs.append({"volDefinition": str(_m["vol"]), "momentumDefinition": str(_m["mom"]),
                         "weighting": str(_m["scheme"]), "minHoldMonths": int(_m["hold"]), "shortCapPct": _key[4]})
_wkeys = []
for _g in GRID3:
    _wkeys.append(tuple(int(round(100 * x)) for x in _g))
_wpos = {w: i for i, w in enumerate(_wkeys)}
_struct_of = np.array([_sidx[(META.iloc[k]["vol"], META.iloc[k]["mom"], META.iloc[k]["scheme"], int(META.iloc[k]["hold"]), int(round(100 * META.iloc[k]["scap"])))] for k in range(K_)])
_w_of = np.array([_wpos[tuple(int(round(100 * x)) for x in META.iloc[k]["w"])] for k in range(K_)])

for _o in EXPORT_POOLS:
    _P = POOL[_o]
    _V = VP[_o]
    _P0 = _ex_at(_o, 0.0)
    # coût d'un bp de spread : écart de rendement moyen en excès entre 0 bp et FIN_TC_BPS, annualisé ; en multiple du capital
    _turn = (_P0.astype(np.float64).mean(0) - _P.astype(np.float64).mean(0)) * 12 / (FIN_TC_BPS / 1e4)
    _s1 = vmetrics(_P[_half], RF_R[_half], MK_R[_half])["sharpe"]
    _s2 = vmetrics(_P[~_half], RF_R[~_half], MK_R[~_half])["sharpe"]
    _cols["structure"] += _struct_of.tolist(); _cols["weights"] += _w_of.tolist(); _cols["riskReduction"] += [EXPORT_POOLS.index(_o)] * K_
    _cols["sharpe"] += _r(_V["sharpe"], 3); _cols["annualReturn"] += _r(_V["ret"], 4); _cols["volatility"] += _r(_V["vol"], 4)
    _cols["maxDrawdown"] += _r(_V["maxdd"], 4); _cols["beta"] += _r(_V["beta"], 3); _cols["turnover"] += _r(_turn, 2)
    _cols["sharpeFirstHalf"] += _r(_s1, 3); _cols["sharpeSecondHalf"] += _r(_s2, 3)

def _row(j):
    o, k = divmod(int(j), K_)
    return EXPORT_POOLS.index(o) * K_ + k

def _wf(oos, c, V):
    s = oos_stats(oos)
    msk = DATES >= oos.index[0]
    ins = pd.Series(POOL[c["o"]][:, c["k"]].astype(float), index=DATES)[msk]
    return {"sharpe": round(float(s["Sharpe"]), 3), "annualReturn": round(float(s["rdt/an"]), 4), "maxDrawdown": round(float(s["max DD"]), 4),
            "months": int(s["mois"]), "start": oos.index[0].strftime("%Y-%m"), "end": oos.index[-1].strftime("%Y-%m"),
            "inSampleSharpeSameMonths": round(float(sharpe_of(ins.values)), 3)}

EXPORT_RESULT = {
    "period": {"start": DATES[0].strftime("%Y-%m"), "end": DATES[-1].strftime("%Y-%m"), "months": int(len(DATES)), "halfSplit": "2019-01"},
    "rules": {"spreadBps": float(FIN_TC_BPS), "hedgeSpreadBps": float(HEDGE_TC_BPS), "repoBps": float(REPO_BPS), "repoAddsEster": bool(REPO_ADD_RF),
              "indexDividendPct": round(float(DIV_USED * 100), 4), "betaTolerance": float(BETA_TOL), "drawdownTarget": float(DD_TARGET),
              "betaToleranceUsed": {"A": _tol(a_view(VB)), "B": _tol(VB)}, "benchmark": HOLD["bench_name"], "hedgeInstrument": HOLD["hedge_name"],
              "maxWeightPct": float(FIN_CAP * 100), "longCount": int(N_LONG), "shortCount": int(N_SHORT), "convertToEur": bool(CONVERT_TO_EUR),
              "hedgeHorizonDays": int(HEDGE_H_), "hedgeShrink": round(float(HEDGE_S_), 3)},
    "dimensions": {"structures": _structs, "weights": [{"lowRisk": a, "dividendYield": b, "momentum": c} for a, b, c in _wkeys],
                   "riskReductions": [OVLS[o].label() if OVLS[o] is not None else "aucune" for o in EXPORT_POOLS],
                   "riskRules": [_rule_key(OVLS[o]) for o in EXPORT_POOLS]},
    "candidates": _cols,
    "selected": {"A": _row(jA), "B": _row(jB)},
    "walkForward": {"A": _wf(OOS_A, CA, VP[CA["o"]]), "B": _wf(OOS_B, CB, VP[CB["o"]])},
}
'''


# Clés de candidat (backend/API.md, issue #16) : libellés du notebook -> identifiants stables.
CLE_FAIBLE_RISQUE = {"base": "vol30d_1y", "1y": "vol1y", "60d+1y": "vol60d_1y", "126d": "vol126d",
                     "baissière": "downvol1y", "bêta": "beta1y", "1y+bêta": "vol1y_beta1y"}
CLE_MOMENTUM = {"base": "mom15d_3m", "3m": "mom3m", "6m": "mom6m", "12-1": "mom12_1",
                "6m+12-1": "mom6m_12_1", "12-1 & retour 1m": "mom12_1_rev1m"}
CLE_PONDERATION = {"equal": "eq", "invvol": "ivol"}
CLE_REGLE = {"aucune": "none", "vol cible 6%": "vt6", "vol cible 8%": "vt8", "vol cible 10%": "vt10"}


def avec_cles(out: dict) -> dict:
    """Ajoute engine, count, dimensions.riskRules et la colonne candidates.key."""
    d, c = out["dimensions"], out["candidates"]
    if "riskRules" not in d:
        d["riskRules"] = [CLE_REGLE[r] for r in d["riskReductions"]]
    st = [f'{CLE_FAIBLE_RISQUE[x["volDefinition"]]}.{CLE_MOMENTUM[x["momentumDefinition"]]}.'
          f'{CLE_PONDERATION[x["weighting"]]}.h{x["minHoldMonths"]}' for x in d["structures"]]
    sc = ["" if x.get("shortCapPct", 10) == 10 else f'.s{x["shortCapPct"]}' for x in d["structures"]]
    w = [f'w{x["lowRisk"]}-{x["dividendYield"]}-{x["momentum"]}' for x in d["weights"]]
    c["key"] = [f"{st[s]}.{w[k]}.{d['riskRules'][r]}{sc[s]}" for s, k, r in zip(c["structure"], c["weights"], c["riskReduction"])]
    out["engine"] = "monthly-approx"
    out["count"] = len(c["key"])
    return out


def main(data_dir: str) -> None:
    nb = json.loads(NOTEBOOK.read_text(encoding="utf-8"))
    cells = [(i, "".join(c["source"])) for i, c in enumerate(nb["cells"]) if c["cell_type"] == "code" and i <= DERNIERE_CELLULE]
    first_i, first = cells[0]
    if 'DATA_DIR     = "."' not in first:
        raise SystemExit("cellule de paramètres inattendue : DATA_DIR introuvable")
    cells[0] = (first_i, first.replace('DATA_DIR     = "."', f"DATA_DIR     = r{str(Path(data_dir).resolve())!r}") + "\nRUN_SEARCH = False\n")
    ns = {"__name__": "__main__", "display": print}
    cwd = os.getcwd()
    os.chdir(data_dir)
    try:
        for i, src in cells:
            t = time.time()
            exec(compile(src, f"<cellule {i}>", "exec"), ns)
            print(f"[cellule {i} : {time.time() - t:.0f} s]", file=sys.stderr, flush=True)
        ns["EXPORT_POOLS"] = list(POOLS)
        ns["EXPORT_EXTRA_RULES"] = POOLS_COUPE_CIRCUIT
        exec(compile(EXPORT, "<export>", "exec"), ns)
    finally:
        os.chdir(cwd)
    out = {
        "source": {"provider": "Yahoo Finance", "extractedOn": "2026-12-09", "engine": "long_short_engine_v3.ipynb, sections 21 à 24 (approximation mensuelle)"},
        "units": {"returns": "décimal annuel", "sharpe": "sans unité, excès sur ESTER, annualisé", "turnover": "× capital par an",
                  "weights": "% par pilier", "beta": "sans unité, contre l'indice maison (rules.benchmark) en excès d'ESTER"},
        "limits": [
            "Statistiques en échantillon : les paramètres sont choisis sur l'historique qui les évalue.",
            "Univers = composition actuelle du STOXX 600 (biais du survivant), comme l'indice maison de référence.",
            "Règles de réduction du risque exportées : une partie seulement ; A et B sont choisies parmi les 24 règles (dont le coupe-circuit à 4, 6 et 8 %).",
            "Approximation mensuelle (poids non dérivants) ; le moteur quotidien exact donne des chiffres un peu différents.",
        ],
        **ns["EXPORT_RESULT"],
    }
    avec_cles(out)
    SORTIE.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    n = len(out["candidates"]["sharpe"])
    print(f"{n} candidats écrits dans {SORTIE} ({SORTIE.stat().st_size / 1e6:.1f} Mo)", file=sys.stderr)


if __name__ == "__main__":
    if sys.argv[1:] == ["--cles"]:  # ajoute les clés à un export existant, sans relancer le notebook
        SORTIE.write_text(json.dumps(avec_cles(json.loads(SORTIE.read_text(encoding="utf-8"))), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    elif len(sys.argv) != 2:
        raise SystemExit(__doc__)
    else:
        main(sys.argv[1])

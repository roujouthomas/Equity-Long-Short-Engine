"""Matrice élargie du 22 décembre 2026 : validation glissante et export pour l'application.

    python3 long_short_stoxx600/resultats/export_grille_v4.py      # environ 4 min sur 4 cœurs, numpy et pandas

Quatre critères s'ajoutent à la grille v3 : neutralité sectorielle, titres par jambe (20, 40, 60), capitalisation
minimale à la date (0 ou 1 Md EUR), short à 100 % ou au bêta de la jambe longue. Pondération inverse de la vol, sans
détention minimale, plafond 10 %. 7 faibles risques × 6 momentums × 57 poids × 24 × 6 règles de risque = 344 736 candidats.

Écrit à côté du script :
- analyse_criteres_v4.txt : validation glissante de grilles emboîtées. Chaque 1er janvier de 2016 à 2026, choix refait
  sur les seuls mois antérieurs (60 au moins), |bêta| ≤ 0,10, et pour B perte maximale ≤ 20 % ;
- grille_v4.json : candidats dont le faible risque utilise le bêta (98 496), au format de grille_v3.json.

« Corrigé » : net du biais du survivant (engine/survivorship.py). Approximation mensuelle, spread 4 bps, repo ESTER + 40 bps,
devise locale. Sharpe et Sortino en excès d'ESTER, annualisés ; rendements et pertes en décimal.
"""
import json
import os
import sys
from multiprocessing import Pool
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "1")
import numpy as np  # noqa: E402

ICI = Path(__file__).resolve().parent
sys.path.insert(0, str(ICI.parents[1]))
from long_short_stoxx600.engine import A, A_PROPOSED, B, B_PROPOSED, Candidate, load_engine  # noqa: E402
from long_short_stoxx600.engine.candidate import LEG_SIZES, MIN_CAPS_BN, SHORT_EXPOSURES  # noqa: E402
from long_short_stoxx600.engine.features import LOWVOL_VARIANTS, MOM_VARIANTS  # noqa: E402
from long_short_stoxx600.engine.grid import WEIGHTS_PCT, family_returns  # noqa: E402
from long_short_stoxx600.engine.risk import make_overlay  # noqa: E402
from long_short_stoxx600.engine.survivorship import universe_excess  # noqa: E402

RULES = ["none", "vt6", "vt8", "vt10", "cb4", "vt10_cb4"]
RULES_A = [0, 4]                                    # A : pas de réduction du risque, ou coupe-circuit seul
EXPORT_LOW_RISK = ("beta1y", "vol1y_beta1y")
BETA_TOL, DD_TARGET, FIRST_YEAR, SPLIT = 0.10, -0.20, 2016, 2019
FAMILIES = [(lv, mo, sec, cap) for lv in LOWVOL_VARIANTS for mo in MOM_VARIANTS for sec in (False, True) for cap in MIN_CAPS_BN]
BLOCK = [(w, n, x) for w in range(len(WEIGHTS_PCT)) for n in LEG_SIZES for x in SHORT_EXPOSURES]

ENG = load_engine()
RF, MK = ENG.market.hold_rf[ENG.market.rows], ENG.hedge.mkt_ex[ENG.market.rows]
YEARS = ENG.market.dates.year.values
T = len(RF)


def _family(f):
    return family_returns(ENG, *f)


def metrics(X, rows):
    X = X[rows].astype(float); mu = X.mean(axis=0); sd = X.std(axis=0, ddof=1); mk = MK[rows] - MK[rows].mean()
    nav = np.cumprod(1 + X + RF[rows][:, None], axis=0)
    down = np.sqrt((np.minimum(X, 0) ** 2).mean(axis=0))
    return {"sharpe": mu / sd * np.sqrt(12), "sortino": mu / down * np.sqrt(12), "vol": sd * np.sqrt(12), "beta": mk @ (X - mu) / (mk @ mk),
            "maxdd": (nav / np.maximum(np.maximum.accumulate(nav, axis=0), 1) - 1).min(axis=0), "ret": nav[-1] ** (12 / len(X)) - 1}


def build():
    with Pool(min(4, os.cpu_count() or 1)) as pool:
        out = pool.map(_family, FAMILIES, chunksize=2)
    ex, net, traded = (np.concatenate([o[i] for o in out], axis=-1) for i in range(3))
    col = {name: np.array(v) for name, v in zip(("lv", "mo", "sec", "cap", "w", "n", "x"), zip(*[(*f, *b) for f in FAMILIES for b in BLOCK]))}
    survivor = np.stack([universe_excess(ENG, c) for c in MIN_CAPS_BN], axis=1)[:, np.searchsorted(MIN_CAPS_BN, col["cap"])]
    raw, corrected, turns = [], [], []
    spread = ENG.cfg.spread_bps / 1e4
    for rule in RULES:
        # comme le notebook (§24) : changer l'exposition coûte le spread sur les deux jambes
        ov = make_overlay(rule); f = np.ones_like(ex); shift = np.zeros_like(ex)
        if ov is not None:
            ov.start(ex.shape[1])
            for t in range(T):
                f[t] = ov.factor(); shift[t] = np.abs(f[t] - f[max(t - 1, 0)]) * (2.0 - net[t])
                x = ex[t] * f[t] - shift[t] * spread; ov.update(x, x + RF[t], f[t])
        x = ex * f - shift * spread
        raw.append(x.astype(np.float32)); corrected.append((x - f * net * survivor).astype(np.float32))
        turns.append(((traded * f + shift).mean(axis=0) * 12).astype(np.float32))
    return raw, corrected, turns, col


def key(col, j, rule):
    return Candidate(str(col["lv"][j]), str(col["mo"][j]), "ivol", 0, WEIGHTS_PCT[col["w"][j]], RULES[rule], 10, int(col["n"][j]),
                     bool(col["sec"][j]), int(col["cap"][j]), str(col["x"][j])).key


def walk_forward(raw, corrected, col, cache):
    """{(stratégie, règle de choix, mesure, grille) : (brut, corrigé, clés choisies)}"""
    old = (~col["sec"]) & (col["cap"] == 0) & (col["n"] == 20)
    full = col["x"] == "full"
    grids = {"structure v3": old & full, "+ secteur": (col["cap"] == 0) & (col["n"] == 20) & full, "+ titres par jambe": (col["cap"] == 0) & full,
             "+ taille minimale": full, "+ short au bêta (complète)": full | True, "short au bêta seul ajouté": old & ~full}
    out = {}
    for kind, rules in (("A", RULES_A), ("B", range(len(RULES)))):
        for how in ("meilleur Sharpe", "moitiés"):
            for measure, pool in (("brut", raw), ("corrigé", corrected)):
                for name, mask in grids.items():
                    parts, picks = ([], []), []
                    for y in range(FIRST_YEAR, YEARS.max() + 1):
                        train, test = np.flatnonzero(YEARS < y), YEARS == y; best = (-np.inf, 0, 0); half = len(train) // 2
                        for o in rules:
                            if (measure, o, y) not in cache:
                                v, r = metrics(pool[o], train), metrics(raw[o], train)
                                halves = np.minimum(metrics(pool[o], train[:half])["sharpe"], metrics(pool[o], train[half:])["sharpe"])
                                cache[measure, o, y] = (v["sharpe"], halves, np.abs(r["beta"]) <= BETA_TOL, r["maxdd"] >= DD_TARGET)
                            sh, halves, beta_ok, dd_ok = cache[measure, o, y]
                            s = np.where(mask & beta_ok & (dd_ok | (kind == "A")), sh if how == "meilleur Sharpe" else halves, -np.inf)
                            j = int(s.argmax())
                            if s[j] > best[0]:
                                best = (s[j], j, o)
                        _, j, o = best; parts[0].append(raw[o][test, j]); parts[1].append(corrected[o][test, j]); picks.append(key(col, j, o))
                    out[kind, how, measure, name] = (np.concatenate(parts[0]), np.concatenate(parts[1]), picks, int(mask.sum()) * len(rules))
    return out


def one(x, rows):
    full = np.zeros((T, 1)); full[rows, 0] = x
    return {k: float(v[0]) for k, v in metrics(full, rows).items()}


def report(wf):
    oos = YEARS >= FIRST_YEAR
    lines = [__doc__.split("Écrit à côté")[0].strip(), "", f"Validation glissante, {oos.sum()} mois (2016-01 à 2026-11)", ""]
    for (kind, how, measure, name), (r, c, picks, n) in wf.items():
        a, b = one(r, oos), one(c, oos)
        lines.append(f"{kind} | {how:15s} | choix sur Sharpe {measure:7s} | {name:27s} | {n:6d} candidats | brut Sharpe {a['sharpe']:.2f} Sortino {a['sortino']:.2f} "
                     f"perte max {a['maxdd']:.1%} | corrigé Sharpe {b['sharpe']:.2f} Sortino {b['sortino']:.2f} perte max {b['maxdd']:.1%} | choix 2026 : {picks[-1]}")
    return "\n".join(lines) + "\n"


def export(raw, corrected, turns, col, wf):
    base = json.loads((ICI / "grille_v3.json").read_text(encoding="utf-8"))
    keep = np.flatnonzero(np.isin(col["lv"], EXPORT_LOW_RISK)); per_rule = len(keep)
    structures, index, sidx = [], {}, []
    for j in keep:
        s = (str(col["lv"][j]), str(col["mo"][j]), int(col["n"][j]), bool(col["sec"][j]), int(col["cap"][j]), str(col["x"][j]))
        if s not in index:
            index[s] = len(structures)
            structures.append({"volDefinition": LOWVOL_VARIANTS[s[0]][0], "momentumDefinition": MOM_VARIANTS[s[1]][0], "weighting": "invvol", "minHoldMonths": 0,
                               "shortCapPct": 10, "legSize": s[2], "sectorNeutral": s[3], "minCapBn": s[4], "shortExposure": s[5]})
        sidx.append(index[s])
    names = ("structure", "weights", "riskReduction", "sharpe", "sharpeCorrected", "sortino", "annualReturn", "volatility", "maxDrawdown", "beta", "turnover",
             "sharpeFirstHalf", "sharpeSecondHalf", "key")
    cols = {k: [] for k in names}
    rnd = lambda v, d: [round(float(x), d) for x in v]
    every, first, second = np.arange(T), np.flatnonzero(YEARS < SPLIT), np.flatnonzero(YEARS >= SPLIT)
    for o in range(len(RULES)):
        X = raw[o][:, keep]; v = metrics(X, every)
        cols["structure"] += sidx; cols["weights"] += col["w"][keep].tolist(); cols["riskReduction"] += [o] * per_rule
        cols["sharpe"] += rnd(v["sharpe"], 3); cols["sharpeCorrected"] += rnd(metrics(corrected[o][:, keep], every)["sharpe"], 3); cols["sortino"] += rnd(v["sortino"], 3)
        cols["annualReturn"] += rnd(v["ret"], 4); cols["volatility"] += rnd(v["vol"], 4); cols["maxDrawdown"] += rnd(v["maxdd"], 4); cols["beta"] += rnd(v["beta"], 3)
        cols["turnover"] += rnd(turns[o][keep], 2)
        cols["sharpeFirstHalf"] += rnd(metrics(X, first)["sharpe"], 3); cols["sharpeSecondHalf"] += rnd(metrics(X, second)["sharpe"], 3)
        cols["key"] += [key(col, j, o) for j in keep]
    oos = YEARS >= FIRST_YEAR

    def forward(kind, chosen):
        r, c, *_ = wf[kind, "meilleur Sharpe", "brut", "+ short au bêta (complète)"]; a, b = one(r, oos), one(c, oos); i = cols["key"].index(chosen)
        o, k = divmod(i, per_rule)
        return {"sharpe": round(a["sharpe"], 3), "sharpeCorrected": round(b["sharpe"], 3), "sortino": round(a["sortino"], 3), "annualReturn": round(a["ret"], 4),
                "maxDrawdown": round(a["maxdd"], 4), "months": int(oos.sum()), "start": f"{FIRST_YEAR}-01", "end": base["period"]["end"],
                "inSampleSharpeSameMonths": round(float(metrics(raw[o][:, keep[[k]]], np.flatnonzero(oos))["sharpe"][0]), 3)}
    body = {
        "source": {**base["source"], "engine": "long_short_stoxx600/engine/grid.py (approximation mensuelle), matrice élargie du 22 décembre 2026"},
        "units": {**base["units"], "sharpeCorrected": "Sharpe net du biais du survivant (engine/survivorship.py)", "sortino": "sans unité, excès sur ESTER, annualisé",
                  "minCapBn": "Md EUR, capitalisation reconstituée à la date du signal", "legSize": "titres par jambe"},
        "limits": [base["limits"][0], base["limits"][1],
                   "Quand le short est réduit (shortExposure = beta), le Sharpe brut profite du biais du survivant : comparer sharpeCorrected.",
                   "selected donne les remplaçantes proposées de A et B, pas les stratégies officielles.", base["limits"][3]],
        "period": base["period"], "rules": {**base["rules"], "longCount": A_PROPOSED.leg_size, "shortCount": A_PROPOSED.leg_size},
        "dimensions": {"structures": structures, "weights": [dict(zip(("lowRisk", "dividendYield", "momentum"), w)) for w in WEIGHTS_PCT],
                       "riskReductions": ["aucune" if make_overlay(r) is None else make_overlay(r).label() for r in RULES], "riskRules": RULES},
        "candidates": cols, "selected": {"A": cols["key"].index(A_PROPOSED.key), "B": cols["key"].index(B_PROPOSED.key)},
        "official": {"A": cols["key"].index(A.key), "B": cols["key"].index(B.key)},
        "walkForward": {"A": forward("A", A_PROPOSED.key), "B": forward("B", B_PROPOSED.key)}, "engine": "monthly-approx", "count": len(cols["key"]),
    }
    (ICI / "grille_v4.json").write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")


if __name__ == "__main__":
    RAW, CORRECTED, TURNS, COL = build()
    WF = walk_forward(RAW, CORRECTED, COL, {})
    text = report(WF)
    (ICI / "analyse_criteres_v4.txt").write_text(text, encoding="utf-8")
    print(text)
    export(RAW, CORRECTED, TURNS, COL, WF)

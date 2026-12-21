"""Couverture du bêta par un future sur le STOXX 600 (notebook v3, §22).

- Bêta d'un titre : covariance de ses rendements sur `h` jours avec ceux de l'indice de prix,
  divisée par la variance de l'indice (fenêtre de 252 jours, rendements chevauchants),
  éventuellement ramené vers 1 de `s`. Bêta du portefeuille = somme pondérée (long − short).
- Calibration causale : chaque mois, le ratio de couverture est multiplié par κ, pente de la
  régression (fenêtre croissante, mois strictement antérieurs, au moins 36 mois) du rendement
  non couvert sur « bêta ex ante × rendement du future ». κ = 1 avant, puis borné à [0,5 ; 2].
- P&L du future, par mois et par unité de notionnel vendu : rendement du STOXX 600
  (ETF dividendes réinvestis) + dividende de l'indice / 12 − taux sans risque du mois (`hunit`).
- Bêta réalisé (choix de la mesure, filtre de A) : contre l'indice de référence du moteur
  (`market.bench`, indice maison par défaut), pas contre le future.
- Mesure retenue (`auto`) : parmi h ∈ {1, 5, 21} jours et s ∈ {0, 1/3}, celle qui laisse le
  bêta réalisé moyen de 12 stratégies de référence le plus près de 0. Ce choix ne regarde
  que le bêta, pas le Sharpe.
"""
from dataclasses import dataclass

import numpy as np
import pandas as pd

from .portfolio import legs, norm_w

REFS = [("vol30d_1y", "mom15d_3m"), ("vol30d_1y", "mom3m"), ("vol30d_1y", "mom12_1"),
        ("vol1y", "mom12_1"), ("beta1y", "mom15d_3m"), ("beta1y", "mom3m")]
REFW = [norm_w([1, 1, 1]), norm_w([0.125, 0.5, 0.375])]


@dataclass(frozen=True)
class Hedge:
    """Mesure du bêta retenue et grandeurs mensuelles de la couverture (une valeur par date de signal)."""
    h: int
    s: float
    betax: np.ndarray       # bêta de chaque titre à chaque date de signal
    hunit: np.ndarray       # rendement en excès du future, par mois
    mkt_ex: np.ndarray      # indice en excès du taux sans risque (bêta réalisé)
    repo_row: np.ndarray    # coût mensuel du repo par unité de notionnel short
    index_div_yield: float
    table: pd.DataFrame     # bêta réalisé selon la mesure (choix « auto »)


def bench_is_total_return(market):
    """Vrai quand la série de référence contient déjà les dividendes (ETF dividendes réinvestis)."""
    return "dividendes réinvestis" in market.hedge_name


def hedge_unit(market, index_div_yield):
    """Rendement mensuel en excès du future : indice + dividende − taux sans risque.

    ``index_div_yield`` (par an) ne s'ajoute que si l'indice est un indice de prix. Avec une série
    dividendes réinvestis, il vaut 0 : sinon le dividende est compté deux fois (issue #18).
    """
    return market.hedge + index_div_yield / 12 - market.hold_rf


def repo_row(market, repo_bps, add_rf):
    return repo_bps / 1e4 / 12 + (market.hold_rf if add_rf else 0.0)


def beta_raw(market, h):
    px_wd = market.inputs.px_wd
    br = market.inputs.bench_px.reindex(px_wd.index).ffill()
    pos_sig = px_wd.index.searchsorted(market.sig, side="right") - 1
    rs = px_wd.ffill().pct_change(h, fill_method=None); rbm = br.pct_change(h, fill_method=None)
    w = market.cfg.hedge_window
    mp = int(np.ceil(market.cfg.min_obs_frac * w))
    B = rs.rolling(w, min_periods=mp).cov(rbm).div(rbm.rolling(w, min_periods=mp).var(), axis=0)
    return B.iloc[pos_sig].values.clip(-1, 3)


def beta_matrix(raw, s):
    return np.where(np.isfinite(raw), (1 - s) * raw + s, 1.0)


def kappa_path(u, x, calib_min, bounds):
    """κ causal : régression de u sur x avec les seuls mois strictement antérieurs ; 1 tant que l'historique est trop court."""
    n = len(u); k = np.ones(n)
    if n <= calib_min: return k
    cu, cx = np.concatenate([[0.0], np.cumsum(u)])[:n], np.concatenate([[0.0], np.cumsum(x)])[:n]
    cux, cxx = np.concatenate([[0.0], np.cumsum(u * x)])[:n], np.concatenate([[0.0], np.cumsum(x * x)])[:n]
    t = np.arange(calib_min, n)
    num = cux[t] - cu[t] * cx[t] / t; den = cxx[t] - cx[t] ** 2 / t
    k[t] = np.clip(np.where(den > 1e-12, num / np.maximum(den, 1e-12), 1.0), *bounds)
    return k


def cand_from_legs(market, Wl, Ws, BX, hunit, repo, calib):
    """Approximation mensuelle (poids non dérivants) d'une stratégie, sur la période commune.

    Renvoie (excès brut, notionnel échangé, notionnel de couverture échangé, bêta couvert,
    κ, bêta ex ante avant κ). Excès brut = jambes − repo − bêta couvert × hunit, avant spread.
    """
    cfg = market.cfg
    rows, T_ = market.rows, market.T
    pl = (Wl * market.trv).sum(axis=1); ps_ = -(Ws * market.trv).sum(axis=1)
    bp = (Wl * BX).sum(axis=1) - (Ws * BX).sum(axis=1)
    bp0 = bp
    z = np.zeros((1, market.M))
    tl = np.abs(np.diff(Wl, axis=0, prepend=z)).sum(axis=1); ts = np.abs(np.diff(Ws, axis=0, prepend=z)).sum(axis=1)
    u = pl + ps_ - Ws.sum(axis=1) * repo
    kap = np.ones(T_)
    if calib:
        kap[rows] = kappa_path(u[rows], (bp * hunit)[rows], cfg.hedge_calib_min, cfg.kappa_bounds); bp = bp * kap
    ht = np.abs(np.diff(bp, prepend=0.0))
    r0 = rows[0]; tl[r0], ts[r0], ht[r0] = Wl[r0].sum(), Ws[r0].sum(), abs(bp[r0])
    g = u - bp * hunit
    return g[rows], (tl + ts)[rows], ht[rows], bp[rows], kap[rows], bp0[rows]


def realized_beta(ex, mk):
    return np.cov(ex, mk)[0, 1] / mk.var(ddof=1)


def prepare_hedge(market, index_div_yield=None):
    """Choisit la mesure du bêta (h, s) comme le notebook et renvoie la couverture prête à l'emploi."""
    cfg = market.cfg
    if index_div_yield is not None:
        div = index_div_yield
    else:
        div = 0.0 if bench_is_total_return(market) else cfg.index_div_yield
    hunit = hedge_unit(market, div)
    mkt_ex = market.bench - market.hold_rf
    repo = repo_row(market, cfg.repo_bps, cfg.repo_add_rf)
    mk_r = mkt_ex[market.rows]
    auto = cfg.hedge_h == "auto" or cfg.hedge_shrink == "auto"
    methods = [(h, s) for h in (1, 5, 21) for s in (0.0, 1 / 3)] if auto else [(cfg.hedge_h, cfg.hedge_shrink)]
    raws = {}
    ref_legs = [legs(market, lv, mo, "equal", 0, w) for lv, mo in REFS for w in REFW]
    tab = []
    for (h, s), cb in [(m_, c_) for m_ in methods for c_ in ((False, True) if cfg.hedge_calib else (False,))]:
        if h not in raws:
            raws[h] = beta_raw(market, h)
        BX = beta_matrix(raws[h], s); bl = []
        for Wl, Ws in ref_legs:
            g_, tn_, ht_, *_ = cand_from_legs(market, Wl, Ws, BX, hunit, repo, cb)
            bl.append(realized_beta(g_ - tn_ * cfg.spread_bps / 1e4 - ht_ * cfg.hedge_tc_bps / 1e4, mk_r))
        tab.append({"horizon (jours)": h, "ramené vers 1": round(s, 2), "calibré": cb, "bêta réalisé moyen": np.mean(bl),
                    "|bêta| moyen": np.mean(np.abs(bl)), "pire |bêta|": np.max(np.abs(bl))})
    tab = pd.DataFrame(tab)
    if auto:
        best = tab[tab["calibré"] == bool(cfg.hedge_calib)].sort_values("|bêta| moyen").iloc[0]
        h_, s_ = int(best["horizon (jours)"]), float(best["ramené vers 1"])
    else:
        h_, s_ = cfg.hedge_h, cfg.hedge_shrink
    if h_ not in raws:
        raws[h_] = beta_raw(market, h_)
    return Hedge(h=h_, s=s_, betax=beta_matrix(raws[h_], s_), hunit=hunit, mkt_ex=mkt_ex, repo_row=repo,
                 index_div_yield=div, table=tab)

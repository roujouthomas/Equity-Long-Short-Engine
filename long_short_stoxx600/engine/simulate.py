"""Moteur quotidien exact (notebook v3, §12 et §22, `fin_engine`).

Chaque mois : rebalancement vers les poids cibles (× facteur de la règle de risque), spread
payé sur le notionnel échangé ; puis jour par jour, poids qui dérivent avec les cours, taux
sans risque crédité sur le capital, repo (ESTER + marge) payé sur le notionnel short, rognage
des positions au-delà du plafond (spread payé sur le rognage) ; en fin de mois, P&L du future
de couverture et spread du future.

Colonnes du notebook (identiques, pour la fiche) : long_pnl, short_pnl, repo, tc, hedge,
hedge_tc, ret_total, ret_excess, rf (taux sans risque du mois, composé), bench, traded,
trimmed, f, beta_hedge, n_long, n_short, long_exp, short_exp.

Colonnes ajoutées pour l'attribution exacte : `rf_pnl` (taux sans risque effectivement crédité
jour par jour sur la valeur du portefeuille) et `trim_cost` (spread des rognages, rapporté au
capital de début de mois). Avec elles, pour chaque mois, à l'arrondi flottant près :
long_pnl + short_pnl + hedge + rf_pnl − repo − (tc_rebal + trim_cost + hedge_tc) = ret_total.
"""
from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class Simulation:
    monthly: pd.DataFrame   # une ligne par mois de détention, indexée par la fin du mois
    rows: np.ndarray        # ligne de la date de signal de chaque mois
    targets: np.ndarray     # poids cibles au rebalancement, après facteur de risque (mois x titres, short < 0)
    contrib: np.ndarray     # contribution de chaque titre au rendement du mois, décimal du capital


def fin_engine(market, Wt, hb, hedge, *, cap, tc_bps, repo_bps, add_rf, hedge_tc_bps, ovl=None, short_cap=None):
    short_cap = cap if short_cap is None else short_cap
    T_, M_ = market.T, market.M
    valid_rows, ps, pe = market.valid_rows, market.ps, market.pe
    pr_d, rf_d_all, carry, fxf = market.pr_d, market.rf_d, market.carry, market.fxf
    hold_rf, hunit = market.hold_rf, hedge.hunit
    rows = []; tgts = []; contribs = []
    w_full = np.zeros(M_); started = False; prev_b = 0.0
    if ovl is not None: ovl.start(1)
    for i in range(T_):
        if not valid_rows[i]: continue
        t0 = Wt[i]
        if not started:
            if not t0.any(): continue
            started = True
        f = float(ovl.factor()[0]) if ovl is not None else 1.0
        tgt = t0 * f
        s, e = int(ps[i]), int(pe[i]); n = e - s
        traded_rb = np.abs(tgt - w_full).sum(); tc = traded_rb * tc_bps / 1e4
        idx = np.flatnonzero(tgt); w = tgt[idx].copy()
        R = pr_d[s + 1:e + 1][:, idx] + (carry[i, idx] / n)[None, :]
        if fxf is not None: R = (1.0 + R) * (fxf[i, idx] ** (1.0 / n))[None, :] - 1.0
        rf_d = rf_d_all[s + 1:e + 1]
        nav = 1.0 - tc
        long_c = short_c = repo_sum = trim_traded = trim_tc = 0.0
        rf_c = trim_cost = 0.0
        c_vec = np.zeros(len(idx))
        for t in range(n):
            cont = w * R[t]
            pl = cont[w > 0].sum(); ps_ = cont[w < 0].sum(); sx = -w[w < 0].sum()
            repo_d = sx * (repo_bps / 1e4 / 12 / n + (rf_d[t] if add_rf else 0.0))
            g = pl + ps_ + rf_d[t] - repo_d
            long_c += nav * pl; short_c += nav * ps_; repo_sum += nav * repo_d
            rf_c += nav * rf_d[t]; c_vec += nav * cont
            w = w * (1.0 + R[t]) / (1.0 + g); nav *= (1.0 + g)
            if cap is not None:
                cw = np.where(w > 0, cap, short_cap)
                over = np.abs(w) > cw + 1e-12
                if over.any():
                    tw = np.sign(w[over]) * cw[over]; tt = np.abs(w[over] - tw).sum(); w[over] = tw
                    trim_cost += nav * tt * tc_bps / 1e4
                    trim_traded += tt; nav *= (1.0 - tt * tc_bps / 1e4); trim_tc += tt * tc_bps / 1e4
        b = hb[i] * f; hed = -b * hunit[i]; htc = abs(b - prev_b) * hedge_tc_bps / 1e4; prev_b = b
        ret = (nav - 1.0) + hed - htc
        w_full = np.zeros(M_); w_full[idx] = w / max(1.0 + hed - htc, 1e-9)
        ex = ret - hold_rf[i]
        if ovl is not None: ovl.update(np.array([ex]), np.array([ret]), np.array([f]))
        rows.append((i, long_c, short_c, repo_sum, tc + trim_tc, hed, htc, ret, ex, traded_rb + trim_traded, trim_traded, f, b,
                     (tgt > 0).sum(), (tgt < 0).sum(), tgt[tgt > 0].sum(), -tgt[tgt < 0].sum(), rf_c, tc, trim_cost))
        tgts.append(tgt)
        cv = np.zeros(M_); cv[idx] = c_vec; contribs.append(cv)
    a = np.array(rows); ii = a[:, 0].astype(int)
    hold = market.hold
    out = pd.DataFrame({"rebal_date": market.sig[ii], "long_pnl": a[:, 1], "short_pnl": a[:, 2], "repo": a[:, 3], "tc": a[:, 4], "hedge": a[:, 5],
                        "hedge_tc": a[:, 6], "ret_total": a[:, 7], "ret_excess": a[:, 8], "rf": hold_rf[ii], "bench": hold["bench"].values[ii], "hedge_index": hold["hedge"].values[ii],
                        "traded": a[:, 9], "trimmed": a[:, 10], "f": a[:, 11], "beta_hedge": a[:, 12], "n_long": a[:, 13], "n_short": a[:, 14],
                        "long_exp": a[:, 15], "short_exp": a[:, 16], "rf_pnl": a[:, 17], "tc_rebal": a[:, 18], "trim_cost": a[:, 19]},
                       index=pd.DatetimeIndex(hold["period_end"].values[ii]))
    out.index.name = "date"
    return Simulation(monthly=out, rows=ii, targets=np.array(tgts), contrib=np.array(contribs))

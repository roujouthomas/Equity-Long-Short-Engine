"""Statistiques de performance (notebook v3, §7, §12 et §22) et récapitulatif des frais (§26).

Sharpe = moyenne du rendement en excès du taux sans risque × 12 / (écart-type × √12), ddof = 1.
Rendement annualisé composé ; max drawdown depuis une valeur de départ de 1 ; bêta réalisé
contre l'indice de référence en excès du taux sans risque ; turnover = notionnel échangé
moyen × 12 (multiple du capital par an).
"""
import numpy as np


def max_drawdown(r):
    nav = np.concatenate([[1.0], np.cumprod(1 + np.asarray(r))])
    return (nav / np.maximum.accumulate(nav) - 1).min()


def sharpe_of(ex):
    ex = np.asarray(ex, float)
    return ex.mean() * 12 / (ex.std(ddof=1) * np.sqrt(12)) if len(ex) > 2 and ex.std(ddof=1) > 0 else np.nan


def sortino_of(ex):
    """Moyenne de l'excès × 12 / (racine de la moyenne des min(excès, 0)², sur tous les mois, × √12)."""
    ex = np.asarray(ex, float)
    down = np.sqrt((np.minimum(ex, 0.0) ** 2).mean()) if len(ex) else 0.0
    return ex.mean() * 12 / (down * np.sqrt(12)) if down > 0 else np.nan


def fin_stats(m, win=None):
    if win is not None: m = m.loc[win[0]:win[1]]
    ex, r = m["ret_excess"].values, m["ret_total"].values
    out = {"sharpe": sharpe_of(ex), "sortino": sortino_of(ex), "ret": np.prod(1 + r) ** (12 / len(r)) - 1, "vol": ex.std(ddof=1) * np.sqrt(12), "maxdd": max_drawdown(r)}
    out["calmar"] = out["ret"] / abs(out["maxdd"]) if out["maxdd"] < 0 else np.nan
    mk = (m["bench"] - m["rf"]).values; out["beta"] = np.cov(ex, mk)[0, 1] / mk.var(ddof=1)
    if "hedge_index" in m:
        hk = (m["hedge_index"] - m["rf"]).values; out["beta_stoxx600"] = np.cov(ex, hk)[0, 1] / hk.var(ddof=1)
    out["turnover"] = m["traded"].mean() * 12
    out["worst"] = ex.min(); out["hit"] = (ex > 0).mean()
    return out


def cost_breakdown(m, m_repo_margin_only):
    """Frais annuels en décimal du capital (positif = coût), comme le §26 du notebook.

    `m_repo_margin_only` : même stratégie simulée avec le repo à la marge seule (sans ESTER),
    pour séparer la part ESTER de la part marge.
    """
    per = lambda s: s.mean() * 12
    repo_tot, repo_margin = per(m["repo"]), per(m_repo_margin_only["repo"])
    out = {"spread": per(m["tc"]), "repoMargin": repo_margin, "repoEster": repo_tot - repo_margin, "hedge": per(m["hedge_tc"])}
    out["total"] = out["spread"] + out["repoMargin"] + out["repoEster"] + out["hedge"]
    return out


def turnover_of(m):
    """Turnover des jambes : notionnel échangé (achats + ventes, rognages compris) × capital par an."""
    return m["traded"].mean() * 12

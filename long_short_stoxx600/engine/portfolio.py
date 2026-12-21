"""Sélection des titres et poids dans chaque jambe (notebook v3, §12).

20 meilleurs scores en long, 20 pires en short, rebalancement mensuel. Pondération égale ou
inverse de la vol 1 an, puis plafond par titre (10 % du capital) avec redistribution de
l'excédent sur les autres titres de la jambe.
"""
import numpy as np

from .market import score_np

WEIGHTING = {"eq": "equal", "ivol": "invvol"}


def norm_w(w):
    w = np.array([float(x) for x in w]); return tuple(np.round(w / w.sum(), 6))


def select_leg(S, n, side, hold, thr):
    """side=+1 : les n meilleurs scores ; side=-1 : les n pires. hold>1 : un titre entré reste au moins `hold` mois."""
    T, m = S.shape
    sel = np.zeros((T, m), bool); prev = np.zeros(m, bool); entry = np.zeros(m, int)
    for i in range(T):
        ok = ~np.isnan(S[i]); idx = np.flatnonzero(ok)
        if len(idx) < thr:
            prev = np.zeros(m, bool); continue
        order = idx[np.argsort(-side * S[i, idx], kind="stable")]
        locked = (prev & ok & ((i - entry) < hold)) if hold > 1 else np.zeros(m, bool)
        chosen = locked.copy()
        k = n - int(locked.sum())
        if k > 0:
            chosen[order[~locked[order]][:k]] = True
        entry[chosen & ~prev] = i
        sel[i] = chosen; prev = chosen
    return sel


def cap_weights(w, cap, total):
    """Ramène chaque poids au plafond et redistribue l'excédent au prorata sur les autres titres."""
    w = np.array(w, float)
    for _ in range(60):
        over = w > cap + 1e-12
        if not over.any(): break
        excess = (w[over] - cap).sum(); w[over] = cap
        free = (~over) & (w < cap - 1e-12)
        if not free.any(): break
        w[free] += excess * w[free] / w[free].sum()
    return w


def leg_matrix(sel, scheme, exposure, cap, vol1y):
    W = np.zeros(sel.shape)
    for i in np.flatnonzero(sel.any(axis=1)):
        idx = np.flatnonzero(sel[i]); k = len(idx)
        if scheme == "invvol":
            with np.errstate(divide="ignore", invalid="ignore"):
                iv = 1.0 / vol1y[i, idx]
            fin = np.isfinite(iv) & (iv > 0)
            iv = np.where(fin, iv, np.median(iv[fin]) if fin.any() else 1.0)
            w = iv / iv.sum() * exposure
        else:
            w = np.full(k, exposure / k)
        if cap is not None: w = cap_weights(w, cap, exposure)
        W[i, idx] = w
    return W


def selections(market, w, lv, mo, hold):
    """Titres retenus en long et en short (matrices booléennes dates x titres) et score total."""
    cfg = market.cfg
    S = score_np(market, w, lv, mo)
    return select_leg(S, cfg.n_long, +1, hold, market.thr), select_leg(S, cfg.n_short, -1, hold, market.thr), S


def legs(market, lv, mo, scheme, hold, w, cap=None, short_cap=None):
    """Poids cibles des jambes longue et short au rebalancement, en fraction du capital (positifs).
    `short_cap` : plafond de la jambe short (par défaut celui de la jambe longue)."""
    cfg = market.cfg
    cap = cfg.position_cap if cap is None else cap
    short_cap = cap if short_cap is None else short_cap
    sl, ss, _ = selections(market, w, lv, mo, hold)
    return (leg_matrix(sl, scheme, cfg.long_exposure, cap, market.vol1y),
            leg_matrix(ss, scheme, cfg.short_exposure, short_cap, market.vol1y))

"""Matrice élargie en approximation mensuelle : tous les jeux de poids, tailles de jambe et expositions short
d'une famille de critères en un seul passage vectorisé.

Mêmes chiffres que `hedge.cand_from_legs` appliqué aux jambes de `portfolio.candidate_legs`, à l'arrondi flottant près
(test_long_short_criteres.py). Limité à la pondération inverse de la vol, sans détention minimale, plafond short 10 %.
"""
import numpy as np

from .candidate import LEG_SIZES, PILLAR_MAX, PILLAR_MIN, PILLAR_STEP, SHORT_EXPOSURES
from .hedge import TRIM_STEP, kappa_path, trim_table
from .market import pillar_arrays
from .portfolio import SHORT_BETA_BOUNDS

_STEPS = range(PILLAR_MIN, PILLAR_MAX + 1, PILLAR_STEP)
WEIGHTS_PCT = [(a, b, 100 - a - b) for a in _STEPS for b in _STEPS if PILLAR_MIN <= 100 - a - b <= PILLAR_MAX]


def _cap(w, cap):
    for _ in range(60):
        over = w > cap + 1e-12
        if not over.any():
            break
        excess = np.where(over, w - cap, 0.0).sum(axis=1, keepdims=True)
        w = np.where(over, cap, w)
        free = np.where(w < cap - 1e-12, w, 0.0)
        w = w + free * excess / np.maximum(free.sum(axis=1, keepdims=True), 1e-12)
    return w


def family_returns(engine, low_risk, momentum, sector_neutral, min_cap_bn):
    """Famille de critères : (rendements en excès nets, exposition nette, notionnel échangé), mois x candidats.

    Colonnes : WEIGHTS_PCT × LEG_SIZES × SHORT_EXPOSURES, dans cet ordre (dernier axe le plus rapide).
    """
    m, h, cfg = engine.market, engine.hedge, engine.cfg
    rows, cap = m.rows, cfg.position_cap
    grid, pnl_t, qty_t = trim_table(m, cap)
    lv, dy, mo = (z[rows] for z in pillar_arrays(m, low_risk, momentum, sector_neutral, min_cap_bn))
    W = np.array(WEIGHTS_PCT) / 100
    T, K, M = len(rows), len(W), m.M
    shape = (T, K, len(LEG_SIZES), len(SHORT_EXPOSURES))
    u, bp, traded, net = (np.zeros(shape) for _ in range(4))
    rank = np.arange(K)[:, None]
    prev = {}
    with np.errstate(divide="ignore", invalid="ignore"):
        inv = np.where(m.vol1y > 0, 1.0 / m.vol1y, np.nan)
    for i, r in enumerate(rows):
        ok = np.flatnonzero(~np.isnan(lv[i] + dy[i] + mo[i]))
        s = W @ np.stack([lv[i][ok], dy[i][ok], mo[i][ok]])
        best, worst = ok[np.argsort(-s, axis=1, kind="stable")], ok[np.argsort(s, axis=1, kind="stable")]
        for j, n in enumerate(LEG_SIZES):
            legs = []
            for idx in (best[:, :n], worst[:, :n]):
                v = inv[r][idx]
                v = np.where(np.isfinite(v), v, np.nanmedian(v, axis=1, keepdims=True))
                legs.append((idx, _cap(v / v.sum(axis=1, keepdims=True), cap)))
            (il, wl), (is_, ws) = legs
            bl, bs = (wl * h.betax[r][il]).sum(axis=1), (ws * h.betax[r][is_]).sum(axis=1)
            for q, exposure in enumerate(SHORT_EXPOSURES):
                k = np.ones(K) if exposure == "full" else np.clip(bl / np.maximum(bs, 0.1), *SHORT_BETA_BOUNDS)
                w = ws * k[:, None]
                x = np.clip(w / TRIM_STEP - 1.0, 0.0, len(grid) - 1.0)
                k0 = np.minimum(np.floor(x).astype(int), len(grid) - 2); a = x - k0
                pick = lambda X: X[r][is_, k0] * (1 - a) + X[r][is_, k0 + 1] * a
                small = w < grid[0]
                ps = np.where(small, -w * m.trv[r][is_], pick(pnl_t)).sum(axis=1)
                trimmed = np.where(small, 0.0, pick(qty_t)).sum(axis=1)
                dl, ds = np.zeros((K, M)), np.zeros((K, M))
                dl[rank, il] = wl; ds[rank, is_] = w
                pl0, ps0 = prev.get((j, q), (0.0, 0.0)); prev[j, q] = (dl, ds)
                traded[i, :, j, q] = np.abs(dl - pl0).sum(axis=1) + np.abs(ds - ps0).sum(axis=1) + trimmed
                u[i, :, j, q] = (wl * m.trv[r][il]).sum(axis=1) + ps - k * h.repo_row[r]
                bp[i, :, j, q] = bl - bs * k
                net[i, :, j, q] = 1.0 - k
    u, bp, traded, net = (x.reshape(T, -1) for x in (u, bp, traded, net))
    hunit = h.hunit[rows]
    if cfg.hedge_calib:
        for c in range(u.shape[1]):
            bp[:, c] *= kappa_path(u[:, c], bp[:, c] * hunit, cfg.hedge_calib_min, cfg.kappa_bounds)
    hedge_traded = np.abs(np.diff(bp, axis=0, prepend=0.0))
    ex = u - bp * hunit[:, None] - traded * cfg.spread_bps / 1e4 - hedge_traded * cfg.hedge_tc_bps / 1e4
    return ex, net, traded

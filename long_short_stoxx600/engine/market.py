"""Marché préparé une fois pour toutes : dates de signal, scores, rendements mensuels et quotidiens
(notebook v3, §4 à §6, §11, §12 et début du §22).

`load_market` fait les calculs lourds. Le résultat (`Market`) ne change plus ensuite : les
simulations le lisent sans le modifier.

Un mois de détention i va de la date de signal SIG[i] (fin de mois, rebalancement) à SIG[i+1].
Rendement d'un titre = cours + carry de dividende (div_yield / 12 par mois, car le Close de
Yahoo n'est pas ajusté des dividendes), en devise locale sauf si convert_to_eur.
"""
from dataclasses import dataclass

import numpy as np
import pandas as pd

from .config import DEFAULT_CONFIG
from .data import DEFAULT_DATA_DIR, load_inputs
from .features import LOWVOL_VARIANTS, MOM_VARIANTS, pillar_scores, signal_dates, winsorize_cs, zscore_cs

FX_COLUMNS = {"GBp": "EURGBP", "GBP": "EURGBP", "CHF": "EURCHF", "SEK": "EURSEK",
              "NOK": "EURNOK", "DKK": "EURDKK", "PLN": "EURPLN", "USD": "EURUSD"}


@dataclass(frozen=True)
class Market:
    cfg: object
    inputs: object
    sig: pd.DatetimeIndex          # dates de signal (rebalancement), une par ligne
    is_me: np.ndarray
    tickers: pd.Index
    features: dict                 # variables brutes (vol_1y, div_yield…) aux dates de signal
    pz: dict                       # scores de pilier par variante (DataFrame dates x titres)
    hold: dict                     # rendements mensuels, dates de début et de fin, rf, indice
    lv_z: dict                     # mêmes scores en numpy
    mo_z: dict
    dy_z: np.ndarray
    trv: np.ndarray                # rendement mensuel total des titres, NaN -> 0
    vol1y: np.ndarray
    valid_rows: np.ndarray
    pr_d: np.ndarray               # rendement quotidien des titres (cours seul), jours ouvrés
    rf_d: np.ndarray               # rendement quotidien du taux sans risque
    ps: np.ndarray                 # indice du jour de début de chaque mois de détention
    pe: np.ndarray
    carry: np.ndarray
    fxf: np.ndarray                # facteur de change du mois (None en devise locale)
    hold_rf: np.ndarray            # taux sans risque du mois, composé
    bench: np.ndarray              # rendement mensuel de l'indice de référence (NaN -> 0)
    bench_name: str
    hedge: np.ndarray              # rendement mensuel de l'indice du future de couverture (STOXX 600)
    hedge_name: str
    thr: int                       # nombre minimum de titres notés pour investir
    rows: np.ndarray               # lignes de la période commune à tous les candidats
    period_end: np.ndarray

    @property
    def T(self):
        return len(self.sig)

    @property
    def M(self):
        return len(self.tickers)

    @property
    def dates(self):
        """Fin de chaque mois de détention de la période commune."""
        return pd.DatetimeIndex(self.period_end[self.rows])


def build_holding_data(inputs, sig, is_me, features, cfg):
    px_wd, rf_index, bench_px, universe, bm = inputs.px_wd, inputs.rf_index, inputs.bench_px, inputs.universe, inputs.bm
    dates = sig; n = len(dates); m = px_wd.shape[1]
    pos = px_wd.index.searchsorted(dates, side="right") - 1
    px_ff = px_wd.ffill()
    PR = np.full((n, m), np.nan)
    start = np.full(n, np.datetime64("NaT", "ns")); end = start.copy()
    ok = np.zeros(n, dtype=bool)
    for i in range(n - 1):
        if not is_me[i + 1]:
            continue
        s, e = pos[i] + cfg.exec_lag_bd, pos[i + 1] + cfg.exec_lag_bd
        if e >= len(px_wd):
            continue
        PR[i] = px_ff.iloc[e].values / px_ff.iloc[s].values - 1
        start[i], end[i] = px_wd.index[s].to_datetime64(), px_wd.index[e].to_datetime64()
        ok[i] = True
    PR = pd.DataFrame(PR, index=dates, columns=px_wd.columns)
    valid = pd.Series(ok, index=dates)
    start, end = pd.Series(pd.DatetimeIndex(start), index=dates), pd.Series(pd.DatetimeIndex(end), index=dates)

    carry = features["div_yield"].fillna(0.0) / 12 if cfg.dividend_mode == "carry" else 0.0
    TR = PR + carry
    if cfg.convert_to_eur:
        ccy = universe["currency"].reindex(px_wd.columns)
        cols = np.array([FX_COLUMNS.get(c) if isinstance(c, str) else None for c in ccy], dtype=object)
        fx_t = bm[[c for c in set(FX_COLUMNS.values()) if c in bm.columns]].reindex(dates, method="ffill")
        ratio = fx_t / fx_t.shift(-1)
        F = np.ones((n, m))
        for k in set(c for c in cols if c is not None):
            if k in ratio.columns:
                F[:, np.where(cols == k)[0]] = ratio[k].values[:, None]
        F = np.where(np.isnan(F), 1.0, F)
        TR = (1 + TR) * F - 1
    if cfg.max_abs_stock_ret:
        TR = TR.clip(-cfg.max_abs_stock_ret, cfg.max_abs_stock_ret)

    v = valid.values
    rf = pd.Series(np.nan, index=dates); bench = pd.Series(np.nan, index=dates)
    rf[v] = rf_index.asof(pd.DatetimeIndex(end[v])).values / rf_index.asof(pd.DatetimeIndex(start[v])).values - 1
    bench[v] = bench_px.asof(pd.DatetimeIndex(end[v])).values / bench_px.asof(pd.DatetimeIndex(start[v])).values - 1
    bench_name = "STOXX 600, indice de prix (colonne STOXX600 de prices_close)"
    if bm is not None and "ret_stoxx600" in bm.columns:
        nxt = pd.Series(dates[1:].tolist() + [pd.NaT], index=dates)
        bench[v] = bm["ret_stoxx600"].reindex(pd.DatetimeIndex(nxt[v])).values
        bench_name = "STOXX 600 dividendes réinvestis, ETF (ret_stoxx600 de benchmark_monthly)"
    out = {"PR": PR, "TR": TR, "start": start, "end": end, "valid": valid, "rf": rf, "hedge": bench, "hedge_name": bench_name,
           "bench": bench, "bench_name": bench_name, "period_end": pd.Series(list(dates[1:]) + [pd.NaT], index=dates)}
    if cfg.benchmark == "maison":
        from .benchmark import BENCH_NAME, bench_returns
        out["bench"], _ = bench_returns(inputs, out, cfg.bench_max_cap_ratio)
        out["bench_name"] = BENCH_NAME
    elif cfg.benchmark != "stoxx600":
        raise ValueError(f"benchmark inconnu : {cfg.benchmark} (maison ou stoxx600)")
    return out


def score_np(market, w, lv, mo):
    """Score total d'un jeu de poids (faible risque, dividende, momentum) : moyenne pondérée des z-scores de pilier."""
    return score_from(w, pillar_arrays(market, lv, mo))


def pillar_arrays(market, lv, mo, sector_neutral=False, min_cap_bn=0):
    """z-scores (faible risque, dividende, momentum) d'un candidat, dates x titres.

    Sans option, ceux du notebook. `min_cap_bn` écarte les titres plus petits à la date du signal ;
    `sector_neutral` retire à chaque score la moyenne du secteur. Les scores sont ensuite restandardisés.
    """
    if not sector_neutral and not min_cap_bn:
        return market.lv_z[lv], market.dy_z, market.mo_z[mo]
    cache = market.__dict__.setdefault("_pillar_cache", {})

    def transformed(name, z):
        key = (name, sector_neutral, min_cap_bn)
        if key not in cache:
            if min_cap_bn:
                if "mcap" not in cache:
                    from .benchmark import reconstructed_mcap_eur
                    cache["mcap"] = reconstructed_mcap_eur(market.inputs, market.sig)
                z = np.where(cache["mcap"] >= min_cap_bn * 1e9, z, np.nan)
            df = pd.DataFrame(z, index=market.sig, columns=market.tickers)
            if sector_neutral:
                if market.inputs.universe is None:
                    raise ValueError("La neutralité sectorielle demande universe.csv (colonne sector)")
                sector = market.inputs.universe["sector"].reindex(market.tickers).fillna("inconnu").values
                df = df - df.T.groupby(sector).transform("mean").T
            cache[key] = zscore_cs(winsorize_cs(df, *market.cfg.winsor_q)).values
        return cache[key]
    return transformed(("lv", lv), market.lv_z[lv]), transformed("dy", market.dy_z), transformed(("mo", mo), market.mo_z[mo])


def score_from(w, pillars):
    """Score total : moyenne des z-scores de pilier (faible risque, dividende, momentum), pondérée par w."""
    lv, dy, mo = pillars
    return (w[0] * lv + w[1] * dy + w[2] * mo) / float(sum(w))


def load_market(data_dir=DEFAULT_DATA_DIR, cfg=DEFAULT_CONFIG, inputs=None):
    inputs = load_inputs(data_dir, cfg) if inputs is None else inputs
    sig, is_me = signal_dates(inputs.prices, inputs.px_wd, cfg)
    pz, features = pillar_scores(sig, inputs, cfg)
    hold = build_holding_data(inputs, sig, is_me, features, cfg)
    px_wd = inputs.px_wd
    T_, M_ = len(sig), px_wd.shape[1]

    pxf = px_wd.ffill()
    pr_d = pxf.pct_change().fillna(0.0).values
    rf_d = inputs.rf_index.asof(px_wd.index).pct_change().fillna(0.0).values
    ps = px_wd.index.get_indexer(pd.DatetimeIndex(hold["start"]))
    pe = px_wd.index.get_indexer(pd.DatetimeIndex(hold["end"]))
    carry = (features["div_yield"].fillna(0.0).values / 12) if cfg.dividend_mode == "carry" else np.zeros((T_, M_))
    if cfg.convert_to_eur:
        with np.errstate(divide="ignore", invalid="ignore"):
            fxf = (1.0 + hold["TR"].values) / (1.0 + hold["PR"].values + carry)
        fxf = np.where(np.isfinite(fxf) & (fxf > 0), fxf, 1.0)
    else:
        fxf = None

    lv_z = {k: pz[("low_vol", k)].values for k in LOWVOL_VARIANTS}
    mo_z = {k: pz[("momentum", k)].values for k in MOM_VARIANTS}
    dy_z = pz["div_yield"].values
    valid_rows = hold["valid"].values
    thr = max(cfg.min_universe, cfg.n_long + cfg.n_short)

    first = []
    for lv in LOWVOL_VARIANTS:
        for mo in MOM_VARIANTS:
            S_ = (1 * lv_z[lv] + 1 * dy_z + 1 * mo_z[mo]) / float(3)
            ok_ = np.flatnonzero(((~np.isnan(S_)).sum(axis=1) >= thr) & valid_rows)
            first.append(ok_[0] if len(ok_) else T_)
    start_i = int(max(first))
    rows = np.array([i for i in range(T_) if valid_rows[i] and i >= start_i])

    return Market(
        cfg=cfg, inputs=inputs, sig=sig, is_me=is_me, tickers=px_wd.columns, features=features, pz=pz, hold=hold,
        lv_z=lv_z, mo_z=mo_z, dy_z=dy_z, trv=hold["TR"].fillna(0.0).values, vol1y=features["vol_1y"].values,
        valid_rows=valid_rows, pr_d=pr_d, rf_d=rf_d, ps=ps, pe=pe, carry=carry, fxf=fxf,
        hold_rf=np.nan_to_num(hold["rf"].values.astype(float)),
        bench=np.nan_to_num(hold["bench"].values.astype(float)), bench_name=hold["bench_name"],
        hedge=np.nan_to_num(hold["hedge"].values.astype(float)), hedge_name=hold["hedge_name"],
        thr=thr, rows=rows, period_end=hold["period_end"].values,
    )

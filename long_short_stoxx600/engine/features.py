"""Variables par titre, scores par pilier et variantes de critères (notebook v3, §4, §5 et §11).

Toutes les variables sont mesurées à la date de signal (fin de mois) avec les seuls cours
passés. Vol et momentum sur le calendrier ouvré (lundi-vendredi), vol annualisée sur 252 jours.
"""
import numpy as np
import pandas as pd

from .data import metric_wide

# Variantes du pilier faible risque et du momentum : clé de l'API -> (libellé du notebook,
# variables et poids internes). Un poids interne négatif inverse le sens de la variable.
# L'ordre est celui du notebook : il fixe l'ordre des candidats de la grille.
LOWVOL_VARIANTS = {
    "vol30d_1y": ("base", {"vol_30d": 0.5, "vol_1y": 0.5}),
    "vol1y": ("1y", {"vol_1y": 1.0}),
    "vol60d_1y": ("60d+1y", {"vol_60d": 0.5, "vol_1y": 0.5}),
    "vol126d": ("126d", {"vol_126d": 1.0}),
    "downvol1y": ("baissière", {"dvol_1y": 1.0}),
    "beta1y": ("bêta", {"beta_1y": 1.0}),
    "vol1y_beta1y": ("1y+bêta", {"vol_1y": 0.5, "beta_1y": 0.5}),
}
MOM_VARIANTS = {
    "mom15d_3m": ("base", {"mom_15d": 0.5, "mom_3m": 0.5}),
    "mom3m": ("3m", {"mom_3m": 1.0}),
    "mom6m": ("6m", {"mom_6m": 1.0}),
    "mom12_1": ("12-1", {"mom_12_1": 1.0}),
    "mom6m_12_1": ("6m+12-1", {"mom_6m": 0.5, "mom_12_1": 0.5}),
    "mom12_1_rev1m": ("12-1 & retour 1m", {"mom_12_1": 1.0, "mom_1m": -0.5}),
}


def signal_dates(prices, px_wd, cfg):
    """Fins de mois complètes depuis start_date, plus la date « live » si les données s'arrêtent en cours de mois."""
    last = prices.index.max()
    me = pd.DatetimeIndex(prices.index.to_period("M").unique().to_timestamp() + pd.offsets.MonthEnd(0))
    me = me[(me >= pd.Timestamp(cfg.start_date)) & (me >= px_wd.index[0]) & (me <= last)]
    live = last if last > me[-1] else None
    sig = me.append(pd.DatetimeIndex([live])) if live is not None else me
    is_me = np.array([True] * len(me) + ([False] if live is not None else []))
    return sig, is_me


def div_yield_at(dates, prices, div_q, cfg):
    """Dernier rendement du dividende trimestriel connu à la date, remis au cours du jour (DPS 12 mois / cours)."""
    first_price_date = prices.index.min()
    out = np.full((len(dates), prices.shape[1]), np.nan)
    qd = div_q.index
    j = qd.searchsorted(dates, side="right") - 1
    for k, (d, jj) in enumerate(zip(dates, j)):
        if jj < 0: continue
        q = qd[jj]
        if (d - q).days > cfg.max_metric_age_days: continue
        if (q - first_price_date).days < cfg.ttm_warmup_days: continue
        y = div_q.iloc[jj].values
        if cfg.div_yield_reprice:
            y = y * prices.loc[:q].iloc[-1].values / prices.loc[:d].iloc[-1].values
        out[k] = y
    out = pd.DataFrame(out, index=dates, columns=prices.columns)
    return out.where(np.isfinite(out)).clip(lower=0)


def compute_features(dates, inputs, cfg):
    px_wd = inputs.px_wd
    pos = px_wd.index.searchsorted(dates, side="right") - 1
    lr = np.log(px_wd.where(px_wd > 0)).diff()
    def vol(w):
        return lr.rolling(w, min_periods=int(np.ceil(cfg.min_obs_frac * w))).std() * np.sqrt(cfg.annualization)
    def mom(w):
        return px_wd.shift(cfg.mom_skip_days) / px_wd.shift(cfg.mom_skip_days + w) - 1
    raw = {"vol_30d": vol(cfg.vol_short_days), "vol_1y": vol(cfg.vol_long_days),
           "mom_15d": mom(cfg.mom_short_days), "mom_3m": mom(cfg.mom_long_days)}
    alive = pd.DataFrame(px_wd.iloc[pos].notna().values, index=dates, columns=px_wd.columns)
    feats = {}
    for k, df in raw.items():
        a = df.iloc[pos].copy(); a.index = dates
        feats[k] = a.where(alive)
    div_q = metric_wide(inputs.metrics, "div_yield", inputs.prices.columns)
    feats["div_yield"] = div_yield_at(dates, inputs.prices, div_q, cfg).where(alive)
    return feats


def compute_features_x(dates, inputs, cfg):
    """Variables supplémentaires des variantes (§11) : vol 60 et 126 jours, vol baissière, momentums, bêta 1 an.

    Les fondamentaux de la règle post-2023 (abandonnée en §21) ne sont pas calculés.
    """
    px_wd, bench_px = inputs.px_wd, inputs.bench_px
    pos = px_wd.index.searchsorted(dates, side="right") - 1
    alive = pd.DataFrame(px_wd.iloc[pos].notna().values, index=dates, columns=px_wd.columns)
    pxp = px_wd.where(px_wd > 0)
    lr = np.log(pxp).diff()
    def at(df):
        a = df.iloc[pos].copy(); a.index = dates
        return a.where(alive)
    def vol(w): return lr.rolling(w, min_periods=int(np.ceil(cfg.min_obs_frac * w))).std() * np.sqrt(cfg.annualization)
    def mom(a, b): return px_wd.shift(a) / px_wd.shift(b) - 1
    mpv = int(np.ceil(cfg.min_obs_frac * cfg.vol_long_days))
    F = {"vol_60d": at(vol(60)), "vol_126d": at(vol(126)),
         "dvol_1y": at(np.sqrt((lr.clip(upper=0) ** 2).rolling(cfg.vol_long_days, min_periods=mpv).mean() * cfg.annualization)),
         "mom_1m": at(mom(0, 21)), "mom_6m": at(mom(0, 126)), "mom_12_1": at(mom(21, 252))}
    rb = bench_px.reindex(px_wd.index).ffill().pct_change()
    rs = pxp.pct_change(fill_method=None)
    mp = int(np.ceil(cfg.min_obs_frac * cfg.beta_window))
    beta_raw = rs.rolling(cfg.beta_window, min_periods=mp).cov(rb).div(rb.rolling(cfg.beta_window, min_periods=mp).var(), axis=0)
    F["beta_1y"] = at((1 - cfg.beta_shrink) * beta_raw.clip(-1, 3) + cfg.beta_shrink)
    return F


def winsorize_cs(df, lo, hi):
    return df.clip(lower=df.quantile(lo, axis=1), upper=df.quantile(hi, axis=1), axis=0)


def zscore_cs(df):
    sd = df.std(axis=1, ddof=0).replace(0, np.nan)
    return df.sub(df.mean(axis=1), axis=0).div(sd, axis=0)


def build_pillars(features, cfg):
    zf = {k: zscore_cs(winsorize_cs(v, *cfg.winsor_q)) for k, v in features.items()}
    out = {}
    for name, spec in cfg.pillars.items():
        tot = sum(spec["features"].values())
        combo = sum(zf[f] * (w / tot) for f, w in spec["features"].items())
        combo = combo * spec["sign"]
        out[name] = zscore_cs(combo) if cfg.restandardize_pillars else combo
    return out, zf


def pillar_from(spec, sign, z_all, cfg):
    tot = sum(abs(v) for v in spec.values())
    c = sum(z_all[f] * (v / tot) for f, v in spec.items())
    c = c * sign
    return zscore_cs(c) if cfg.restandardize_pillars else c


def pillar_scores(dates, inputs, cfg):
    """Scores (z-scores en coupe transversale) de chaque variante de pilier, et variables brutes.

    Renvoie (pz, features) : pz[("low_vol", clé)], pz[("momentum", clé)] et pz["div_yield"].
    """
    features = compute_features(dates, inputs, cfg)
    pillar_z, feature_z = build_pillars(features, cfg)
    features_x = compute_features_x(dates, inputs, cfg)
    z_all = dict(feature_z)
    z_all.update({k: zscore_cs(winsorize_cs(v, *cfg.winsor_q)) for k, v in features_x.items()})
    pz = {("low_vol", k): pillar_from(spec, -1, z_all, cfg) for k, (_, spec) in LOWVOL_VARIANTS.items()}
    pz.update({("momentum", k): pillar_from(spec, +1, z_all, cfg) for k, (_, spec) in MOM_VARIANTS.items()})
    pz["div_yield"] = pillar_z["div_yield"]
    return pz, features

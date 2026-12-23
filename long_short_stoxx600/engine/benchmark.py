"""Indice de référence « maison » : les titres actuels du STOXX 600, pondérés par capitalisation.

Il a le même biais du survivant que la stratégie (univers = composition actuelle), contrairement à
l'ETF STOXX 600, qui contient les titres sortis de l'indice. Il sert de référence pour la comparaison
et le bêta. La couverture reste un future sur le STOXX 600, seul instrument négociable.

Construction (achat-conservation à nombre d'actions constant) :
- capitalisation d'un titre au début du mois de détention = capitalisation actuelle en euros
  (``mcap_eur`` le plus récent de metrics_quarterly, sinon celui de universe.csv)
  × cours au début du mois / dernier cours × change EUR de la date / change EUR actuel ;
- rendement du mois = moyenne des rendements totaux des titres (devise locale, comme la stratégie),
  pondérée par ces capitalisations. Un titre entre le premier mois où il a un cours, à sa capitalisation.

Avec un nombre d'actions constant, pondérer par la capitalisation de chaque début de mois revient à
garder les poids de janvier 2010 et à les laisser dériver avec les cours. Les rachats, émissions et
divisions non ajustées sont ignorés : la capitalisation de 2010 est une reconstitution.

Garde-fou : la capitalisation reconstituée est bornée à ``MAX_CAP_RATIO`` fois la capitalisation
actuelle. Sans lui, les titres recapitalisés depuis 2010 (Monte dei Paschi, Torm, Vallourec, cours
divisé par 40 à 3 500) prennent jusqu'à 95 % de l'indice, car leur nombre d'actions a explosé.
Sensibilité du rendement annuel 2011-2026 : borne 3 → 8,3 %, 5 → 7,8 %, 10 → 6,9 % (ETF : 8,1 %).
"""
import numpy as np
import pandas as pd

MAX_CAP_RATIO = 5.0
BENCH_NAME = "Indice maison : titres actuels du STOXX 600, capitalisation reconstituée, achat-conservation depuis 2010"


def current_mcap_eur(inputs, columns):
    """Capitalisation actuelle en euros par titre (NaN si inconnue)."""
    cap = pd.Series(np.nan, index=columns, dtype=float)
    from .data import metric_wide
    q = metric_wide(inputs.metrics, "mcap_eur", columns)
    if len(q):
        cap = q.sort_index().ffill().iloc[-1].astype(float)
    if inputs.universe is not None and "mcap_eur" in inputs.universe.columns:
        cap = cap.fillna(inputs.universe["mcap_eur"].reindex(columns).astype(float))
    return cap


def fx_per_eur(inputs, columns, dates):
    """Devise par euro de chaque titre aux dates données (1 pour l'euro ou faute de donnée)."""
    from .market import FX_COLUMNS
    out = np.ones((len(dates), len(columns)))
    bm, uni = inputs.bm, inputs.universe
    if bm is None or uni is None:
        return out
    ccy = uni["currency"].reindex(columns)
    fx = bm.reindex(pd.DatetimeIndex(dates), method="ffill")
    for j, c in enumerate(ccy):
        col = FX_COLUMNS.get(c) if isinstance(c, str) else None
        if col in fx.columns:
            out[:, j] = fx[col].values
    return np.where(np.isfinite(out) & (out > 0), out, 1.0)


def reconstructed_mcap_eur(inputs, dates):
    """Capitalisation de chaque titre aux dates données, en euros, à nombre d'actions constant (NaN sans cours).

    Capitalisation actuelle × cours de la date / dernier cours, corrigée du change. Sert au filtre de taille :
    un titre minuscule à la date n'est dans l'univers que parce qu'il a monté depuis. Les émissions d'actions
    sont ignorées : la capitalisation d'une société qui a beaucoup émis est surestimée dans le passé.
    """
    px = inputs.px_wd.ffill()
    pos = px.index.searchsorted(pd.DatetimeIndex(dates), side="right") - 1
    last_px = np.array([s.dropna().iloc[-1] if s.notna().any() else np.nan for _, s in px.items()])
    fx_now = fx_per_eur(inputs, px.columns, [px.index[-1]])[0]
    return current_mcap_eur(inputs, px.columns).values * px.iloc[pos].values / last_px * fx_now / fx_per_eur(inputs, px.columns, dates)


def bench_weights(inputs, hold, max_cap_ratio=MAX_CAP_RATIO):
    """Poids (somme 1 par ligne valide) de chaque titre au début de chaque mois de détention."""
    px = inputs.px_wd.ffill()
    cols = px.columns
    cap_now = current_mcap_eur(inputs, cols).values
    last_px = np.array([s.dropna().iloc[-1] if s.notna().any() else np.nan for _, s in px.items()])
    last_day = px.index[-1]
    fx_now = fx_per_eur(inputs, cols, [last_day])[0]
    starts = pd.DatetimeIndex(hold["start"])
    ok = ~starts.isna()
    p0 = np.full((len(starts), len(cols)), np.nan)
    p0[ok] = px.reindex(starts[ok]).values
    fx0 = np.ones_like(p0)
    fx0[ok] = fx_per_eur(inputs, cols, starts[ok])
    with np.errstate(divide="ignore", invalid="ignore"):
        cap = cap_now * np.minimum(p0 / last_px * (fx_now / fx0), max_cap_ratio)
    tr = hold["TR"].values
    cap = np.where(np.isfinite(cap) & (cap > 0) & np.isfinite(tr), cap, 0.0)
    tot = cap.sum(axis=1, keepdims=True)
    return pd.DataFrame(np.divide(cap, tot, out=np.zeros_like(cap), where=tot > 0), index=hold["TR"].index, columns=cols)


def bench_returns(inputs, hold, max_cap_ratio=MAX_CAP_RATIO):
    """Rendement mensuel de l'indice maison sur les mêmes périodes que les titres (NaN si invalide)."""
    w = bench_weights(inputs, hold, max_cap_ratio)
    r = (w.values * np.nan_to_num(hold["TR"].values)).sum(axis=1)
    valid = hold["valid"].values & (w.values.sum(axis=1) > 0)
    return pd.Series(np.where(valid, r, np.nan), index=hold["TR"].index), w

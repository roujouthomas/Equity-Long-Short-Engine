"""Lecture des CSV d'entrée du moteur et nettoyage des cours (notebook v3, §2).

Les fichiers peuvent être compressés (.csv.gz, comme dans data/stoxx600_extraction/) ou non.
Provenance par défaut : extraction Yahoo Finance (API) du 9 décembre 2026.
"""
import glob
import os
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

DEFAULT_DATA_DIR = Path(__file__).resolve().parents[1] / "data" / "stoxx600_extraction"
PROVIDER = "Yahoo Finance"
EXTRACTED_ON = "2026-12-09"

BENCH_COL, RF_COL = "STOXX600", "RF_INDEX"


@dataclass(frozen=True)
class Inputs:
    prices: pd.DataFrame          # cours de clôture nettoyés, 7j/7, devise locale
    px_wd: pd.DataFrame           # mêmes cours, jours ouvrés seulement
    bench_px: pd.Series           # STOXX 600, indice de prix (colonne STOXX600)
    rf_index: pd.Series           # indice cumulé du taux sans risque, base 100
    metrics: pd.DataFrame         # fondamentaux trimestriels, format long
    universe: pd.DataFrame        # nom, pays, secteur, devise ; None si absent
    bm: pd.DataFrame              # benchmark_monthly : ETF, change ; None si absent
    clean_log: pd.DataFrame       # corrections apportées aux cours
    data_dir: Path


def find_file(data_dir, stem):
    """Fichier `stem` du dossier : nom exact (.csv puis .csv.gz), sinon le plus récent qui contient `stem`."""
    d = Path(data_dir)
    for name in (f"{stem}.csv", f"{stem}.csv.gz"):
        if (d / name).is_file():
            return d / name
    c = glob.glob(os.path.join(str(d), f"*{stem}*.csv")) + glob.glob(os.path.join(str(d), f"*{stem}*.csv.gz"))
    return Path(max(c, key=os.path.getmtime)) if c else None


def metric_wide(metrics, name, columns):
    m = metrics[metrics["metric"] == name].drop(columns="metric").set_index("date").sort_index()
    return m.reindex(columns=columns).astype(float)


def clean_prices(px, cfg):
    """Corrige les changements d'unité (pence <-> livres) et les pics isolés, titre par titre.

    Renvoie (cours nettoyés, journal des corrections). Les vrais mouvements qui ne reviennent
    pas (krach, OPA, scission) ne sont pas touchés.
    """
    unit_factor, unit_tol = cfg.unit_factor, cfg.unit_tol
    spike_move, spike_obs, spike_revert = cfg.spike_move, cfg.spike_obs, cfg.spike_revert
    lo, hi = unit_factor / unit_tol, unit_factor * unit_tol
    thr = np.log(spike_move)
    out = px.copy(); log = []
    for t in px.columns:
        v = px[t].values.astype(float)
        idx = np.flatnonzero(np.isfinite(v) & (v > 0))
        if len(idx) < 3:
            continue
        x = v[idx].copy(); dates = px.index[idx]; changed = False
        r = x[1:] / x[:-1]
        ev = np.flatnonzero(((r >= lo) & (r <= hi)) | ((r <= 1 / lo) & (r >= 1 / hi)))
        if len(ev):
            lf = np.zeros(len(x))
            for k in ev:
                lf[k] = np.log(unit_factor) if r[k] > 1 else -np.log(unit_factor)
                log.append((t, dates[k + 1].date(), "unité x%g" % (unit_factor if r[k] > 1 else 1 / unit_factor), float(r[k])))
            x = x * np.exp(np.cumsum(lf[::-1])[::-1]); changed = True
        cand = list(np.flatnonzero(np.abs(np.diff(np.log(x))) >= thr) + 1)
        for i in cand:
            m = np.log(x[i] / x[i - 1])
            if abs(m) < thr:
                continue
            for k in range(1, spike_obs + 1):
                j = i + k
                if j >= len(x):
                    break
                if abs(np.log(x[j] / x[i - 1])) <= spike_revert * abs(m):
                    log.append((t, dates[i].date(), "pic isolé (%d obs)" % k, float(np.exp(m))))
                    x[i:j] = x[i - 1]; changed = True
                    break
        if changed:
            out.iloc[idx, out.columns.get_loc(t)] = x
    return out, pd.DataFrame(log, columns=["ticker", "date", "correction", "ratio"])


def load_inputs(data_dir=DEFAULT_DATA_DIR, cfg=None):
    from .config import DEFAULT_CONFIG
    cfg = DEFAULT_CONFIG if cfg is None else cfg
    data_dir = Path(data_dir)
    missing = [s for s in ("prices_close", "metrics_quarterly", "risk_free") if find_file(data_dir, s) is None]
    if missing:
        raise FileNotFoundError(f"Fichiers introuvables dans {data_dir} : {missing}")

    px_all = pd.read_csv(find_file(data_dir, "prices_close"), index_col=0, parse_dates=True).sort_index()
    if BENCH_COL not in px_all.columns:
        raise ValueError("La couverture par l'indice exige la colonne STOXX600 dans prices_close.csv")
    bench_px = px_all[BENCH_COL].astype(float)
    prices = px_all.drop(columns=[c for c in (BENCH_COL, RF_COL) if c in px_all.columns]).astype(float)
    prices = prices.loc[:, ~prices.columns.duplicated()]
    if cfg.clean_prices:
        prices, clean_log = clean_prices(prices, cfg)
    else:
        clean_log = pd.DataFrame(columns=["ticker", "date", "correction", "ratio"])

    rf_df = pd.read_csv(find_file(data_dir, "risk_free"), index_col=0, parse_dates=True).sort_index()
    metrics = pd.read_csv(find_file(data_dir, "metrics_quarterly"), parse_dates=["date"])

    f = find_file(data_dir, "universe")
    universe = pd.read_csv(f).set_index("ticker") if f else None
    f = find_file(data_dir, "benchmark_monthly")
    bm = pd.read_csv(f, parse_dates=["date"]).set_index("date").sort_index() if f else None
    if cfg.convert_to_eur and (universe is None or bm is None):
        raise FileNotFoundError("convert_to_eur=True demande universe.csv et benchmark_monthly.csv")

    px_wd = prices[prices.index.day_of_week < 5]
    return Inputs(prices=prices, px_wd=px_wd, bench_px=bench_px, rf_index=rf_df["rf_index"].astype(float),
                  metrics=metrics, universe=universe, bm=bm, clean_log=clean_log, data_dir=data_dir)

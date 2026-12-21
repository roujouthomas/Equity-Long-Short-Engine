"""Point d'entrée du moteur : préparer le marché et la couverture, puis simuler un candidat.

    from long_short_stoxx600.engine import load_engine, run, A, B
    eng = load_engine()                  # lit data/stoxx600_extraction/*.csv.gz (quelques secondes)
    res = run(eng, A)                    # moteur quotidien exact, frais par défaut
    res.sim.monthly["ret_total"]         # rendements mensuels nets, décimal

Unités : rendements et frais en décimal du capital par mois ; poids en fraction du capital.
"""
from dataclasses import dataclass

import numpy as np

from .config import DEFAULT_CONFIG
from .data import DEFAULT_DATA_DIR
from .hedge import cand_from_legs, prepare_hedge
from .market import load_market
from .portfolio import legs
from .risk import make_overlay
from .simulate import fin_engine
from .stats import cost_breakdown, fin_stats, turnover_of


@dataclass(frozen=True)
class Engine:
    market: object
    hedge: object

    @property
    def cfg(self):
        return self.market.cfg


@dataclass(frozen=True)
class RunResult:
    candidate: object
    sim: object            # Simulation : monthly, targets, contrib
    long_w: np.ndarray     # poids cibles de la jambe longue avant facteur de risque (dates de signal x titres)
    short_w: np.ndarray
    hedge_beta: np.ndarray  # bêta couvert par date de signal (κ compris, avant facteur de risque)
    kappa: np.ndarray       # κ par date de signal
    beta_ex_ante: np.ndarray  # bêta ex ante du portefeuille, avant κ

    @property
    def monthly(self):
        return self.sim.monthly


def load_engine(data_dir=DEFAULT_DATA_DIR, cfg=DEFAULT_CONFIG, market=None, index_div_yield=None):
    market = load_market(data_dir, cfg) if market is None else market
    return Engine(market=market, hedge=prepare_hedge(market, index_div_yield))


def run(engine, candidate, *, spread_bps=None, repo_bps=None, repo_add_rf=None, hedge_tc_bps=None, position_cap=None):
    """Moteur quotidien exact pour un candidat (notebook v3, `fin_run`). `position_cap` : plafond par titre, fraction du capital."""
    m, h, cfg = engine.market, engine.hedge, engine.cfg
    tc = cfg.spread_bps if spread_bps is None else spread_bps
    rp = cfg.repo_bps if repo_bps is None else repo_bps
    ar = cfg.repo_add_rf if repo_add_rf is None else repo_add_rf
    ht = cfg.hedge_tc_bps if hedge_tc_bps is None else hedge_tc_bps
    cap = cfg.position_cap if position_cap is None else position_cap
    scap = min(candidate.short_cap, cap)
    Wl, Ws = legs(m, candidate.low_risk, candidate.momentum, candidate.scheme, candidate.hold, candidate.weights, cap, scap)
    Wn = Wl - Ws; Wn[:m.rows[0]] = 0.0
    _, _, _, bp, kap, bp0 = cand_from_legs(m, Wl, Ws, h.betax, h.hunit, h.repo_row, cfg.hedge_calib, scap)
    hb = np.zeros(m.T); hb[m.rows] = bp
    kappa = np.ones(m.T); kappa[m.rows] = kap
    beta0 = np.zeros(m.T); beta0[m.rows] = bp0
    sim = fin_engine(m, Wn, hb, h, cap=cap, short_cap=scap, tc_bps=tc, repo_bps=rp, add_rf=ar, hedge_tc_bps=ht,
                     ovl=make_overlay(candidate.risk_rule))
    return RunResult(candidate=candidate, sim=sim, long_w=Wl, short_w=Ws, hedge_beta=hb, kappa=kappa, beta_ex_ante=beta0)


def summary(engine, candidate, *, spread_bps=None):
    """Statistiques, frais par poste (% du capital par an) et turnover, comme les §25 et §26 du notebook."""
    res = run(engine, candidate, spread_bps=spread_bps)
    margin_only = run(engine, candidate, spread_bps=spread_bps, repo_add_rf=False)
    m = res.monthly
    costs = {k: v * 100 for k, v in cost_breakdown(m, margin_only.monthly).items()}
    return {"stats": fin_stats(m), "costsPct": costs, "turnover": turnover_of(m),
            "meanExposure": float(m["f"].mean()), "months": len(m), "result": res}

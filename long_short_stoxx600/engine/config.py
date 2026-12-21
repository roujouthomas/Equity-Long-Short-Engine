"""Paramètres du moteur long/short STOXX 600 (cellule de paramètres du notebook v3, §1).

Les valeurs par défaut sont celles qui produisent la fiche et resultats/rets_v3.csv. Les
paramètres de A et B sont figés : ce fichier ne sert pas à les ré-optimiser.

Hypothèses du moteur (fiche p. 8-9, notebook v3 §21) :
- short financé à ESTER + 40 bps par an sur le notionnel short, sans rémunération du
  produit de la vente (``repo_bps``, ``repo_add_rf``) ;
- spread de 4 bps par unité de notionnel échangé, achat ou vente (``spread_bps``) ;
- couverture du bêta par un future sur le STOXX 600 : 1 bp par unité de notionnel de
  couverture échangé (``hedge_tc_bps``) ; P&L du future = −bêta × (rendement de l'indice
  + dividende de l'indice − ESTER). Le dividende (``index_div_yield``, 3,5 %/an, hypothèse)
  ne s'ajoute que si l'indice est un indice de prix ; avec l'ETF dividendes réinvestis, il vaut 0 ;
- rendements des titres en devise locale par défaut (``convert_to_eur=False``) : c'est la
  convention qui reproduit la fiche. Avec ``convert_to_eur=True``, chaque titre est converti
  en euros sans couverture de change (issue #17) ;
- indice de référence : quand benchmark_monthly.csv est fourni, le moteur remplace
  l'indice de prix par ``ret_stoxx600``, qui est l'ETF dividendes réinvestis. Le dividende
  de 3,5 % n'est alors plus ajouté (correction de l'issue #18, double comptage).
  Cette série reste celle du future de couverture ;
- indice de comparaison et de bêta (``benchmark``) : par défaut l'indice maison
  (engine/benchmark.py), titres actuels du STOXX 600 pondérés par capitalisation reconstituée,
  achat-conservation depuis 2010 : même biais du survivant que la stratégie. Le bêta réalisé,
  la mesure de couverture retenue et le filtre |bêta| ≤ 0,10 se lisent contre lui.
  ``benchmark="stoxx600"`` revient à l'ETF STOXX 600 (avant le 21 décembre 2026).
"""
from dataclasses import dataclass, field, replace

# Définition des piliers de départ (notebook §1, PILLARS) : sens +1 = plus haut = mieux.
PILLARS = {
    "low_vol": {"sign": -1, "features": {"vol_30d": 0.5, "vol_1y": 0.5}},
    "div_yield": {"sign": +1, "features": {"div_yield": 1.0}},
    "momentum": {"sign": +1, "features": {"mom_15d": 0.5, "mom_3m": 0.5}},
}


@dataclass(frozen=True)
class EngineConfig:
    # portefeuille
    n_long: int = 20
    n_short: int = 20
    long_exposure: float = 1.0
    short_exposure: float = 1.0
    start_date: str = "2010-01-01"
    min_universe: int = 100
    exec_lag_bd: int = 0
    # fenêtres (jours ouvrés)
    vol_short_days: int = 30
    vol_long_days: int = 252
    mom_short_days: int = 15
    mom_long_days: int = 63
    mom_skip_days: int = 0
    min_obs_frac: float = 0.8
    annualization: int = 252
    # standardisation
    winsor_q: tuple = (0.01, 0.99)
    restandardize_pillars: bool = True
    # rendement du dividende
    div_yield_reprice: bool = True
    max_metric_age_days: int = 135
    ttm_warmup_days: int = 364
    # nettoyage des cours (erreurs Yahoo : pence/livres, pics isolés)
    clean_prices: bool = True
    unit_factor: float = 100.0
    unit_tol: float = 2.5
    spike_move: float = 1.5
    spike_obs: int = 7
    spike_revert: float = 0.25
    # rendements des titres
    dividend_mode: str = "carry"
    convert_to_eur: bool = False
    max_abs_stock_ret: float = None
    # bêta 1 an d'un titre (pilier faible risque « bêta »)
    beta_window: int = 252
    beta_shrink: float = 1 / 3
    # coûts des stratégies finales (notebook §21)
    repo_bps: float = 40.0
    repo_add_rf: bool = True
    spread_bps: float = 4.0
    hedge_tc_bps: float = 1.0
    index_div_yield: float = 0.035
    benchmark: str = "maison"            # "maison" ou "stoxx600"
    bench_max_cap_ratio: float = 5.0     # borne de la capitalisation reconstituée (× actuelle)
    # couverture par le future (notebook §22)
    hedge_window: int = 252
    hedge_h: object = "auto"
    hedge_shrink: object = "auto"
    hedge_calib: bool = True
    hedge_calib_min: int = 36
    kappa_bounds: tuple = (0.5, 2.0)
    position_cap: float = 0.10
    pillars: dict = field(default_factory=lambda: PILLARS, compare=False, hash=False)

    def with_(self, **changes):
        return replace(self, **changes)


DEFAULT_CONFIG = EngineConfig()

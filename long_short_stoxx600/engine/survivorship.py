"""Biais du survivant : ce que l'univers rapporte sans aucun signal, et rendement corrigé d'une stratégie.

L'univers est la composition actuelle du STOXX 600 : ses titres ont, par construction, bien traversé la
période. Une stratégie longue de 1 et short de 0,5 encaisse ce biais sur la différence. La v3 l'évitait en
gardant 100 % / 100 % (docs/historique.md, §3). Quand le short est réduit, on le mesure et on le retire :

- `universe_excess` : rendement mensuel, par unité de notionnel, de tout l'univers (inverse de la vol 1 an)
  couvert en bêta par le future. Aucun signal : tout ce qu'il gagne vient de l'univers ;
- `corrected_excess` : rendement en excès de la stratégie − exposition nette × `universe_excess`.

Pour une stratégie 100 % / 100 %, la correction est nulle. Rendements en décimal par mois.
"""
import numpy as np

from .benchmark import reconstructed_mcap_eur


def universe_excess(engine, min_cap_bn=0):
    """Une valeur par mois de la période commune (`engine.market.rows`)."""
    m, h = engine.market, engine.hedge
    cap = reconstructed_mcap_eur(m.inputs, m.sig)
    with np.errstate(invalid="ignore"):
        ok = (cap >= max(min_cap_bn * 1e9, 1.0)) & (m.vol1y > 0)
    w = np.where(ok, 1.0 / np.where(ok, m.vol1y, 1.0), 0.0)
    total = w.sum(axis=1, keepdims=True)
    w = np.divide(w, total, out=np.zeros_like(w), where=total > 0)
    return ((w * m.trv).sum(axis=1) - (w * h.betax).sum(axis=1) * h.hunit)[m.rows]


def corrected_excess(engine, result):
    """Rendement mensuel en excès d'un `RunResult`, net du biais du survivant porté par son exposition nette."""
    mo = result.monthly
    net = (mo["long_exp"] - mo["short_exp"]).values
    return mo["ret_excess"].values - net * universe_excess(engine, result.candidate.min_cap_bn)

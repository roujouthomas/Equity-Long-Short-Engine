"""Règles de réduction du risque (notebook v3, §22 et §24), calculées avec le passé seulement.

- Vol cible (vt6, vt8, vt10) : facteur f = min(1, cible / vol des 12 derniers mois du rendement
  en excès ramené à pleine exposition), au moins 6 mois d'historique, f ≥ 0,25.
- Réduction après perte (dd) : f baisse linéairement de 1 à 0,25 quand le drawdown passe de d0 à d1.
Le facteur multiplie les deux jambes et le ratio de couverture du mois.
"""
import numpy as np

RISK_RULES = {
    "none": None,
    "vt6": ("vol", {"target": 0.06}),
    "vt8": ("vol", {"target": 0.08}),
    "vt10": ("vol", {"target": 0.10}),
    "dd3-10": ("dd", {"d0": 0.03, "d1": 0.10}),
    "dd5-15": ("dd", {"d0": 0.05, "d1": 0.15}),
}


class Overlay:
    """Règle vectorisée sur K stratégies. L'état (historique, valeur, sommet) est propre à chaque simulation."""

    def __init__(self, kind, **p):
        self.kind, self.p = kind, p

    def label(self):
        if self.kind == "vol": return f"vol cible {self.p['target']:.0%}"
        if self.kind == "dd": return f"drawdown {self.p['d0']:.0%}-{self.p['d1']:.0%}"
        return "aucune"

    def start(self, K):
        self.K, self.u, self.nav, self.peak = K, [], np.ones(K), np.ones(K)

    def factor(self):
        p = self.p; fmin = p.get("fmin", 0.25)
        if self.kind == "vol":
            if len(self.u) < p.get("min_obs", 6): return np.ones(self.K)
            sd = np.std(np.array(self.u[-p.get("lookback", 12):]), axis=0, ddof=1) * np.sqrt(12)
            return np.clip(p["target"] / np.maximum(sd, 1e-9), fmin, 1.0)
        if self.kind == "dd":
            dd = 1 - self.nav / self.peak
            return np.clip(1 - (dd - p["d0"]) / (p["d1"] - p["d0"]) * (1 - fmin), fmin, 1.0)
        return np.ones(self.K)

    def update(self, ex, ret, f):
        self.u.append(ex / np.maximum(f, 1e-9)); self.nav = self.nav * (1 + ret); self.peak = np.maximum(self.peak, self.nav)


def make_overlay(rule):
    """Nouvelle règle (état vierge) pour une clé de RISK_RULES ; None pour « none »."""
    if rule not in RISK_RULES:
        raise ValueError(f"Règle de risque inconnue : {rule}. Valeurs possibles : {', '.join(RISK_RULES)}.")
    spec = RISK_RULES[rule]
    return None if spec is None else Overlay(spec[0], **spec[1])

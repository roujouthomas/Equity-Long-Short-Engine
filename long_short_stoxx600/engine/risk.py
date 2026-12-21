"""Règles de réduction du risque (notebook v3, §22 et §24), calculées avec le passé seulement.

- Vol cible (vt6, vt8, vt10) : facteur f = min(1, cible / vol des 12 derniers mois du rendement
  en excès ramené à pleine exposition), au moins 6 mois d'historique, f ≥ 0,25.
- Réduction après perte (dd) : f baisse linéairement de 1 à 0,25 quand le drawdown passe de d0 à d1.
- Coupe-circuit (cb4, cb6, cb8, seul ou ajouté à une autre règle : vt6_cb6…) : si le rendement en
  excès du mois est inférieur à −4, −6 ou −8 %, le facteur est multiplié par 0,5 le mois suivant,
  puis remonte de 0,25 par mois jusqu'à 1.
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
CB_LOSSES = {"cb4": 0.04, "cb6": 0.06, "cb8": 0.08}
CB_CUT, CB_STEP = 0.5, 0.25
for _base, _spec in list(RISK_RULES.items()):
    for _cb, _loss in CB_LOSSES.items():
        _kind, _p = ("none", {}) if _spec is None else _spec
        RISK_RULES[_cb if _spec is None else f"{_base}_{_cb}"] = (_kind, {**_p, "cb": _loss})


class Overlay:
    """Règle vectorisée sur K stratégies. L'état (historique, valeur, sommet) est propre à chaque simulation."""

    def __init__(self, kind, **p):
        self.kind, self.p = kind, p

    def label(self):
        base = ""
        if self.kind == "vol": base = f"vol cible {self.p['target']:.0%}"
        if self.kind == "dd": base = f"drawdown {self.p['d0']:.0%}-{self.p['d1']:.0%}"
        cb = f"coupe-circuit {self.p['cb']:.0%}" if self.p.get("cb") else ""
        return " + ".join(x for x in (base, cb) if x) or "aucune"

    def start(self, K):
        self.K, self.u, self.nav, self.peak, self.fcb = K, [], np.ones(K), np.ones(K), np.ones(K)

    def factor(self):
        return self.base_factor() * self.fcb if self.p.get("cb") else self.base_factor()

    def base_factor(self):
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
        if self.p.get("cb"):
            self.fcb = np.where(ex < -self.p["cb"], self.p.get("cut", CB_CUT), np.minimum(1.0, self.fcb + self.p.get("step", CB_STEP)))


def make_overlay(rule):
    """Nouvelle règle (état vierge) pour une clé de RISK_RULES ; None pour « none »."""
    if rule not in RISK_RULES:
        raise ValueError(f"Règle de risque inconnue : {rule}. Valeurs possibles : {', '.join(RISK_RULES)}.")
    spec = RISK_RULES[rule]
    return None if spec is None else Overlay(spec[0], **spec[1])

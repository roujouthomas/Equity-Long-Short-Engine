"""Clé de candidat (backend/API.md) : faible risque . momentum . pondération . détention . poids . règle.

Exemple : A = beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.cb4 ; B = la même avec vt10_cb4.
Septième partie facultative : plafond de la jambe short en %, « s6 » ou « s7 » (absente = 10 %, comme la
jambe longue). La règle peut porter un coupe-circuit : cb6, vt6_cb6…
Seules les valeurs de la grille du notebook (§23) sont acceptées : une clé hors grille lève
ValueError (l'API répond 400).
"""
from dataclasses import dataclass

from .features import LOWVOL_VARIANTS, MOM_VARIANTS
from .risk import RISK_RULES

HOLDS = (0, 3)
SHORT_CAPS_PCT = (10, 7, 6)
WEIGHTINGS = ("eq", "ivol")
PILLAR_MIN, PILLAR_MAX, PILLAR_STEP = 10, 50, 5


@dataclass(frozen=True)
class Candidate:
    low_risk: str
    momentum: str
    weighting: str
    hold: int
    weights_pct: tuple      # faible risque, dividende, momentum, en %
    risk_rule: str = "none"
    short_cap_pct: int = 10

    def __post_init__(self):
        if self.low_risk not in LOWVOL_VARIANTS:
            raise ValueError(f"Faible risque inconnu : {self.low_risk}. Valeurs possibles : {', '.join(LOWVOL_VARIANTS)}.")
        if self.momentum not in MOM_VARIANTS:
            raise ValueError(f"Momentum inconnu : {self.momentum}. Valeurs possibles : {', '.join(MOM_VARIANTS)}.")
        if self.weighting not in WEIGHTINGS:
            raise ValueError(f"Pondération inconnue : {self.weighting}. Valeurs possibles : eq, ivol.")
        if self.hold not in HOLDS:
            raise ValueError(f"Détention minimale hors grille : {self.hold} mois. Valeurs possibles : 0 ou 3.")
        w = self.weights_pct
        if (len(w) != 3 or sum(w) != 100
                or any(not (PILLAR_MIN <= x <= PILLAR_MAX) or x % PILLAR_STEP for x in w)):
            raise ValueError(f"Poids des piliers hors grille : {w}. Chaque poids va de {PILLAR_MIN} à {PILLAR_MAX} % "
                             f"par pas de {PILLAR_STEP}, somme 100 %.")
        if self.risk_rule not in RISK_RULES:
            raise ValueError(f"Règle de risque inconnue : {self.risk_rule}. Valeurs possibles : {', '.join(RISK_RULES)}.")
        if self.short_cap_pct not in SHORT_CAPS_PCT:
            raise ValueError(f"Plafond short hors grille : {self.short_cap_pct} %. Valeurs possibles : {', '.join(map(str, SHORT_CAPS_PCT))}.")

    @property
    def key(self):
        w = "-".join(str(x) for x in self.weights_pct)
        sc = "" if self.short_cap_pct == 10 else f".s{self.short_cap_pct}"
        return f"{self.low_risk}.{self.momentum}.{self.weighting}.h{self.hold}.w{w}.{self.risk_rule}{sc}"

    @property
    def weights(self):
        """Poids en fraction (0,20 ; 0,35 ; 0,45), comme les tuples de la grille du notebook."""
        return tuple(x / 100 for x in self.weights_pct)

    @property
    def short_cap(self):
        return self.short_cap_pct / 100

    @property
    def scheme(self):
        return {"eq": "equal", "ivol": "invvol"}[self.weighting]

    def describe(self):
        return (f"faible risque {LOWVOL_VARIANTS[self.low_risk][0]} | momentum {MOM_VARIANTS[self.momentum][0]} | "
                f"pondération {self.scheme} | détention min. {self.hold} mois | poids {'/'.join(map(str, self.weights_pct))} % | "
                f"plafond short {self.short_cap_pct} % | règle de risque {self.risk_rule}")


def parse_key(key):
    parts = str(key).split(".")
    if len(parts) == 7 and parts[6][:1] == "s" and parts[6][1:].isdigit():
        scap = int(parts[6][1:]); parts = parts[:6]
    else:
        scap = 10
    if len(parts) != 6:
        raise ValueError(f"Clé de candidat invalide : {key!r}. Format : faible_risque.momentum.pondération.hN.wA-B-C.règle[.sN].")
    lv, mo, sc, hd, w, rule = parts
    if not hd.startswith("h") or not hd[1:].isdigit():
        raise ValueError(f"Détention invalide dans la clé : {hd!r} (h0 ou h3).")
    ws = w[1:].split("-") if w.startswith("w") else []
    if len(ws) != 3 or not all(x.isdigit() for x in ws):
        raise ValueError(f"Poids invalides dans la clé : {w!r} (par exemple w20-35-45).")
    return Candidate(lv, mo, sc, int(hd[1:]), tuple(int(x) for x in ws), rule, scap)


# Grille du 21 décembre 2026 (indice maison, plafond short et coupe-circuit) : notebook v3 §24.
A = Candidate("beta1y", "mom12_1_rev1m", "ivol", 0, (25, 30, 45), "cb4")
B = Candidate("beta1y", "mom12_1_rev1m", "ivol", 0, (25, 30, 45), "vt10_cb4")
STRATEGIES = {"A": A, "B": B}

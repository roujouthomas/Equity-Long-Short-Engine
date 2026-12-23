"""Clé de candidat (backend/API.md) : faible risque . momentum . pondération . détention . poids . règle.

Exemple : A = beta1y.mom12_1_rev1m.ivol.h0.w25-30-45.cb4 ; B = la même avec vt10_cb4.
Septième partie facultative : plafond de la jambe short en %, « s6 » ou « s7 » (absente = 10 %, comme la
jambe longue). La règle peut porter un coupe-circuit : cb6, vt6_cb6…

Matrice élargie du 22 décembre 2026 (docs/analyse_criteres_2026-12-22.md), segments facultatifs, dans cet ordre
après la règle et le plafond short ; absents = réglage d'origine :
- « n40 », « n60 » : nombre de titres par jambe (absent = 20) ;
- « sec » : scores centrés par secteur (chaque titre est comparé à ceux de son secteur) ;
- « cap1 » : titres d'au moins 1 Md EUR de capitalisation reconstituée à la date du signal ;
- « xb » : jambe short réduite pour égaler le bêta de la jambe longue (absent = 100 % du capital).
Exemple : beta1y.mom12_1_rev1m.ivol.h0.w35-30-35.vt6.n60.sec.cap1.xb.
Seules les valeurs de la grille du notebook (§23) sont acceptées : une clé hors grille lève
ValueError (l'API répond 400).
"""
import re
from dataclasses import dataclass

from .features import LOWVOL_VARIANTS, MOM_VARIANTS
from .risk import RISK_RULES

HOLDS = (0, 3)
SHORT_CAPS_PCT = (10, 7, 6)
WEIGHTINGS = ("eq", "ivol")
LEG_SIZES = (20, 40, 60)
MIN_CAPS_BN = (0, 1)
SHORT_EXPOSURES = ("full", "beta")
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
    leg_size: int = 20            # titres par jambe
    sector_neutral: bool = False  # scores centrés par secteur
    min_cap_bn: int = 0           # capitalisation reconstituée minimale à la date, Md EUR (0 = pas de filtre)
    short_exposure: str = "full"  # « full » : 100 % du capital ; « beta » : bêta de la jambe longue égalé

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
        for value, allowed, name in ((self.leg_size, LEG_SIZES, "Nombre de titres par jambe"), (self.min_cap_bn, MIN_CAPS_BN, "Capitalisation minimale"),
                                     (self.short_exposure, SHORT_EXPOSURES, "Exposition short")):
            if value not in allowed:
                raise ValueError(f"{name} hors grille : {value}. Valeurs possibles : {', '.join(map(str, allowed))}.")

    @property
    def key(self):
        w = "-".join(str(x) for x in self.weights_pct)
        sc = "" if self.short_cap_pct == 10 else f".s{self.short_cap_pct}"
        sc += "" if self.leg_size == 20 else f".n{self.leg_size}"
        sc += ".sec" if self.sector_neutral else ""
        sc += f".cap{self.min_cap_bn}" if self.min_cap_bn else ""
        sc += ".xb" if self.short_exposure == "beta" else ""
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
                f"plafond short {self.short_cap_pct} % | règle de risque {self.risk_rule} | {self.leg_size} titres par jambe"
                + (" | neutre par secteur" if self.sector_neutral else "")
                + (f" | capitalisation ≥ {self.min_cap_bn} Md EUR" if self.min_cap_bn else "")
                + (" | short au bêta de la jambe longue" if self.short_exposure == "beta" else ""))


_EXTRA = re.compile(r"(?:\.s(?P<s>\d+))?(?:\.n(?P<n>\d+))?(?P<sec>\.sec)?(?:\.cap(?P<cap>\d+))?(?P<xb>\.xb)?")


def parse_key(key):
    parts = str(key).split(".")
    extra = {}
    match = _EXTRA.fullmatch("".join("." + x for x in parts[6:]))
    if len(parts) < 6 or match is None:
        raise ValueError(f"Clé de candidat invalide : {key!r}. Format : faible_risque.momentum.pondération.hN.wA-B-C.règle[.sN][.nN][.sec][.capN][.xb].")
    if match["n"]:
        extra["leg_size"] = int(match["n"])
    if match["sec"]:
        extra["sector_neutral"] = True
    if match["cap"]:
        extra["min_cap_bn"] = int(match["cap"])
    if match["xb"]:
        extra["short_exposure"] = "beta"
    scap = int(match["s"] or 10); parts = parts[:6]
    lv, mo, sc, hd, w, rule = parts
    if not hd.startswith("h") or not hd[1:].isdigit():
        raise ValueError(f"Détention invalide dans la clé : {hd!r} (h0 ou h3).")
    ws = w[1:].split("-") if w.startswith("w") else []
    if len(ws) != 3 or not all(x.isdigit() for x in ws):
        raise ValueError(f"Poids invalides dans la clé : {w!r} (par exemple w20-35-45).")
    return Candidate(lv, mo, sc, int(hd[1:]), tuple(int(x) for x in ws), rule, scap, **extra)


# Stratégies en service depuis le 23 décembre 2026 (décision du propriétaire, docs/analyse_criteres_2026-12-22.md) :
# poids 35/30/35, 60 titres par jambe, neutralité sectorielle, 1 Md EUR au moins, short au bêta de la jambe longue.
A = Candidate("beta1y", "mom12_1_rev1m", "ivol", 0, (35, 30, 35), "none", 10, 60, True, 1, "beta")
B = Candidate("beta1y", "mom12_1_rev1m", "ivol", 0, (35, 30, 35), "vt6", 10, 60, True, 1, "beta")
STRATEGIES = {"A": A, "B": B}

# A et B jusqu'au 23 décembre 2026 : choix du notebook v3 (§24, grille du 21 décembre). Elles servent à vérifier que le
# module et le notebook donnent les mêmes chiffres, et de point de comparaison.
A_V3 = Candidate("beta1y", "mom12_1_rev1m", "ivol", 0, (25, 30, 45), "cb4")
B_V3 = Candidate("beta1y", "mom12_1_rev1m", "ivol", 0, (25, 30, 45), "vt10_cb4")
STRATEGIES_V3 = {"A": A_V3, "B": B_V3}

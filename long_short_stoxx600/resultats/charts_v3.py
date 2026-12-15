import pandas as pd, numpy as np, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter

BLUE, ORANGE, INK, INK2, GRID = "#257de0", "#f47230", "#1f2328", "#5b6068", "#e3e5e8"
plt.rcParams.update({"font.family": "DejaVu Sans", "axes.edgecolor": "#c9c9c9", "axes.labelcolor": INK2, "xtick.color": INK2, "ytick.color": INK2,
                     "axes.spines.top": False, "axes.spines.right": False, "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.8,
                     "axes.axisbelow": True, "axes.titlesize": 11.5, "axes.titleweight": "bold", "axes.titlelocation": "left", "axes.titlecolor": INK,
                     "legend.frameon": False, "figure.facecolor": "white", "axes.facecolor": "white"})
d = pd.read_csv("rets_v3.csv", index_col=0); d.index = pd.PeriodIndex(d.index, freq="M").to_timestamp("M")
names = {"A": "Stratégie A (Sharpe)", "B": "Stratégie B (Sharpe + drawdown limité)", "STOXX600": "STOXX 600"}
cols = {"A": BLUE, "B": ORANGE, "STOXX600": INK2}
ex = lambda c: d[c] - d["RF"]
sharpe = lambda c: ex(c).mean() * 12 / (ex(c).std() * np.sqrt(12))
ann = lambda r: (1 + r).prod() ** (12 / len(r)) - 1
nav = lambda r: 100 * (1 + r).cumprod()
t0 = d.index[0] - pd.offsets.MonthEnd(1)
nav0 = lambda r: pd.concat([pd.Series([100.0], index=[t0]), nav(r)])
dd = lambda r: (nav(r) / nav(r).cummax() - 1) * 100
fm = lambda v, _: f"{v:,.0f}".replace(",", " ")

# ---- Figure 1 : valeur + drawdown
fig, (a, b) = plt.subplots(2, 1, figsize=(11.5, 8.6), gridspec_kw={"height_ratios": [2.2, 1]}, sharex=True)
for c in ("STOXX600", "B", "A"):
    s = nav0(d[c]); a.plot(s.index, s.values, color=cols[c], lw=2.0 if c != "STOXX600" else 1.3, ls="--" if c == "STOXX600" else "-",
                           label=f"{names[c]} : Sharpe {sharpe(c):.2f}, {ann(d[c]):.1%}/an")
a.set_yscale("log"); a.set_yticks([100, 200, 400, 800, 1600, 3200]); a.yaxis.set_major_formatter(FuncFormatter(fm))
a.set_title("Valeur du portefeuille (base 100, échelle logarithmique, après frais)")
for c in ("A", "B", "STOXX600"):
    v = nav0(d[c]).iloc[-1]; a.text(d.index[-1] + pd.Timedelta(days=40), v, fm(v, 0), color=cols[c], fontsize=9.5, va="center", fontweight="bold")
a.legend(loc="upper left", fontsize=9.4, labelcolor=INK)
for c in ("A", "B"): b.plot(dd(d[c]).index, dd(d[c]).values, color=cols[c], lw=1.5)
b.plot(dd(d["STOXX600"]).index, dd(d["STOXX600"]).values, color=INK2, lw=1.1, ls="--")
b.set_title("Perte depuis le plus haut (%)"); b.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:.0f}"))
b.annotate("juil. 2025 : titre shorté ×9.6\n(Abivax), A −24 %", xy=(pd.Timestamp("2025-07-31"), dd(d["A"]).loc["2025-07-31"]), xytext=(pd.Timestamp("2019-01-31"), -27),
           fontsize=8.8, color=INK2, arrowprops=dict(arrowstyle="-", color="#8a8f98", lw=0.8))
b.annotate("nov. 2020 : rotation vaccin, A −18 %", xy=(pd.Timestamp("2020-11-30"), dd(d["A"]).loc["2020-11-30"]), xytext=(pd.Timestamp("2013-09-30"), -22),
           fontsize=8.8, color=INK2, arrowprops=dict(arrowstyle="-", color="#8a8f98", lw=0.8))
b.set_xlim(t0, d.index[-1] + pd.Timedelta(days=330))
fig.text(0.01, 0.005, "Rendements totaux mensuels du moteur quotidien exact, ESTER + 40 bps sur le short, spread 4 bps par notionnel acheté ou vendu, couverture par l'indice incluse.\n"
         "STOXX 600 dividendes réinvestis (ETF). Univers = titres actuellement dans le STOXX 600 (biais de survie). Paramètres choisis sur tout l'historique : résultat optimiste.", fontsize=8.2, color=INK2)
plt.tight_layout(rect=(0, 0.035, 1, 1)); plt.savefig("graphique_1_valeur_et_drawdown.png", dpi=160); plt.close()

# ---- Figure 2 : rendement annuel + bêta glissant
fig, (a, b) = plt.subplots(2, 1, figsize=(11.5, 8.6), gridspec_kw={"height_ratios": [1.25, 1]})
yrs = sorted(set(d.index.year)); w = 0.36
for j, c in enumerate(("A", "B")):
    ya = d[c].groupby(d.index.year).apply(lambda s: (1 + s).prod() - 1) * 100
    a.bar(np.arange(len(yrs)) + (j - 0.5) * w, ya.reindex(yrs).values, width=w * 0.92, color=cols[c], label=names[c], zorder=3)
ys = d["STOXX600"].groupby(d.index.year).apply(lambda s: (1 + s).prod() - 1) * 100
a.scatter(np.arange(len(yrs)), ys.reindex(yrs).values, marker="D", s=26, color=INK, zorder=4, label="STOXX 600")
a.set_xticks(range(len(yrs))); a.set_xticklabels([str(y) for y in yrs]); a.axhline(0, color="#8a8f98", lw=0.8)
a.set_title("Rendement par année civile (%), 2026 = janvier à novembre"); a.legend(loc="upper right", fontsize=9, ncol=3, labelcolor=INK); a.grid(axis="x", visible=False)
for c in ("A", "B"):
    e, m = ex(c), ex("STOXX600")
    rb = e.rolling(36, min_periods=36).cov(m) / m.rolling(36, min_periods=36).var()
    b.plot(rb.index, rb.values, color=cols[c], lw=2.0, label=names[c])
b.axhline(0, color="#8a8f98", lw=0.8); b.axhspan(-0.1, 0.1, color="#eef3fb", zorder=0)
b.set_ylim(-0.5, 0.5); b.set_title("Bêta réalisé glissant sur 36 mois contre le STOXX 600 (bande grisée = cible ±0,10)"); b.legend(loc="lower right", fontsize=9, labelcolor=INK)
plt.tight_layout(); plt.savefig("graphique_2_annees_et_beta.png", dpi=160); plt.close()
print("ok", {c: round(d[c].std(), 4) for c in "AB"})
rbA = (ex("A").rolling(36).cov(ex("STOXX600")) / ex("STOXX600").rolling(36).var()); rbB = (ex("B").rolling(36).cov(ex("STOXX600")) / ex("STOXX600").rolling(36).var())
print("beta 36m A min/max", round(rbA.min(), 2), round(rbA.max(), 2), "B", round(rbB.min(), 2), round(rbB.max(), 2))
for c in "AB": print(c, (d[c].groupby(d.index.year).apply(lambda s: (1+s).prod()-1)*100).round(1).to_dict())

"""Analyse de la grille du moteur v3 (21 décembre 2026) : ce que chaque critère apporte au Sharpe, en échantillon
et en validation glissante, et quelle règle de choix résiste le mieux hors échantillon.

Exécute les cellules du notebook jusqu'à la section 24 (≈ 12 min, numpy, pandas, matplotlib, IPython, jinja2), puis
écrit le rapport dans analyse_grille_v3.txt à côté de ce script. Résultats commentés : docs/analyse_grille_2026-12-21.md.

    cd long_short_stoxx600/data/stoxx600_extraction && gunzip -k *.csv.gz && cd -
    python3 long_short_stoxx600/resultats/analyse_grille_v3.py long_short_stoxx600/data/stoxx600_extraction

Unités : Sharpe en excès d'ESTER, annualisé ; rendements, drawdowns en décimal ; approximation mensuelle du notebook.
Validation glissante : chaque 1er janvier de 2016 à 2026, choix refait sur les seuls mois antérieurs (60 au moins),
stratégie gardée l'année ; les 131 mois enchaînés donnent le Sharpe de la règle de choix.
"""
import contextlib, io, json, os, sys, time
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
plt.show = lambda *a, **k: None
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

ICI = Path(__file__).resolve().parent
NOTEBOOK = ICI.parent / "notebooks" / "long_short_engine_v3.ipynb"
SORTIE = ICI / "analyse_grille_v3.txt"


def executer(data_dir):
    nb = json.loads(NOTEBOOK.read_text(encoding="utf-8"))
    cells = [(i, "".join(c["source"])) for i, c in enumerate(nb["cells"]) if c["cell_type"] == "code" and i <= 49]
    i0, c0 = cells[0]
    cells[0] = (i0, c0.replace('DATA_DIR     = "."', f"DATA_DIR     = r{str(Path(data_dir).resolve())!r}") + "\nRUN_SEARCH = False\n")
    ns = {"__name__": "__main__", "display": print}
    cwd = os.getcwd(); os.chdir(data_dir)
    try:
        for i, c in cells:
            t = time.time()
            with contextlib.redirect_stdout(io.StringIO()):
                exec(compile(c, f"<cellule {i}>", "exec"), ns)
            print(f"[cellule {i} : {time.time() - t:.0f} s]", file=sys.stderr, flush=True)
    finally:
        os.chdir(cwd)
    return ns


if len(sys.argv) != 2:
    raise SystemExit(__doc__)
_ns = executer(sys.argv[1])
M = {"RF_R": _ns["RF_R"], "MK_R": _ns["MK_R"], "DATES": _ns["DATES"], "K_": _ns["K_"], "WF_MIN_MONTHS": _ns["WF_MIN_MONTHS"]}
META = _ns["META"].assign(w=_ns["META"]["w"].map(lambda w: tuple(round(x, 2) for x in w)))
_OVLS = _ns["OVLS"]
POOL_MEM = _ns["POOL"]
_buf = io.StringIO()
_out = contextlib.redirect_stdout(_buf)
_out.__enter__()
RF,MK,D,K=M["RF_R"],M["MK_R"],pd.DatetimeIndex(M["DATES"]),M["K_"]; LAB=[o.label() if o is not None else "aucune" for o in _OVLS]; NP=len(LAB)
POOL=POOL_MEM
def vm(EX,rf,mk):
    ex=np.asarray(EX,np.float64); mu=ex.mean(0); sd=ex.std(0,ddof=1)
    nav=np.cumprod(1+ex+rf[:,None],0); full=np.vstack([np.ones((1,ex.shape[1])),nav]); dd=(full/np.maximum.accumulate(full,0)-1).min(0)
    mkc=mk-mk.mean(); beta=((ex-mu)*mkc[:,None]).sum(0)/(mkc@mkc)
    return {"sharpe":mu*12/(sd*np.sqrt(12)),"maxdd":dd,"beta":beta,"ret":nav[-1]**(12/len(ex))-1,"vol":sd*np.sqrt(12)}
def stats(rows,pools):
    V=[vm(POOL[o][rows],RF[rows],MK[rows]) for o in pools]; return {k:np.concatenate([v[k] for v in V]) for k in V[0]}
def bmask(V,tol=0.10):
    a=np.abs(V["beta"]); m=a<=tol
    if m.mean()<0.05: m=a<=np.sort(a)[max(int(0.05*len(a))-1,0)]
    return m
ALL=np.arange(len(D))
SC=META["scap"].values
def colmask(pools, scaps):
    m=np.isin(SC,scaps); return np.concatenate([m for _ in pools])
A_POOLS=[0,6,12,18]; B_POOLS=list(range(NP)); OLD_B=list(range(6))
def pick(V,mask,kind,dd=-0.20,score=None):
    s=V["sharpe"] if score is None else score
    ok=mask&bmask(V)
    if kind=="B": ok=ok&(V["maxdd"]>=dd)
    if not ok.any(): ok=mask
    return int(np.argmax(np.where(ok,s,-np.inf)))
def col(pools,j):
    o,k=divmod(j,K); return POOL[pools[o]][:,k]
def desc(pools,j):
    o,k=divmod(j,K); m=META.iloc[k]
    return f"{m.vol} | {m.mom} | {m.scheme} | h{m.hold} | w{'/'.join(str(round(100*x)) for x in m.w)} | short {round(100*m.scap)}% | {LAB[pools[o]]}"
def sh(x): x=np.asarray(x,float); return x.mean()*12/(x.std(ddof=1)*np.sqrt(12))
# voisins de poids (±5 points, même structure et même règle) pour le critère « plateau »
W=np.array([list(w) for w in META["w"]]); skey=META[["vol","mom","scheme","hold","scap"]].astype(str).agg("|".join,axis=1).values
grp={}
for k,s in enumerate(skey): grp.setdefault(s,[]).append(k)
NB=np.full((K,7),-1)
for s,ks in grp.items():
    ks=np.array(ks); Ws=W[ks]
    for a,k in enumerate(ks):
        d=np.abs(Ws-Ws[a]).max(1); nb=ks[(d<=0.05+1e-9)]
        NB[k,:len(nb)]=nb[:7]
def plateau(Vs,npools):
    out=[]
    for o in range(npools):
        s=Vs[o*K:(o+1)*K]; v=np.where(NB>=0,s[np.maximum(NB,0)],np.nan); out.append(np.nanmean(v,1))
    return np.concatenate(out)
def rule_score(name,rows,pools,V):
    if name=="sharpe": return None
    if name=="moitiés":
        h=len(rows)//2; V1=stats(rows[:h],pools); V2=stats(rows[h:],pools); return np.minimum(V1["sharpe"],V2["sharpe"])
    if name=="plateau": return plateau(V["sharpe"],len(pools))
    if name=="récent":
        r=rows[-60:]; return stats(r,pools)["sharpe"]
def walk_forward(pools,mask,kind,rule):
    parts=[];picks=[]
    for y in sorted(set(D.year)):
        te=np.flatnonzero(D.year==y); tr=np.flatnonzero(D<pd.Timestamp(f"{y}-01-01"))
        if len(tr)<M["WF_MIN_MONTHS"]: continue
        V=stats(tr,pools); j=pick(V,mask,kind,score=rule_score(rule,tr,pools,V))
        parts.append(col(pools,j)[te]); picks.append((y,desc(pools,j)))
    oos=np.concatenate(parts); return oos,picks

wf_rows=np.flatnonzero(D>=pd.Timestamp("2016-01-01"))
print("candidats:", K, "x", NP, "règles =", K*NP)
print("\n== 1. Grilles emboîtées : en échantillon (2011-2026) et validation glissante (2016-2026)")
grids={"ancienne (plafond 10 %, sans coupe-circuit)":([0.10],[0],OLD_B),"+ plafond short":([0.10,0.07,0.06],[0],OLD_B),
       "+ coupe-circuit":([0.10],A_POOLS,B_POOLS),"complète":([0.10,0.07,0.06],A_POOLS,B_POOLS)}
VA_full={}; 
for name,(sc,pa,pb) in grids.items():
    for kind,pools in (("A",pa),("B",pb)):
        V=stats(ALL,pools); mask=colmask(pools,sc); j=pick(V,mask,kind)
        oos,_=walk_forward(pools,mask,kind,"sharpe")
        print(f"{name:45s} {kind}: Sharpe en échantillon {V['sharpe'][j]:.3f} | dd {V['maxdd'][j]:.3f} | WF {sh(oos):.3f} | {desc(pools,j)}")
print("\n== 2. Apport de chaque critère (A : pas de règle de risque ; plafond 10 % ; bêta toléré) : meilleur Sharpe / médiane en échantillon, WF si on fixe la valeur")
V0=stats(ALL,[0]); base=colmask([0],[0.10]); ok=bmask(V0)
for dim in ("vol","mom","scheme","hold"):
    for v in sorted(META[dim].unique(),key=str):
        m=base&(META[dim].values==v)
        j=int(np.argmax(np.where(m&ok,V0["sharpe"],-np.inf)))
        oos,_=walk_forward([0],m,"A","sharpe")
        print(f"{dim:7s} {str(v):18s} meilleur {V0['sharpe'][j]:.2f} | médiane {np.median(V0['sharpe'][m]):.2f} | WF {sh(oos):.2f}")
print("poids des piliers (moyenne du Sharpe des candidats bêta+12-1&retour, ivol, h0, selon le poids)")
m=base&(META.vol.values=="bêta")&(META.mom.values=="12-1 & retour 1m")&(META.scheme.values=="invvol")&(META.hold.values==0)
ks=np.flatnonzero(m)
for p,name in enumerate(("faible risque","dividende","momentum")):
    s=pd.Series(V0["sharpe"][ks]).groupby(W[ks,p].round(2)).mean(); print(" ",name, s.round(2).to_dict())
print("règles de risque (A et B : meilleure structure, bêta toléré) : Sharpe / max DD")
for o in range(NP):
    V=stats(ALL,[o]); m=colmask([o],[0.10,0.07,0.06]); j=pick(V,m,"A")
    print(f"  {LAB[o]:35s} {V['sharpe'][j]:.2f} | {V['maxdd'][j]:.3f}")
print("\n== 3. Règles de choix évaluées en validation glissante (2016-2026, réapprentissage annuel)")
best={}
for kind,pools in (("A",A_POOLS),("B",B_POOLS)):
    mask=colmask(pools,[0.10,0.07,0.06])
    for rule in ("sharpe","moitiés","plateau","récent"):
        oos,picks=walk_forward(pools,mask,kind,rule)
        r=oos+RF[wf_rows]; nav=np.cumprod(1+r); dd=(nav/np.maximum.accumulate(nav)-1).min()
        print(f"{kind} {rule:8s} WF Sharpe {sh(oos):.3f} | rdt {np.prod(1+r)**(12/len(r))-1:.3f} | max DD {dd:.3f} | choix 2026 : {picks[-1][1]}")
        best[(kind,rule)]=sh(oos)
print("\n== 4. Candidats fixés a priori (aucune optimisation) : Sharpe 2011-2026 et 2016-2026")
def find(vol,mom,sc,hd,w,scap,o):
    m=(META.vol.values==vol)&(META.mom.values==mom)&(META.scheme.values==sc)&(META.hold.values==hd)&(np.isclose(SC,scap))
    m&=np.array([tuple(round(x,2) for x in ww)==w for ww in META.w]); k=int(np.flatnonzero(m)[0]); return POOL[o][:,k]
for lab,args in {"bêta, 12-1, égal, 35/30/35, aucune":("bêta","12-1","equal",0,(0.35,0.30,0.35),0.10,0),
                 "bêta, 12-1&retour, ivol, 35/30/35, aucune":("bêta","12-1 & retour 1m","invvol",0,(0.35,0.30,0.35),0.10,0),
                 "bêta, 12-1&retour, ivol, 35/30/35, vt10+cb4":("bêta","12-1 & retour 1m","invvol",0,(0.35,0.30,0.35),0.10,3+6),
                 "base (vol30j+1an), base (15j+3m), égal, 35/30/35":("base","base","equal",0,(0.35,0.30,0.35),0.10,0)}.items():
    x=find(*args); V=vm(x[:,None],RF,MK)
    print(f"{lab:50s} 2011-26 {V['sharpe'][0]:.2f} | 2016-26 {sh(x[wf_rows]):.2f} | dd {V['maxdd'][0]:.3f} | bêta {V['beta'][0]:.2f}")

print("\n== 5. A et B choisies par la règle « moitiés » sur tout l'historique")
CLV={"base":"vol30d_1y","1y":"vol1y","60d+1y":"vol60d_1y","126d":"vol126d","baissière":"downvol1y","bêta":"beta1y","1y+bêta":"vol1y_beta1y"}
CLM={"base":"mom15d_3m","3m":"mom3m","6m":"mom6m","12-1":"mom12_1","6m+12-1":"mom6m_12_1","12-1 & retour 1m":"mom12_1_rev1m"}
base_rules=["none","vt6","vt8","vt10","dd3-10","dd5-15"]
def rk(o):
    b=base_rules[o%6]; cb=[None,"cb4","cb6","cb8"][o//6]
    return b if cb is None else (cb if b=="none" else f"{b}_{cb}")
def key(pools,j):
    o,k=divmod(j,K); m=META.iloc[k]
    s=f"{CLV[m.vol]}.{CLM[m.mom]}.{'eq' if m.scheme=='equal' else 'ivol'}.h{m.hold}.w{'-'.join(str(round(100*x)) for x in m.w)}.{rk(pools[o])}"
    return s+("" if round(100*m.scap)==10 else f".s{round(100*m.scap)}")
h=len(ALL)//2
for kind,pools in (("A",A_POOLS),("B",B_POOLS)):
    V=stats(ALL,pools); mask=colmask(pools,[0.10,0.07,0.06])
    sc=rule_score("moitiés",ALL,pools,V); j=pick(V,mask,kind,score=sc)
    V1=stats(ALL[:h],pools); V2=stats(ALL[h:],pools)
    print(kind, key(pools,j), "| sharpe %.3f halves %.2f/%.2f dd %.3f beta %.3f" % (V["sharpe"][j],V1["sharpe"][j],V2["sharpe"][j],V["maxdd"][j],V["beta"][j]), "|", D[h].date())
    print("  ", desc(pools,j))

_out.__exit__(None, None, None)
SORTIE.write_text(_buf.getvalue(), encoding="utf-8")
print(_buf.getvalue())

"""Exploratory development-only diagnostics. NumPy required; no model fitting to scores."""
from collections import defaultdict
import numpy as np
from model2 import score
from catalogue import verify_manifest


def ranks(a):
    _,inv,counts=np.unique(a,return_inverse=True,return_counts=True)
    avg=np.cumsum(counts)-(counts-1)/2
    return avg[inv]


def pair_stats(x,y):
    ok=np.isfinite(x)&np.isfinite(y); x=x[ok]; y=y[ok]; n=len(x)
    if n<3: return dict(n=n,pearson=None,spearman=None,covariance=None,status='too_few_pairs')
    cov=float(np.cov(x,y,ddof=1)[0,1])
    if np.ptp(x)==0 or np.ptp(y)==0: return dict(n=n,pearson=None,spearman=None,covariance=cov,status='constant')
    corr=lambda a,b: float(np.clip(np.corrcoef(a,b)[0,1],-1,1))
    return dict(n=n,pearson=corr(x,y),spearman=corr(ranks(x),ranks(y)),covariance=cov,status='descriptive')


def matrix_report(matrix,ids,*,allow_vif=True,correlation_flag=.8,min_vif_rows_per_variable=5):
    X=np.asarray(matrix,dtype=float).reshape(-1,len(ids)); n,p=X.shape
    if not 0<correlation_flag<=1: raise ValueError('Correlation flag must be in (0,1]')
    if min_vif_rows_per_variable<1: raise ValueError('Minimum rows per variable must be positive')
    columns=[]
    for j,s in enumerate(ids):
        vals=X[np.isfinite(X[:,j]),j]; uniq=np.unique(vals)
        columns.append(dict(item_id=s,n_observed=len(vals),n_missing=n-len(vals),mean=float(vals.mean()) if len(vals) else None,sample_variance=float(vals.var(ddof=1)) if len(vals)>1 else None,n_unique=len(uniq),status='no_data' if not len(vals) else 'constant' if len(uniq)==1 else 'variable'))
    pairs=[]
    for j in range(p):
        for k in range(j+1,p):
            q=pair_stats(X[:,j],X[:,k]); pairs.append(dict(item_a=ids[j],item_b=ids[k],**q,flag=any(abs(q[t])>=correlation_flag for t in ('pearson','spearman') if q[t] is not None)))
    active=[j for j,c in enumerate(columns) if c['status']=='variable']; A=X[:,active]; A=A[np.isfinite(A).all(axis=1)] if active else np.empty((0,0)); nn,pp=A.shape
    # Complete-case matrix may turn a previously variable column constant.
    kept=[i for i in range(pp) if nn>1 and np.ptp(A[:,i])>0]; removed=[ids[active[i]] for i in range(pp) if i not in kept]
    A=A[:,kept]; names=[ids[active[i]] for i in kept]; pp=len(names)
    vif=[]; cov=None; rank=None; cond=None; singular=False
    if pp and nn>1:
        Z=(A-A.mean(axis=0))/A.std(axis=0,ddof=1); rank=int(np.linalg.matrix_rank(Z)); singular=rank<pp
        cond=float(np.linalg.cond(Z)) if not singular else None
        cov=np.atleast_2d(np.cov(A,rowvar=False,ddof=1)).tolist()
        for j,s in enumerate(names):
            status='estimated'; v=None; r2=None
            if not allow_vif: status='disabled_dependent_units'
            elif nn<=pp: status='insufficient_rows_for_vif'
            else:
                y=Z[:,j]; others=np.delete(Z,j,axis=1)
                resid=y-others@np.linalg.lstsq(others,y,rcond=None)[0] if pp>1 else y
                ratio=float(np.dot(resid,resid)/np.dot(y,y)); r2=float(np.clip(1-ratio,0,1))
                if ratio<=1e-12: status='perfect_linear_dependence'
                else: v=1/ratio; status='low_sample_screen_only' if nn<min_vif_rows_per_variable*pp else 'estimated_screen_only'
            vif.append(dict(item_id=s,vif=v,r_squared=r2,status=status,flag=(v is not None and v>=5) or status=='perfect_linear_dependence'))
    for s in ids:
        if s not in names: vif.append(dict(item_id=s,vif=None,r_squared=None,status='constant_or_no_complete_case_variation',flag=False))
    return dict(n_rows=n,n_signals=p,columns=columns,pairs=pairs,complete_case=dict(n_rows=nn,items=names,excluded_constant_on_complete_cases=removed,covariance=cov,rank=rank,condition_number=cond,rank_deficient=singular),vif=vif,notes=['Pairwise statistics use available pairs; pairwise covariance is not a joint positive-semidefinite covariance estimate. Complete-case covariance uses the same rows for all retained dimensions.','No missing values imputed. VIF uses centered standardized columns (equivalent to an intercept). Infinite VIF represented by perfect_linear_dependence, not an arbitrary large number. n > p is a minimum, not evidence of adequacy.','No p-values or automatic signal removal; review overlap, applicability, content and reliability with experts.'])


def development_report(rows,manifest):
    conf=verify_manifest(manifest); assessments=score(rows,conf); by=defaultdict(list)
    if any(a['codebook_version']!=manifest['codebook_version'] or a['scenario_id'] not in conf['expected_items'][manifest['codebook_version']] for a in assessments): raise ValueError('Development rows outside manifest')
    identity={}; roles={}
    for a in assessments:
        if a['missing_items'] or a['pending_items']: raise ValueError('Resolve missing and uncertain development items before diagnostics')
        rid=a['rater_id']; role=a['rater_role']; rec=a['recording_id']; sc=a['scenario_id']
        if not rid or role not in {'reference','experienced'}: raise ValueError('Development requires reviewed reference and optional independent experienced rows only')
        if roles.setdefault(rid,role)!=role or identity.setdefault(rec,sc)!=sc: raise ValueError('Inconsistent recording/rater role')
        if any(i['source']!=('reviewed' if role=='reference' else 'facilitator') for i in a['items']): raise ValueError('Development source must match role')
        by[(sc,rec)].append(a)
    groups=defaultdict(list); errs=defaultdict(list)
    for (sc,rec),aa in sorted(by.items()):
        refs=[a for a in aa if a['rater_role']=='reference']; exp=[a for a in aa if a['rater_role']=='experienced']
        if len(refs)!=1 or len({a['rater_id'] for a in exp})!=len(exp): raise ValueError('Need one reviewed reference per recording and unique expert snapshots')
        values=lambda a:{r['item_id']:np.nan if r['value'] is None else r['value']/r['max_value'] for r in a['items']}
        r=values(refs[0]); groups[sc].append(r)
        for e in exp:
            v=values(e)
            if any(np.isfinite(v[i])!=np.isfinite(r[i]) for i in r): raise ValueError('Applicability disagreement: resolve before diagnostics')
            errs[sc].append((e['rater_id'],rec,{i:v[i]-r[i] for i in r}))
    out={}
    for sc,rr in groups.items():
        ids=conf['expected_items'][manifest['codebook_version']][sc]; M=[[r[i] for i in ids] for r in rr]
        ee=errs[sc]; by_rater=defaultdict(list)
        for rid,rec,v in ee: by_rater[rid].append([v[i] for i in ids])
        # Rater average removes repeated rows but does not make raters independent; unequal exposure is flagged.
        rm=[]; counts={}
        for rid,rrr in sorted(by_rater.items()):
            a=np.asarray(rrr); counts[rid]=len(a); rm.append([float(np.mean(c[np.isfinite(c)])) if np.isfinite(c).any() else np.nan for c in a.T])
        out[sc]={'signal_values':matrix_report(M,ids),'pooled_signed_errors_DESCRIPTIVE':matrix_report([[v[i] for i in ids] for _,_,v in ee],ids,allow_vif=False),'rater_mean_signed_errors_DESCRIPTIVE':matrix_report(rm,ids,allow_vif=False),'n_distinct_error_raters':len(by_rater),'n_error_recordings':len({rec for _,rec,_ in ee}),'rater_recording_counts':counts}
    return {'manifest_sha256':manifest['manifest_sha256'],'demo_only':manifest['demo_only'],'scope':'development only; one reviewed signal vector per recording; errors are dependent across recordings and raters','scenarios':out}

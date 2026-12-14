"""Experimental metric fitting on development data only. No automatic metric selection."""
from collections import defaultdict
import numpy as np
from model2 import score
from catalogue import digest
from pipeline_v4 import project


def fit_second_moment(rows, ids, shrinkage=.5, floor=.01):
    """Equal-rater weighted second moment around zero. Fixed shrinkage, NOT Ledoit-Wolf.
    Rows: (rater_id, recording_id, vector normalized to [-1,1]); complete cases only.
    The origin is the benchmark, not the average expert's error. No iid inference.
    """
    if not 0<shrinkage<=1 or not 0<floor<=1: raise ValueError('shrinkage and floor must be in (0,1]')
    if not ids or len(set(ids))!=len(ids): raise ValueError('Unique nonempty signal IDs required')
    groups=defaultdict(list); seen=set(); total=0; complete=0
    for rid,rec,v in rows:
        if not rid or not rec or (rid,rec) in seen: raise ValueError('Duplicate or empty rater/recording key')
        seen.add((rid,rec)); total+=1; a=np.asarray(v,float)
        if a.shape!=(len(ids),) or np.isinf(a).any() or (np.abs(a[np.isfinite(a)])>1+1e-10).any(): raise ValueError('Invalid error vector')
        if np.isfinite(a).all(): groups[rid].append((rec,a)); complete+=1
    n=len(groups); recordings={rec for a in groups.values() for rec,_ in a}
    out={'ids':list(ids),'shrinkage':shrinkage,'variance_floor':floor,'n_rows':total,'n_complete_rows':complete,'n_raters':n,'n_recordings':len(recordings),'complete_rows_by_rater':{r:len(v) for r,v in sorted(groups.items())},'status':'insufficient_development_data','matrix':None}
    # Conservative software gates, not claims of sufficient power.
    if n<3 or len(recordings)<3 or complete<max(10,len(ids)+1): return out
    arrs=[np.stack([a for _,a in group]) for group in groups.values()]
    M=np.mean([a.T@a/len(a) for a in arrs],axis=0)
    target=max(float(np.trace(M)/len(ids)),floor)
    S=(1-shrinkage)*M+shrinkage*target*np.eye(len(ids))
    out.update(status='experimental_development_estimate',matrix=S.tolist(),raw_second_moment=M.tolist(),shrinkage_target=target,raw_rank=int(np.linalg.matrix_rank(M)),condition_number=float(np.linalg.cond(S)),min_eigenvalue=float(np.linalg.eigvalsh(S).min()),zero_error_dimensions=[ids[j] for j,v in enumerate(np.diag(M)) if v<1e-12])
    return out


def fit_geometry(dev,source,view,shrinkage=.5,floor=.01):
    rr=project(dev,source,view); cfg=view['config']; v=view['codebook_version']; by=defaultdict(list)
    roles={}; recsc={}
    for a in score(rr,cfg):
        if a['status']!='complete' or a['rater_role'] not in ('experienced','reference') or not a['rater_id']: raise ValueError('Complete reviewed development assessments required')
        role=a['rater_role']; rid=a['rater_id']; rec=a['recording_id']; sc=a['scenario_id']
        if roles.setdefault(rid,role)!=role or recsc.setdefault(rec,sc)!=sc: raise ValueError('Development identity mismatch')
        if any(i['source']!=('reviewed' if role=='reference' else 'facilitator') for i in a['items']): raise ValueError('Development source mismatch')
        by[(sc,rec)].append(a)
    e=defaultdict(list)
    for (sc,rec),aa in sorted(by.items()):
        refs=[a for a in aa if a['rater_role']=='reference']; experts=[a for a in aa if a['rater_role']=='experienced']
        if len(refs)!=1 or len({a['rater_id'] for a in experts})!=len(experts): raise ValueError('Unique reviewed reference and expert ratings required')
        def vals(a): return {i['item_id']:np.nan if i['value'] is None else i['value']/i['max_value'] for i in a['items']}
        r=vals(refs[0]); ids=cfg['expected_items'][v][sc]
        for a in experts:
            x=vals(a)
            if any(np.isfinite(x[i])!=np.isfinite(r[i]) for i in ids): raise ValueError('Resolve applicability disagreement first')
            e[sc].append((a['rater_id'],rec,[x[i]-r[i] for i in ids]))
    scenarios={sc:fit_second_moment(e[sc],ids,shrinkage,floor) for sc,ids in cfg['expected_items'][v].items()}
    result={'view_sha256':view['manifest_sha256'],'development_sha256':digest(sorted(dev,key=lambda r:(r.get('assessment_id',''),r['item_id']))),'scenarios':scenarios,'note':'Equal-rater-weighted pooled second moment about zero; repeated rows are dependent; fixed shrinkage and complete cases are experimental. No automatic metric choice.'}
    result['geometry_sha256']=digest(result); return result


def covariance_distance(diffs,ids,fit):
    """Dimensionless regularized distance, normalized by number of applicable signals."""
    if fit['matrix'] is None: return None
    if not ids or len(set(ids))!=len(ids) or not set(ids)<=set(fit['ids']): raise ValueError('Unknown or duplicate metric items')
    d=np.asarray(diffs,float)
    if d.shape!=(len(ids),) or not np.isfinite(d).all(): raise ValueError('Invalid residual')
    j=[fit['ids'].index(i) for i in ids]; S=np.asarray(fit['matrix'])[np.ix_(j,j)]
    return float(np.sqrt(max(0,float(d@np.linalg.solve(S,d))/len(d))))


def per_video_metrics(t,fit):
    its=t['items']; d=np.asarray([i['difference_pp']/100 for i in its]); ids=[i['item_id'] for i in its]
    return {'rms_pp':float(np.sqrt(np.mean(d*d))*100),'mae_pp':float(np.mean(np.abs(d))*100),'covariance_distance':covariance_distance(d,ids,fit) if fit is not None else None}

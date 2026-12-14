"""Balanced two-way crossed method-of-moments diagnostics. Fixed item set, no pass/fail."""
from collections import defaultdict
from itertools import combinations
import numpy as np
from model2 import score
from pipeline_v4 import project


def crossed(matrix, object_name, facet_name, counts=(1,2,3,5,10)):
    X=np.asarray(matrix,float)
    if X.ndim!=2 or min(X.shape)<2 or not np.isfinite(X).all(): return {'status':'requires_balanced_complete_matrix_at_least_2_by_2'}
    n,k=X.shape; mu=X.mean(); a=X.mean(1); b=X.mean(0)
    msa=float(k*np.sum((a-mu)**2)/(n-1)); msb=float(n*np.sum((b-mu)**2)/(k-1)); mse=float(np.sum((X-a[:,None]-b[None,:]+mu)**2)/((n-1)*(k-1)))
    raw=[(msa-mse)/k,(msb-mse)/n,mse]; v,w,e=map(lambda x:max(0.,x),raw)
    # ICC(A,1) conventional raw ANOVA estimator, negative estimates retained.
    denom=msa+(k-1)*mse+k*(msb-mse)/n
    result={'status':'exploratory_balanced_crossed_ANOVA','object':object_name,'facet':facet_name,'n_objects':n,'n_facets':k,'mean_squares':dict(object=msa,facet=msb,residual=mse),'variance_raw':dict(object=raw[0],facet=raw[1],interaction_plus_error=raw[2]),'variance_nonnegative_planning':dict(object=v,facet=w,interaction_plus_error=e),'negative_component_truncated_for_planning':any(x<0 for x in raw),'icc_absolute_single_raw':(msa-mse)/denom if denom>1e-12 else None,'d_study':[]}
    for m in counts:
        if not isinstance(m,int) or m<1: raise ValueError('Positive integer facet counts required')
        absolute=(w+e)/m; relative=e/m
        result['d_study'].append({'n_facets':m,'absolute_sem_pp':float(np.sqrt(absolute)),'relative_g':v/(v+relative) if v+relative>1e-12 else None,'absolute_phi':v/(v+absolute) if v+absolute>1e-12 else None})
    result['notes']=['Random object/facet model is a planning assumption, not verified; fixed selected rubric. Residual includes interaction plus noise. Negative estimates shown; nonnegative clipping only for descriptive D-study.','No confidence interval or certification threshold; few facets, fixed or unrepresentative samples and narrow score range can make estimates unstable. High relative reliability does not establish validity.']
    return result


def pair_agreement(a,b):
    a=np.asarray(a,float); b=np.asarray(b,float)
    if not len(a) or a.shape!=b.shape: return None
    po=float(np.mean(a==b)); out={'n':len(a),'exact_agreement':po,'mean_absolute_difference_pp':float(np.mean(abs(a-b))*100)}
    if np.isin(a,[0,1]).all() and np.isin(b,[0,1]).all():
        pa=float(a.mean()); pb=float(b.mean()); pe=pa*pb+(1-pa)*(1-pb); p=(pa+pb)/2; pac=2*p*(1-p)
        tp=int(np.sum((a==1)&(b==1))); tn=int(np.sum((a==0)&(b==0))); fp=int(np.sum((a==0)&(b==1))); fn=int(np.sum((a==1)&(b==0)))
        out.update(binary_counts={'both_1':tp,'both_0':tn,'a0_b1':fp,'a1_b0':fn},positive_agreement=2*tp/(2*tp+fp+fn) if 2*tp+fp+fn else None,negative_agreement=2*tn/(2*tn+fp+fn) if 2*tn+fp+fn else None,cohen_kappa=(po-pe)/(1-pe) if pe<1-1e-12 else None,gwet_ac1=(po-pac)/(1-pac),positive_rate_a=pa,positive_rate_b=pb)
    return out


def panel_report(rows,source,view):
    a=score(project(rows,source,view),view['config']); by=defaultdict(lambda:defaultdict(dict)); refs=defaultdict(dict)
    for r in a:
        if r['rater_role'] not in ('experienced','reference'): continue
        if r['status']!='complete': raise ValueError('Incomplete panel assessment')
        sc,rec,rid=r['scenario_id'],r['recording_id'],r['rater_id']; role=r['rater_role']
        if not rid or any(i['source']!=('reviewed' if role=='reference' else 'facilitator') for i in r['items']): raise ValueError('Invalid panel identity/source')
        if role=='reference':
            if rec in refs[sc]: raise ValueError('Duplicate reviewed reference')
            refs[sc][rec]=r
        else:
            if rid in by[sc][rec]: raise ValueError('Duplicate expert assessment')
            by[sc][rec][rid]=r
    out={}
    for sc,recs in sorted(by.items()):
        videos=sorted(recs); raters=sorted(set().union(*(set(d) for d in recs.values())))
        z={'n_recordings':len(videos),'n_experts':len(raters),'panel_ids':raters,'balanced':all(set(recs[v])==set(raters) for v in videos)}
        if not z['balanced'] or min(len(videos),len(raters))<2: z['status']='unbalanced_or_too_small'; out[sc]=z; continue
        def val(r): return {i['item_id']:None if i['value'] is None else i['value']/i['max_value'] for i in r['items']}
        maps={v:{r:val(recs[v][r]) for r in raters} for v in videos}
        ids=view['config']['expected_items'][view['codebook_version']][sc]
        if any(len({maps[v][r][i] is None for r in raters})>1 for v in videos for i in ids): raise ValueError('Panel applicability disagreement')
        X=np.array([[recs[v][r]['final_percent'] for r in raters] for v in videos]); z['recording_score_reliability']=crossed(X,'recording','rater')
        z['pairwise_signal_agreement']={}
        for i in ids:
            applicable=[v for v in videos if maps[v][raters[0]][i] is not None]
            binary=view['config']['max_values'][view['codebook_version']][sc][i]==1
            pairs=[]
            for r,s in combinations(raters,2):
                stat=pair_agreement([maps[v][r][i] for v in applicable],[maps[v][s][i] for v in applicable]);
                if stat:
                    if not binary: stat={k:val for k,val in stat.items() if k in ('n','exact_agreement','mean_absolute_difference_pp')}
                    pairs.append({'rater_a':r,'rater_b':s,**stat})
            z['pairwise_signal_agreement'][i]={'n_applicable_recordings':len(applicable),'pairs':pairs}
        if set(refs[sc])==set(videos):
            R={v:val(refs[sc][v]) for v in videos}
            if any((R[v][i] is None)!=(maps[v][raters[0]][i] is None) for v in videos for i in ids): raise ValueError('Reference applicability mismatch')
            E=X-np.array([refs[sc][v]['final_percent'] for v in videos])[:,None]
            D=np.array([[100*np.sqrt(np.mean([(maps[v][r][i]-R[v][i])**2 for i in ids if R[v][i] is not None])) for r in raters] for v in videos])
            z['facilitator_signed_error_across_videos']=crossed(E.T,'facilitator','recording')
            z['facilitator_rms_error_across_videos']=crossed(D.T,'facilitator','recording')
            z['reference_panel_dependency']='Reviewed reference may incorporate these same experts; diagnostic, not independent proof.'
        z['leave_one_expert_out_score_reliability']={r:crossed(np.delete(X,j,axis=1),'recording','rater') for j,r in enumerate(raters)} if len(raters)>=3 else None
        z['status']='descriptive_only'; out[sc]=z
    return out

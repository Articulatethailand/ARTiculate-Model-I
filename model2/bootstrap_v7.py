"""Staff-only uncertainty diagnostics. Never changes the frozen release or certification decision."""
import argparse, itertools, json, math, sqlite3
from pathlib import Path
import numpy as np
from catalogue import digest
from lifecycle_v6 import Registry, verify_release


def band(a):
    a=np.asarray(a,float)
    if a.size==0 or not np.isfinite(a).all(): raise ValueError('No finite bootstrap values')
    lo,med,hi=np.quantile(a,[.025,.5,.975])
    return {'lower':float(lo),'median':float(med),'upper':float(hi),'min':float(a.min()),'max':float(a.max()),'degenerate':bool(np.ptp(a)<1e-10)}


def verify_evaluation(e,release):
    verify_release(release)
    if e.get('schema')!='model2_evaluation_v6' or digest({k:v for k,v in e.items() if k!='evaluation_id'})!=e.get('evaluation_id'): raise ValueError('Evaluation integrity mismatch')
    if e['release_id']!=release['release_id'] or e['frozen_regions']!=release['regions']: raise ValueError('Release mismatch')
    if sorted(v['recording_id'] for v in e['by_recording'])!=release['scope']['recordings']: raise ValueError('Recording bank mismatch')


def diagnose(e,release,draws=5000,seed=20261214,blocks=None):
    verify_evaluation(e,release)
    if type(draws)!=int or not 1000<=draws<=50000: raise ValueError('Use 1000–50000 draws')
    rng=np.random.default_rng(seed); panel=release['scope']['reference_panel_ids']; n=len(panel)
    if n<2: raise ValueError('At least two experts required')
    primary=release['plan']['primary_metric']; eqcat=primary=='equal_category_rms_pp'
    videos=sorted(e['by_recording'],key=lambda v:v['recording_id']); ids=[v['recording_id'] for v in videos]
    # Each draw selects one entire expert across all recordings and all signals.
    # For <=5 experts enumerate all ordered resamples exactly, including multiplicities.
    if n<=5:
        ix=np.array(list(itertools.product(range(n),repeat=n)),dtype=int); method='exact_ordered_panel_bootstrap'
    else:
        ix=rng.integers(n,size=(draws,n)); method='monte_carlo_panel_bootstrap'
    weights=np.stack([(ix==j).mean(1) for j in range(n)],axis=1)
    fixed=[]; panel_sq=[]; mean_sq=[]; loo_sq=[]; signed=[]; mae=[]; signals={}
    for v in videos:
        t=v['targets'][0]; items=t['items']; a=np.array([i['awarded_percent'] for i in items]); r=np.array([i['reference_percent'] for i in items]); cats=[i['category_id'] for i in items]
        if not len(a): raise ValueError('No applicable items')
        w=np.array([1/(len(set(cats))*cats.count(c)) if eqcat else 1/len(cats) for c in cats]);
        expert=[]
        for i in items:
            em={z['rater_id']:100*z['value']/i['max_value'] for z in i['expert_item_scores']}
            if set(em)!=set(panel): raise ValueError('Expert identities mismatch')
            expert.append([em[p] for p in panel])
        E=np.array(expert).T
        def sq(d): return (d*d)@w
        fixed.append(float(sq(a-r))); panel_sq.append(sq(a-weights@E)); mean_sq.append(float(sq(a-E.mean(0)))); loo_sq.append(sq(a-(E.sum(0)-E)/(n-1)))
        signed.append(t['signed_deviation_pp']); mae.append(t['item_mae_pp'])
        for j,i in enumerate(items): signals.setdefault(i['item_id'],[]).append((v['recording_id'],float(a[j]-r[j])))
    fixed=np.array(fixed); panel_sq=np.array(panel_sq).T; mean_sq=np.array(mean_sq); loo_sq=np.array(loo_sq).T
    point=float(np.sqrt(fixed.mean())); expected=e['summary']['v5_metrics'][primary]
    if not math.isclose(point,expected,abs_tol=1e-7): raise ValueError('Primary metric reproduction mismatch')
    if blocks is None: blocks={k:k for k in ids}; block_note='Assumes separate recordings are independent sampling units; provide participant/session clusters if related.'
    else: block_note='Whole supplied recording clusters are resampled; cluster independence and representativeness remain assumptions.'
    if set(blocks)!=set(ids) or any(not isinstance(x,str) or not x.strip() for x in blocks.values()): raise ValueError('Block map must assign every recording exactly once')
    groups=sorted(set(blocks.values())); membership=np.array([[blocks[k]==g for k in ids] for g in groups],int)
    report={'schema':'model2_bootstrap_v7','evaluation_id':e['evaluation_id'],'release_id':release['release_id'],'primary_metric':primary,'n_experts':n,'n_recordings':len(ids),'n_recording_blocks':len(groups),'seed':seed,'requested_draws':draws,'official_fixed_reviewed_reference_distance_pp':point,'official_region':release['regions'][primary], 'official_decision_unchanged':e['decision'],'panel_mean_distance_pp':float(np.sqrt(mean_sq.mean())), 'expert_panel_sensitivity':{'method':method,'n_resamples':len(ix),'n_unique_compositions':math.comb(2*n-1,n-1),'observed_unique_compositions':int(len(np.unique(weights,axis=0))),'distance_pp':band(np.sqrt(panel_sq.mean(1))), 'leave_one_expert_out':{p:float(np.sqrt(loo_sq[j].mean())) for j,p in enumerate(panel)}, 'interpretation':'Alternative arithmetic-mean references only; not an uncertainty interval for the adjudicated reference or a prediction interval for a new rater.'}, 'recording_bootstrap':None,'crossed_sensitivity':None,'signal_recording_sensitivity':{},'notes':['All intervals are descriptive percentile resampling bands, not validated confidence or prediction intervals.','The original release, decision, and calibration sample size are unchanged.','Fixed-bank performance is known; video resampling explores generalisation only if recordings/blocks represent future cases.',block_note,'A zero-width band may simply mean the observed sample contains no variation. Small numbers of experts or blocks can give unstable bands.']}
    if len(groups)>=2:
        # Whole blocks: same sampled video indices for candidate/reference, all signals remain together.
        b=rng.integers(len(groups),size=(draws,len(groups))); mult=np.stack([(b==j).sum(1) for j in range(len(groups))],axis=1)@membership; den=mult.sum(1)
        report['recording_bootstrap']={'distance_pp':band(np.sqrt((mult@fixed)/den)),'signed_total_bias_pp':band((mult@np.array(signed))/den),'item_mae_pp':band((mult@np.array(mae))/den),'n_draws':draws,'status':'exploratory_few_blocks' if len(groups)<10 else 'exploratory'}
        # Independent panel and video resampling; sample exact panel draws uniformly.
        pidx=rng.integers(len(ix),size=draws)
        report['crossed_sensitivity']={'distance_pp':band(np.sqrt(np.sum(mult*panel_sq[pidx],axis=1)/den)),'n_draws':draws,'status':'alternative_panel_mean_and_recording_composition_only'}
        for sid, pairs in signals.items():
            lookup=dict(pairs); mask=np.array([k in lookup for k in ids]); v=np.array([lookup.get(k,0) for k in ids]); denom=mult@mask.astype(int); valid=denom>0
            report['signal_recording_sensitivity'][sid]={'n_applicable_recordings':int(mask.sum()),'n_applicable_blocks':len({blocks[k] for k in lookup}), 'n_valid_draws':int(valid.sum()),'mean_signed_difference_pp':band((mult@v)[valid]/denom[valid]) if valid.any() else None}
    else: report['notes'].append('Recording and crossed bands withheld: fewer than two recording blocks.')
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('registry'); p.add_argument('evaluation_id'); p.add_argument('output'); p.add_argument('--draws',type=int,default=5000); p.add_argument('--seed',type=int,default=20261214); p.add_argument('--blocks'); p.add_argument('--demo',action='store_true'); a=p.parse_args()
    reg=Registry(a.registry)
    try:
        row=reg.db.execute('SELECT body FROM evaluations WHERE id=?',(a.evaluation_id,)).fetchone()
        if not row: raise ValueError('Unknown evaluation')
        e=json.loads(row[0]); r=reg.get(e['release_id'])
        if r['source']['demo_only'] and not a.demo: raise ValueError('Use --demo for illustrative catalogue')
        out=diagnose(e,r,a.draws,a.seed,json.loads(Path(a.blocks).read_text()) if a.blocks else None)
        Path(a.output).write_text(json.dumps(out,indent=2,allow_nan=False))
    finally: reg.close()
if __name__=='__main__': main()

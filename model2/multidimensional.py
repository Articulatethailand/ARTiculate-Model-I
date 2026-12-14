"""Multidimensional agreement and rater-block calibration for fixed certification recordings."""
from collections import defaultdict
from math import ceil,sqrt
from statistics import mean,stdev
from reliability import prepare
from model2 import score
from catalogue import verify_manifest


def qradius(values,coverage):
    if not 0<coverage<1: raise ValueError('Coverage must be between 0 and 1')
    n=len(values); k=ceil((n+1)*coverage-1e-12)
    return (sorted(values)[k-1] if 1<=k<=n else None,k)


def vector_metrics(diffs):
    if not diffs: raise ValueError('No applicable items')
    return {'signed_item_mean_pp':mean(diffs),'item_mae_pp':mean(abs(d) for d in diffs),'item_rms_distance_pp':sqrt(mean(d*d for d in diffs)),'max_abs_item_difference_pp':max(abs(d) for d in diffs)}


def profile_report(rows,manifest,coverage=.95,allow_demo=False,calibration_only=False):
    config=verify_manifest(manifest)
    if manifest['demo_only'] and not allow_demo: raise ValueError('Illustrative catalogue: explicitly allow demo use')
    results=score(rows,config)
    if any(r['codebook_version']!=manifest['codebook_version'] for r in results): raise ValueError('Rubric version mismatch')
    roles=defaultdict(set)
    for r in results: roles[r['rater_id']].add(r['rater_role'])
    if any(not k or len(v)!=1 or not v<={'experienced','reference','calibration','new'} for k,v in roles.items()): raise ValueError('Require distinct IDs and stable, valid rater roles')
    # One fixed reference panel/consensus for both calibration and evaluation on identical videos.
    # Temporarily map independent calibration targets to new for common validation in V2.
    merged=[{**r,'rater_role':'new'} if r['rater_role']=='calibration' else r for r in results]
    groups=prepare(merged,'new')
    all_targets={k for k,v in roles.items() if v & {'calibration','new'}}
    if calibration_only:
        if not all_targets or any(roles[k]!={'calibration'} for k in all_targets): raise ValueError('Calibration-only mode requires calibration profiles and no new facilitators')
    elif not any(roles[k]=={'new'} for k in all_targets): raise ValueError('At least one new facilitator required')
    by_rater=defaultdict(list); by_video=[]; loo=defaultdict(list); panel_ids=None
    for sig,r in groups:
        if {t['rater_id'] for t in r['new_raters']}!=all_targets: raise ValueError('Fixed-video protocol requires every calibration/new rater to score every recording')
        panel=tuple(sorted(e['rater_id'] for e in r['expert_scores']))
        if panel_ids is None: panel_ids=panel
        elif panel_ids!=panel: raise ValueError('Fixed-video protocol requires same reference panel across recordings')
        maximum={i:m for i,m,app in sig[3] if app}
        item_categories=manifest['signals']
        # Descriptive panel dispersion on normalized item coordinates (not a calibrated interval).
        first=r['new_raters'][0]['items']; panel_item_sd={}
        for i in first:
            sid=i['item_id']; vals=[100*e['value']/maximum[sid] for e in i['expert_item_scores']]
            panel_item_sd[sid]=stdev(vals)
        for p in panel:
            d=[]
            for i in first:
                sid=i['item_id']; es=i['expert_item_scores']; selfv=next(e['value'] for e in es if e['rater_id']==p)
                others=[e['value'] for e in es if e['rater_id']!=p]
                d.append(100*(selfv-mean(others))/maximum[sid])
            loo[p].append(vector_metrics(d)['item_rms_distance_pp'])
        out={k:v for k,v in r.items() if k not in ('new_raters','exploratory_normal_95_interval_percent')}
        out['expert_item_sd_pp']=panel_item_sd; out['expert_item_rms_sd_pp']=sqrt(mean(v*v for v in panel_item_sd.values())); out['targets']=[]
        out['not_applicable_ids']=[i for i,m,app in sig[3] if not app]
        for t in r['new_raters']:
            items=[]; by_cat=defaultdict(list)
            for i in t['items']:
                sid=i['item_id']; m=maximum[sid]; d=100*i['difference_points']/m; cat=item_categories[sid]['category_id']
                item={**i,'category_id':cat,'signal':item_categories[sid]['signal'],'importance_score':item_categories[sid]['importance_score'],'max_value':m,'difference_pp':d,'reference_percent':100*i['benchmark_points']/m,'awarded_percent':100*i['awarded']/m,'expert_sample_sd_pp':panel_item_sd[sid]}
                items.append(item); by_cat[cat].append(d)
            metrics=vector_metrics([i['difference_pp'] for i in items]); target={**t,**metrics,'role':next(iter(roles[t['rater_id']])),'n_applicable_items':len(items),'exact_reviewed_reference_agreement_percent':100*mean(i['matches_reviewed_reference'] for i in items) if r['benchmark_type']=='reviewed_reference' else None,'items':sorted(items,key=lambda i:(-abs(i['difference_pp']),i['item_id'])),'categories':{c:{**vector_metrics(ds),'n_items':len(ds)} for c,ds in by_cat.items()}}
            out['targets'].append(target); by_rater[t['rater_id']].append(target)
        by_video.append(out)
    if len({r['benchmark_type'] for r in by_video})!=1: raise ValueError('Use one reference construction method across fixed videos')
    summaries=[]
    for rid,ts in sorted(by_rater.items()):
        d=[t['signed_deviation_pp'] for t in ts]; catvals=defaultdict(list); itemvals=defaultdict(list)
        for t in ts:
            for c,v in t['categories'].items(): catvals[c].append(v)
            for i in t['items']: itemvals[i['item_id']].append(i['difference_pp'])
        summaries.append({'rater_id':rid,'role':next(iter(roles[rid])),'n_recordings':len(ts),'mean_total_signed_deviation_pp':mean(d),'total_mae_pp':mean(map(abs,d)),'total_rmse_pp':sqrt(mean(x*x for x in d)),'total_deviation_sd_pp':stdev(d) if len(d)>1 else None,'profile_rms_distance_pp':sqrt(mean(t['item_rms_distance_pp']**2 for t in ts)),'profile_mae_pp':mean(t['item_mae_pp'] for t in ts),'worst_item_difference_pp':max(t['max_abs_item_difference_pp'] for t in ts),'mean_item_agreement_with_experts_percent':mean(t['mean_exact_item_agreement_percent'] for t in ts),'mean_reviewed_reference_agreement_percent':mean(t['exact_reviewed_reference_agreement_percent'] for t in ts) if all(t['exact_reviewed_reference_agreement_percent'] is not None for t in ts) else None,'categories':{c:{'n_recordings':len(v),'rms_distance_pp':sqrt(mean(x['item_rms_distance_pp']**2 for x in v)),'mean_signed_difference_pp':mean(x['signed_item_mean_pp'] for x in v)} for c,v in catvals.items()},'signals':{i:{'n_recordings':len(ds),**vector_metrics(ds)} for i,ds in itemvals.items()},'decision':'human_review_required'})
    cal=[s for s in summaries if s['role']=='calibration']; rad,k=qradius([s['profile_rms_distance_pp'] for s in cal],coverage)
    # Scalar interval for signed total score is not the same as joint profile region.
    totalrad,kt=qradius([abs(s['mean_total_signed_deviation_pp']) for s in cal],coverage)
    for s in summaries:
        if s['role']=='new':
            s['within_joint_reference_region']=None if rad is None else s['profile_rms_distance_pp']<=rad+1e-9
            s['within_mean_total_deviation_interval']=None if totalrad is None else abs(s['mean_total_signed_deviation_pp'])<=totalrad+1e-9
    return {'version':'0.3','manifest_sha256':manifest['manifest_sha256'],'codebook_version':manifest['codebook_version'],'demo_only':manifest['demo_only'],'protocol':'fixed_certification_recordings_distinct_calibration_raters','recordings':[r['recording_id'] for r in by_video],'reference_panel_ids':list(panel_ids),'joint_reference_region':{'metric':'equal_video_RMS_of_normalized_item_residuals','nominal_coverage':coverage,'n_independent_calibration_rater_profiles':len(cal),'quantile_rank':k,'radius_pp':rad,'status':'provisional_exchangeability_required' if rad is not None else 'insufficient_calibration_raters','mean_total_signed_deviation_interval_pp':[-totalrad,totalrad] if totalrad is not None else None,'scope':'same fixed videos and reference procedure only; no new-video coverage guarantee'},'panel_leave_one_out_DESCRIPTIVE_ONLY':[{ 'rater_id':p,'profile_rms_distance_pp':sqrt(mean(x*x for x in vals))} for p,vals in sorted(loo.items())],'rater_summaries':summaries,'by_recording':by_video,'notes':['Each calibration rater contributes one profile, regardless of videos rated. Same videos intentionally shared; no tuning using evaluation or calibration results. Distinct IDs are not proof of exchangeability. Coverage is marginal across comparable raters conditional on the fixed reference/video set, not for arbitrary scenarios or a known individual.','Joint region is a ball in scaled residual coordinates, not a fitted regression hyperplane or independent per-item intervals. No inverse covariance needed.','Expert mean is a provisional reference, not ground truth. Leave-one-out panel distances use smaller panels and are descriptive only, not exchangeable calibration residuals.','The total-deviation interval is a separate marginal diagnostic; simultaneous coverage of both diagnostics is not claimed.','A wide/zero region does not establish acceptable scoring. No automatic certification; agree practical tolerances and critical-item review separately.']}

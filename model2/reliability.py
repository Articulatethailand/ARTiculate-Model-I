"""Reference-based reliability, not automatic certification. Standard library only."""
from collections import defaultdict
from math import ceil, sqrt
from statistics import mean, stdev, variance

# Two-sided 95% Student t critical values (df 1..30), rounded upward.
T95 = [12.707,4.303,3.183,2.777,2.571,2.447,2.365,2.307,2.263,2.229,
       2.201,2.179,2.161,2.145,2.132,2.120,2.110,2.101,2.094,2.086,
       2.080,2.074,2.069,2.064,2.060,2.056,2.052,2.049,2.046,2.043]

def clip_interval(center, radius):
    return [max(0.,center-radius), min(100.,center+radius)]

def exploratory_t(scores):
    """Illustration only: independent normal expert ratings of the same video."""
    n=len(scores); sd=stdev(scores)
    if sd==0: return None
    critical=T95[min(n-1,30)-1]  # conservative for df >30
    return clip_interval(mean(scores),critical*sd*sqrt(1+1/n))

def prepare(results, target_role):
    groups=defaultdict(list)
    recording_identity={}
    role_by_id={}
    for r in results:
        if not r['rater_id'] or not r['assessment_id'] or r['rater_role'] not in ('experienced',target_role,'reference'):
            raise ValueError(f'Comparison needs assessment_id, rater_id and role experienced/{target_role}/reference')
        if r['rater_id'] in role_by_id and role_by_id[r['rater_id']]!=r['rater_role']:
            raise ValueError('Rater roles must remain consistent within a comparison')
        role_by_id[r['rater_id']]=r['rater_role']
        key=(r['recording_id'],r['scenario_id'],r['codebook_version'])
        if key[0] in recording_identity and recording_identity[key[0]]!=key:
            raise ValueError('One recording ID cannot represent multiple scenarios or versions in a comparison')
        recording_identity[key[0]]=key
        groups[key].append(r)
    out=[]
    for key,rs in sorted(groups.items()):
        ids=[r['rater_id'] for r in rs]
        if len(ids)!=len(set(ids)): raise ValueError(f'{key}: duplicate rater snapshot')
        if any(r['status']!='complete' or not r['completeness_checked'] or not r['maxima_checked'] or r['final_percent'] is None for r in rs):
            raise ValueError(f'{key}: complete assessments with inventory and maxima verified required')
        if len({r['aggregation'] for r in rs})!=1: raise ValueError(f'{key}: incompatible aggregation')
        signature=lambda r: tuple(sorted((i['item_id'],i['max_value'],i['value'] is not None) for i in r['items']))
        sig=signature(rs[0])
        if any(signature(r)!=sig for r in rs): raise ValueError(f'{key}: item sets, maxima or applicability differ; review before comparison')
        experts=[r for r in rs if r['rater_role']=='experienced']; targets=[r for r in rs if r['rater_role']==target_role]; refs=[r for r in rs if r['rater_role']=='reference']
        if len(experts)<2 or not targets or len(refs)>1: raise ValueError(f'{key}: require >=2 experts, target assessment(s), and <=1 reviewed reference')
        if target_role=='calibration' and len(targets)!=1: raise ValueError('Use one independent calibration rater per recording')
        if any(i['source']!='facilitator' for r in experts+targets for i in r['items']): raise ValueError('Expert and target ratings must be independent facilitator scores, not model outputs or adjudicated rows')
        if refs and any(i['source']!='reviewed' for i in refs[0]['items']): raise ValueError('Reference rows must use reviewed source')
        scores=[r['final_percent'] for r in experts]; center=refs[0]['final_percent'] if refs else mean(scores)
        mode='reviewed_reference' if refs else 'expert_mean'
        stratum=(key[1],key[2],rs[0]['aggregation'],sig,tuple(sorted(r['rater_id'] for r in experts)),mode)
        maps=lambda r:{i['item_id']:i['value'] for i in r['items'] if i['value'] is not None}
        expert_maps=[maps(e) for e in experts]; reference_map=maps(refs[0]) if refs else None
        record={'recording_id':key[0],'scenario_id':key[1],'codebook_version':key[2],'aggregation':rs[0]['aggregation'],
                'benchmark_type':mode,'benchmark_percent':center,'expert_n':len(experts),'expert_mean_percent':mean(scores),
                'expert_sample_sd_pp':stdev(scores),'expert_sample_variance_pp_squared':variance(scores),
                'expert_observed_range_percent':[min(scores),max(scores)],'expert_scores':[{'rater_id':r['rater_id'],'assessment_id':r['assessment_id'],'score_percent':r['final_percent']} for r in experts],
                'exploratory_normal_95_interval_percent':exploratory_t(scores),'reference_assessment_id':refs[0]['assessment_id'] if refs else None,'new_raters':[]}
        for r in targets:
            vals=maps(r); err=r['final_percent']-center; items=[]
            for item,v in sorted(vals.items()):
                ev=[m[item] for m in expert_maps]; ref=reference_map[item] if refs else mean(ev)
                evidence=lambda assessment: next(i['evidence_turns'] for i in assessment['items'] if i['item_id']==item)
                items.append({'item_id':item,'awarded':v,'benchmark_points':ref,'difference_points':v-ref,
                              'exact_agreement_with_experts_percent':100*sum(v==x for x in ev)/len(ev),
                              'matches_reviewed_reference':v==ref if refs else None,
                              'new_evidence_turns':evidence(r),'expert_item_scores':[{'rater_id':e['rater_id'],'value':m[item],'evidence_turns':evidence(e)} for e,m in zip(experts,expert_maps)],
                              'reviewed_evidence_turns':evidence(refs[0]) if refs else None})
            agreements=[x['exact_agreement_with_experts_percent'] for x in items]
            record['new_raters'].append({'rater_id':r['rater_id'],'assessment_id':r['assessment_id'],'score_percent':r['final_percent'],
                 'signed_deviation_pp':err,'absolute_deviation_pp':abs(err),'mean_exact_item_agreement_percent':mean(agreements),'items':items})
        out.append((stratum,record))
    return out

def compare(results,calibration=None,coverage=.95):
    if not 0<coverage<1: raise ValueError('Coverage must be between 0 and 1')
    evals=prepare(results,'new'); cals=prepare(calibration,'calibration') if calibration is not None else []
    eval_recordings={r['recording_id'] for _,r in evals}; cal_recordings={r['recording_id'] for _,r in cals}
    if eval_recordings & cal_recordings: raise ValueError('Calibration and evaluation recordings overlap')
    if calibration is not None:
        if {r['assessment_id'] for r in results}&{r['assessment_id'] for r in calibration}: raise ValueError('Calibration and evaluation assessment IDs overlap')
        cal_ids=[n['rater_id'] for _,r in cals for n in r['new_raters']]
        if len(cal_ids)!=len(set(cal_ids)): raise ValueError('Repeated calibration raters: simple independent calibration unsupported; use a grouped method')
        eval_ids={r['rater_id'] for r in results}; cal_panel={r['rater_id'] for r in calibration if r['rater_role']!='calibration'}
        eval_new={r['rater_id'] for r in results if r['rater_role']=='new'}
        if set(cal_ids)&(eval_ids|cal_panel) or eval_new&cal_panel: raise ValueError('Calibration/evaluation target and reference rater roles overlap')
    residuals=defaultdict(list)
    for s,r in cals: residuals[s].append(r['new_raters'][0]['absolute_deviation_pp'])
    aggregate=defaultdict(list); output=[]
    for s,r in evals:
        errors=sorted(residuals[s]); n=len(errors); k=ceil((n+1)*coverage-1e-12)
        radius=errors[k-1] if 1<=k<=n else None
        interval=clip_interval(r['benchmark_percent'],radius) if radius is not None else None
        r['prediction_interval']={'method':'split_conformal_absolute_residual','target':'independent comparable experienced-rater score; not certification tolerance',
          'nominal_coverage':coverage,'calibration_n':n,'quantile_rank':k,'radius_pp':radius,'bounds_percent':interval,
          'status':'provisional_exchangeability_required' if interval is not None else 'insufficient_matching_calibration'}
        for x in r['new_raters']:
            x['within_prediction_interval']=None if interval is None else interval[0]-1e-9<=x['score_percent']<=interval[1]+1e-9
            x['review_status']='outside_statistical_reference_range' if x['within_prediction_interval'] is False else ('within_statistical_reference_range' if x['within_prediction_interval'] else 'interval_unavailable')
            aggregate[(x['rater_id'],r['codebook_version'],r['aggregation'],r['benchmark_type'])].append(x)
        output.append(r)
    summaries=[]
    for (rater,version,policy,mode),xs in sorted(aggregate.items()):
        d=[x['signed_deviation_pp'] for x in xs]; assessed=[x['within_prediction_interval'] for x in xs if x['within_prediction_interval'] is not None]
        summaries.append({'rater_id':rater,'codebook_version':version,'aggregation':policy,'benchmark_type':mode,'n_recordings':len(xs),
         'mean_signed_deviation_pp':mean(d),'mae_pp':mean(map(abs,d)),'rmse_pp':sqrt(mean(x*x for x in d)),
         'sample_sd_of_deviation_pp':stdev(d) if len(d)>1 else None,'worst_absolute_deviation_pp':max(map(abs,d)),
         'mean_video_item_agreement_percent':mean(x['mean_exact_item_agreement_percent'] for x in xs),
         'n_with_interval':len(assessed),'n_outside_interval':sum(not x for x in assessed),'decision':'human_review_required'})
    return {'by_recording':output,'across_recordings':summaries,'notes':[
       'No automatic certification. Expert agreement, item-level evidence and company tolerance are separate from statistical intervals.',
       'Normal 95% interval is exploratory only; assumes independent approximately normal ratings of the same performance; bounded discrete scores may violate this. Withheld at zero SD. Not centered on adjudicated reference.',
       'Conformal interval requires representative independent calibration assessments, fixed benchmark procedure, exchangeable residuals and no tuning on evaluation data. Coverage is marginal, not a guarantee for each video or facilitator. IDs alone cannot establish independence.',
       'Calibration requires one experienced-like held-out rater per recording and unique calibration raters in this conservative prototype. Repeated-rater data needs a grouped approach. Matching scenario, rubric, applicability, maxima, aggregation, expert panel and reference mode required.',
       'A zero-width or wide interval is not evidence of a reliable rubric. Assess expert disagreement and pre-agreed practical tolerances separately.']}

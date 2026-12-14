"""Version 5: independent development geometry, panel diagnostics, profile calibration and review flags."""
import argparse
from collections import defaultdict
from math import sqrt
from statistics import mean
from pathlib import Path
from catalogue import digest
from model2 import read_rows
from pipeline_v4 import reliability_report,assert_development_separate
from multidimensional import qradius
from metrics_v5 import fit_geometry,per_video_metrics
from panel_v5 import panel_report
from run_v3 import load,save
from export_report import write,export


def calibrate(scores,coverage):
    rad,k=qradius(scores,coverage)
    return {'radius':rad,'rank':k,'n_calibration_profiles':len(scores),'coverage':coverage,'minimum_rank_p':1/(len(scores)+1),'status':'insufficient_calibration_profiles' if rad is None else 'provisional_exchangeability_required'}


def rank_p(cal,x):
    return (1+sum(v>=x-1e-10 for v in cal))/(len(cal)+1) if cal else None


def review_flags(summary,targets,policy,view):
    if not policy: return {'status':'not_configured','flags':[]}
    if set(policy)-{'max_profile_rms_pp','max_abs_bias_pp','min_reference_exact_agreement_percent','critical_items'}: raise ValueError('Unknown review policy keys')
    flags=[]; limits=[('max_profile_rms_pp','profile_rms_distance_pp',False),('max_abs_bias_pp','mean_total_signed_deviation_pp',False),('min_reference_exact_agreement_percent','mean_reviewed_reference_agreement_percent',True)]
    for k,f,ismin in limits:
        if k not in policy: continue
        lim=policy[k]
        if isinstance(lim,bool) or not isinstance(lim,(int,float)) or not 0<=lim<=100: raise ValueError('Review threshold must be 0–100')
        x=summary[f]
        if x is None: flags.append({'criterion':k,'status':'unavailable'}); continue
        x=abs(x) if k=='max_abs_bias_pp' else x
        if (x<lim if ismin else x>lim): flags.append({'criterion':k,'observed':x,'limit':lim,'status':'review'})
    critical=policy.get('critical_items',{})
    if not isinstance(critical,dict) or not set(critical)<=set(view['signals']): raise ValueError('Critical items must be in selected rubric')
    for sid,limit in critical.items():
        if isinstance(limit,bool) or not isinstance(limit,(float,int)) or not 0<=limit<=100: raise ValueError('Invalid critical threshold')
        vals=[(rec,i['difference_pp']) for rec,t in targets for i in t['items'] if i['item_id']==sid]
        if not vals: flags.append({'item_id':sid,'status':'no_applicable_opportunity'})
        for rec,d in vals:
            if abs(d)>limit: flags.append({'item_id':sid,'recording_id':rec,'difference_pp':d,'limit':limit,'status':'review'})
    return {'status':'review_flags_present' if flags else 'no_configured_flags_triggered','flags':flags,'note':'No automatic pass; practical rules need prior company approval.'}


def build_plan(dev,source,view,coverage=.95,shrinkage=.5,floor=.01,review_policy=None):
    from catalogue import verify_manifest
    verify_manifest(source); verify_manifest(view)
    if view.get('source_manifest_sha256')!=source['manifest_sha256']: raise ValueError('Incompatible source/view')
    if not 0<coverage<1 or not 0<shrinkage<=1 or not 0<floor<=1: raise ValueError('Invalid coverage/shrinkage/floor')
    geometry=fit_geometry(dev,source,view,shrinkage,floor) if dev is not None else {'view_sha256':view['manifest_sha256'],'development_sha256':None,'scenarios':{},'status':'no_development_data'}
    if dev is None: geometry['geometry_sha256']=digest(geometry)
    plan={'source_sha256':source['manifest_sha256'],'view_sha256':view['manifest_sha256'],'geometry_sha256':geometry['geometry_sha256'],'coverage':coverage,'shrinkage':shrinkage,'floor':floor,'primary_metric':'equal_category_rms_pp' if view['distance_metric']=='equal_categories' else 'rms_pp','review_policy':review_policy}
    # Validate policy before seeing certification data, using empty placeholder metrics.
    review_flags({'profile_rms_distance_pp':None,'mean_total_signed_deviation_pp':None,'mean_reviewed_reference_agreement_percent':None},[],review_policy,view)
    plan['plan_sha256']=digest(plan)
    return plan,geometry


def report(dev,cert,source,view,coverage=.95,shrinkage=.5,floor=.01,review_policy=None,expected_plan=None,calibration_only=False):
    if dev is not None: assert_development_separate(dev,cert)
    plan,geometry=build_plan(dev,source,view,coverage,shrinkage,floor,review_policy)
    if expected_plan is not None and plan!=expected_plan: raise ValueError('Analysis differs from frozen plan; review and re-freeze before evaluation')
    r=reliability_report(cert,source,view,coverage,calibration_only=calibration_only)
    r['version']='0.5'; r['geometry']=geometry; r['development_panel_diagnostics']=panel_report(dev,source,view) if dev is not None else None; r['certification_reference_panel_diagnostics']=panel_report(cert,source,view)
    by=defaultdict(list)
    for v in r['by_recording']:
        for t in v['targets']:
            t['v5_metrics']=per_video_metrics(t,geometry['scenarios'].get(v['scenario_id'])); by[t['rater_id']].append((v['recording_id'],t))
    for s in r['rater_summaries']:
        ts=by[s['rater_id']]; cv=[t['v5_metrics']['covariance_distance'] for _,t in ts]
        s['v5_metrics']={'rms_pp':s['profile_rms_distance_pp'],'mae_pp':s['profile_mae_pp'],'equal_category_rms_pp':s['equal_category_profile_rms_distance_pp'],'covariance_distance':sqrt(mean(x*x for x in cv)) if all(x is not None for x in cv) else None}
    r['v5_regions']={}
    for metric in ('rms_pp','mae_pp','equal_category_rms_pp','covariance_distance'):
        c=[s['v5_metrics'][metric] for s in r['rater_summaries'] if s['role']=='calibration']; vals=[s['v5_metrics'][metric] for s in r['rater_summaries'] if s['role']=='new']
        available=all(x is not None for x in c+vals)
        reg=calibrate(c,coverage) if available else {'status':'metric_unavailable','radius':None,'n_calibration_profiles':len(c),'coverage':coverage,'minimum_rank_p':None}
        reg['unit']='dimensionless' if metric=='covariance_distance' else 'percentage_points'; reg['scope']='fixed videos, reference panel, independent comparable rater profiles; marginal not simultaneous across metrics'; r['v5_regions'][metric]=reg
        for s in r['rater_summaries']:
            if s['role']!='new': continue
            x=s['v5_metrics'][metric]; s.setdefault('v5_comparisons',{})[metric]={'distance':x,'within_region':None if reg['radius'] is None or x is None else x<=reg['radius']+1e-10,'rank_p':rank_p(c,x) if available else None}
    for s in r['rater_summaries']:
        if s['role']=='new': s['practical_review']=review_flags(s,by[s['rater_id']],review_policy,view)
    r['v5_protocol']={'view_sha256':view['manifest_sha256'],'geometry_sha256':geometry['geometry_sha256'],'calibration_reference_sha256':r['calibration_reference_sha256'],'coverage':coverage,'primary_metric':'equal_category_rms_pp' if view['distance_metric']=='equal_categories' else 'rms_pp','review_policy':review_policy,'note':'Freeze primary metric, thresholds and geometry before calibration. Alternative metrics experimental, not a menu for choosing a desired result.'}
    r['v5_protocol_sha256']=digest(r['v5_protocol']); r['analysis_plan']=plan; r['frozen_plan_check']='matched' if expected_plan is not None else 'not_supplied'; return r


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for k in ('development','certification','source','view','output'): p.add_argument(k)
    p.add_argument('--coverage',type=float,default=.95); p.add_argument('--shrinkage',type=float,default=.5); p.add_argument('--floor',type=float,default=.01); p.add_argument('--review-policy'); p.add_argument('--exports'); p.add_argument('--freeze-plan',action='store_true'); p.add_argument('--expected-plan'); p.add_argument('--demo',action='store_true'); a=p.parse_args()
    try:
        src=load(a.source); v=load(a.view)
        if src['demo_only'] and not a.demo: raise ValueError('Use --demo for illustrative data')
        dev=None if a.development=='-' else read_rows(a.development)
        policy=load(a.review_policy) if a.review_policy else None
        if a.freeze_plan:
            if a.certification!='-': raise ValueError('Use - for certification input when freezing a plan')
            plan,_=build_plan(dev,src,v,a.coverage,a.shrinkage,a.floor,policy); save(a.output,plan); return
        r=report(dev,read_rows(a.certification),src,v,a.coverage,a.shrinkage,a.floor,policy,load(a.expected_plan) if a.expected_plan else None); save(a.output,r)
        if a.exports:
            export(r,a.exports); records=[]
            for s in r['rater_summaries']:
                if s['role']!='new': continue
                for m,c in s['v5_comparisons'].items(): records.append({'rater_id':s['rater_id'],'metric':m,**c,'radius':r['v5_regions'][m]['radius'],'unit':r['v5_regions'][m]['unit'],'protocol_sha256':r['v5_protocol_sha256']})
            write(Path(a.exports)/'metric_comparison.csv',records,['rater_id','metric','distance','radius','unit','within_region','rank_p','protocol_sha256'])
    except (ValueError,TypeError,KeyError,OSError) as e: p.exit(2,f'Input error: {e}\n')
if __name__=='__main__': main()

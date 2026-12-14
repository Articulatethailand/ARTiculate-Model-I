"""Full-source archive -> versioned views -> diagnostics -> separate reliability calibration."""
import argparse,json
from collections import defaultdict
from math import sqrt
from statistics import mean
from catalogue import compile_catalogue, verify_manifest, digest
from model2 import read_rows,score
from multidimensional import profile_report,qradius
from diagnostics import development_report
from run_v3 import load,save
from export_report import export


def full_manifest(cat,policy,demo=False):
    if policy.get('cap') is not None or policy.get('per_category_cap') is not None or policy.get('excluded'): raise ValueError('Source inventory must be uncapped and retain all signals')
    return compile_catalogue(cat,**policy,demo=demo)


def variant(cat,source,*,cap=None,per_category_cap=None,minimum_per_category=1,mandatory=(),excluded=(),metric='equal_items'):
    verify_manifest(source)
    if digest(cat)!=source['catalogue_sha256']: raise ValueError('Catalogue changed: compile a new source inventory and review historical compatibility')
    if metric not in ('equal_items','equal_categories'): raise ValueError('Unsupported distance metric')
    version=source['codebook_version']; maxima=source['config']['max_values'][version]; scenarios=list(maxima)
    base=maxima[scenarios[0]]
    overrides={sc:{i:m for i,m in vals.items() if m!=base[i]} for sc,vals in maxima.items()}
    m=compile_catalogue(cat,version=version,scenarios=scenarios,max_points=base,scenario_max_points=overrides,cap=cap,per_category_cap=per_category_cap,minimum_per_category=minimum_per_category,mandatory=mandatory,excluded=excluded,demo=source['demo_only'])
    m['source_manifest_sha256']=source['manifest_sha256']; m['distance_metric']=metric
    m['manifest_sha256']=digest({k:v for k,v in m.items() if k!='manifest_sha256'})
    return m


def project(rows,source,view):
    sc=verify_manifest(source); vc=verify_manifest(view)
    if view.get('source_manifest_sha256')!=source['manifest_sha256'] or view['codebook_version']!=source['codebook_version'] or view['demo_only']!=source['demo_only'] or view.get('distance_metric') not in ('equal_items','equal_categories'): raise ValueError('View does not match source inventory')
    v=source['codebook_version']
    if set(vc['expected_items'][v])!=set(sc['expected_items'][v]): raise ValueError('View must retain every source scenario')
    if any(view['signals'][i]!=source['signals'].get(i) for i in view['signals']): raise ValueError('View changes source signal definition')
    for scenario,ids in vc['expected_items'][v].items():
        if not set(ids)<=set(sc['expected_items'][v][scenario]) or any(vc['max_values'][v][scenario][i]!=sc['max_values'][v][scenario][i] for i in ids): raise ValueError('Incompatible selected items/maxima')
    for r in rows:
        if r['codebook_version']!=v or r['scenario_id'] not in sc['expected_items'][v]: raise ValueError('Row source version/scenario mismatch')
    # Validate archive before filtering: duplicate/unexpected items and changed maxima are errors even when omitted.
    results=score(rows,sc)
    if any(a['missing_items'] for a in results): raise ValueError('Archive incomplete: missing rows are not no opportunity; collect or explicitly resolve all source items')
    return [r for r in rows if r['item_id'] in vc['expected_items'][v][r['scenario_id']]]


def assert_development_separate(dev,cert):
    if {r['recording_id'] for r in dev}&{r['recording_id'] for r in cert}: raise ValueError('Development and certification recordings overlap')
    if {r.get('assessment_id') for r in dev if r.get('assessment_id')}&{r.get('assessment_id') for r in cert if r.get('assessment_id')}: raise ValueError('Development and certification assessment IDs overlap')
    # Tuning cannot see held-out calibration or new raters. Reference-panel experts may participate in development.
    if {r.get('rater_id') for r in dev}&{r.get('rater_id') for r in cert if r.get('rater_role') in {'calibration','new'}}: raise ValueError('Development raters overlap held-out calibration/evaluation raters')


def development_sweep(rows,cat,source,policies):
    """Compare diagnostic properties only, before using any calibration or evaluation outcomes."""
    if not policies: raise ValueError('Supply at least one selection policy')
    outputs=[]
    for policy in policies:
        v=variant(cat,source,**policy); result=development_report(project(rows,source,v),v)
        outputs.append({'policy':policy,'view_manifest_sha256':v['manifest_sha256'],'selected_ids':v['selection']['selected_ids'],'scenarios':{sc:{'n_recordings':q['signal_values']['n_rows'],'complete_case_rows':q['signal_values']['complete_case']['n_rows'],'rank':q['signal_values']['complete_case']['rank'],'n_variable_dimensions':len(q['signal_values']['complete_case']['items']),'high_correlation_pairs':[p for p in q['signal_values']['pairs'] if p['flag']],'flagged_vif':[f for f in q['signal_values']['vif'] if f['flag']],'constant_or_missing_signals':[c for c in q['signal_values']['columns'] if c['status']!='variable'],'vif_unavailable':[f for f in q['signal_values']['vif'] if f['vif'] is None]} for sc,q in result['scenarios'].items()}})
    return {'source_manifest_sha256':source['manifest_sha256'],'demo_only':source['demo_only'],'scope':'development-only; no certification outcomes or automatic selection','variants':outputs,'notes':['Complete-case sample may change between variants. Compare pair counts and coverage before comparing covariance/VIF.','VIF flags alone do not justify deletion; preserve essential and nonredundant behavioural content.']}


def reliability_report(rows,source,view,coverage=.95,calibration_only=False):
    rs=project(rows,source,view); rep=profile_report(rs,view,coverage,allow_demo=view['demo_only'],calibration_only=calibration_only)
    # Equal-category metric optional: equal categories per video, equal items within each applicable category.
    # Preserve original equal-item outputs and compute an explicitly named alternative for each rater.
    per=defaultdict(list)
    for v in rep['by_recording']:
        for t in v['targets']:
            d=sqrt(mean(c['item_rms_distance_pp']**2 for c in t['categories'].values()))
            t['equal_category_rms_distance_pp']=d; per[t['rater_id']].append(d)
    metric=view['distance_metric']; field='equal_category_profile_rms_distance_pp' if metric=='equal_categories' else 'profile_rms_distance_pp'
    for t in rep['rater_summaries']:
        t['equal_category_profile_rms_distance_pp']=sqrt(mean(d*d for d in per[t['rater_id']]))
        t['selected_profile_distance_pp']=t[field]
    cal=[t['selected_profile_distance_pp'] for t in rep['rater_summaries'] if t['role']=='calibration']; radius,k=qradius(cal,coverage)
    for t in rep['rater_summaries']:
        if t['role']=='new': t['within_selected_reference_region']=None if radius is None else t['selected_profile_distance_pp']<=radius+1e-9
    rep['selected_reference_region']={'metric':metric,'radius_pp':radius,'coverage':coverage,'quantile_rank':k,'n_calibration_profiles':len(cal),'status':'insufficient_calibration_raters' if radius is None else 'provisional_exchangeability_required','view_manifest_sha256':view['manifest_sha256'],'scope':'same fixed recordings, fixed reference procedure, selected signal set and metric; marginal coverage for comparable raters only'}
    rep['version']='0.4'; rep['source_manifest_sha256']=source['manifest_sha256']; rep['input_sha256']=digest(sorted(rows,key=lambda r:(r.get('assessment_id',''),r['recording_id'],r['item_id']))); rep['calibration_reference_sha256']=digest(sorted([r for r in rs if r.get('rater_role') in ('calibration','experienced','reference')],key=lambda r:(r.get('assessment_id',''),r['item_id']))); rep['calibration_policy_sha256']=digest({'view':view['manifest_sha256'],'coverage':coverage,'calibration_reference':rep['calibration_reference_sha256']}); rep['notes']+=['A changed selection or metric invalidates an old region: recompute using separate calibration profiles, with the policy fixed before calibration. Do not choose a policy based on certification outcomes.','Equal-category distance is a separate option, not a validated improvement. It gives each applicable category equal influence within each video.']
    return rep


def main():
    p=argparse.ArgumentParser(description=__doc__); sub=p.add_subparsers(dest='command',required=True)
    for name,fields in [('compile-source',('catalogue','policy','output')),('select',('catalogue','source','selection','output')),('diagnose',('input','source','output')),('sweep',('input','catalogue','source','policies','output')),('compare',('input','source','view','output'))]:
        a=sub.add_parser(name)
        for f in fields: a.add_argument(f)
        a.add_argument('--demo',action='store_true')
        if name=='diagnose': a.add_argument('--view')
        if name=='compare': a.add_argument('--coverage',type=float,default=.95); a.add_argument('--development'); a.add_argument('--exports')
    a=p.parse_args()
    try:
        if a.command=='compile-source': result=full_manifest(load(a.catalogue),load(a.policy),a.demo)
        else:
            src=load(a.source); verify_manifest(src)
            if src['demo_only'] and not a.demo: raise ValueError('Use --demo for illustrative source')
            if a.command=='select': result=variant(load(a.catalogue),src,**load(a.selection))
            elif a.command=='diagnose':
                rows=read_rows(a.input); v=load(a.view) if a.view else src
                result=development_report(project(rows,src,v) if a.view else rows,v)
            elif a.command=='sweep': result=development_sweep(read_rows(a.input),load(a.catalogue),src,load(a.policies))
            else:
                rows=read_rows(a.input)
                if a.development: assert_development_separate(read_rows(a.development),rows)
                result=reliability_report(rows,src,load(a.view),a.coverage)
                result['development_split_id_check']='passed' if a.development else 'not_checked'
                if a.development: result['development_input_sha256']=digest(read_rows(a.development))
                if a.exports:
                    export(result,a.exports)
                    # Explicitly include selected metric in standalone report, distinct from legacy v3 columns.
                    from pathlib import Path
                    from export_report import write
                    write(Path(a.exports)/'selected_metric_summary.csv',[{**s,'view_manifest_sha256':result['manifest_sha256'],'selected_metric':result['selected_reference_region']['metric'],'selected_radius_pp':result['selected_reference_region']['radius_pp']} for s in result['rater_summaries'] if s['role']=='new'],['rater_id','view_manifest_sha256','selected_metric','selected_profile_distance_pp','selected_radius_pp','within_selected_reference_region','decision'])
        save(a.output,result)
    except (ValueError,TypeError,KeyError,OSError) as e: p.exit(2,f'Input error: {e}\n')
if __name__=='__main__': main()

"""Synthetic release-growth demonstration. Never point at a production registry."""
from pathlib import Path
from model2 import read_rows
from run_v3 import load,save
from pipeline_v5 import build_plan
from lifecycle_v6 import Registry,role_rows
from calibration_stability import stability
import csv


def demo(output='v6_demo_SYNTHETIC'):
    out=Path(output); out.mkdir(exist_ok=True,parents=True)
    db=out/'registry_SYNTHETIC.sqlite'
    if db.exists(): raise ValueError('Demo registry exists; choose a new output directory (no overwriting history)')
    src=load('v4_source_manifest.json'); view=load('v4_demo_view.json'); dev=read_rows('v4_development_SYNTHETIC.csv'); allrows=read_rows('v4_certification_SYNTHETIC.csv')
    ref=role_rows(allrows,{'experienced','reference'}); cal=role_rows(allrows,{'calibration'}); new=role_rows(allrows,{'new'})
    cids=sorted({r['rater_id'] for r in cal}); nids=sorted({r['rater_id'] for r in new}); plan,_=build_plan(dev,src,view); save(out/'frozen_plan.json',plan)
    reg=Registry(db); history=[]; parent=None; assignment=None; latest=None
    for n in (0,3,5,9,19,20):
        roster=[{'rater_id':r,'approved_by':'DEMO-APPROVER','eligibility_basis':'Synthetic data for software test only','independent_unseen_assessment':True,'evidence_id':'DEMO-'+r} for r in cids[:n]]
        latest=reg.release(dev,ref+[r for r in cal if r['rater_id'] in cids[:n]],src,view,plan,roster,'SYNTHETIC-RELEASE-'+str(n),parent=parent,change='initial' if parent is None else 'append_calibration')
        s=latest['calibration_stability']['rms_pp']; region=latest['regions']['rms_pp']; ideal=s['iid_continuous_planning_only']; loo=s['leave_one_profile_out']
        history.append({'n_calibrators':n,'release_id':latest['release_id'],'parent':parent,'reference_sha256':latest['reference_sha256'],'radius_pp':region['radius'],'rank':region['rank'],'status':region['status'],'loo_min_radius_pp':loo['min_radius'] if loo else None,'loo_max_radius_pp':loo['max_radius'] if loo else None,'loo_finite_count':loo['n_with_finite_radius'] if loo else None,'iid_continuous_lower_95_coverage':ideal['lower_95pct_coverage_bound'] if ideal else None})
        parent=latest['release_id']
        if n==3: assignment=reg.assign(parent,nids[0],'SYNTHETIC-ASSIGNMENT-3')
    # Intentionally submit the first candidate only after the region has grown; original release remains binding.
    e1=reg.evaluate(assignment['assignment_id'],[r for r in new if r['rater_id']==nids[0]])
    a2=reg.assign(parent,nids[1],'SYNTHETIC-ASSIGNMENT-20'); e2=reg.evaluate(a2['assignment_id'],[r for r in new if r['rater_id']==nids[1]])
    blocked=[]
    try: reg.assign(parent,nids[0],'SYNTHETIC-RETEST')
    except ValueError as e: blocked.append(str(e))
    # For promotion test, attempt to reuse an already evaluated facilitator on the same bank.
    oldrows=latest['bank_rows']; promoted=[{**r,'rater_role':'calibration','assessment_id':'REUSE-'+r['assessment_id']} for r in new if r['rater_id']==nids[0]]
    added={'rater_id':nids[0],'approved_by':'DEMO-APPROVER','eligibility_basis':'Synthetic circular promotion attempt','independent_unseen_assessment':True,'evidence_id':'DEMO-REUSE'}
    try: reg.release(dev,oldrows+promoted,src,view,plan,latest['roster']+[added],'SYNTHETIC-REUSE',parent=parent,change='append_calibration')
    except ValueError as e: blocked.append(str(e))
    reg.close()
    summary={'data_status':'SYNTHETIC; no ARTiculate findings','release_history':history,'same_reference_for_all_releases':len({r['reference_sha256'] for r in history})==1,'candidate_results':[{'rater_id':e['rater_id'],'release_id':e['release_id'],'n_calibrators':e['frozen_regions']['rms_pp']['n_calibration_profiles'],'radius_pp':e['frozen_regions']['rms_pp']['radius'],'rms_pp':e['summary']['v5_metrics']['rms_pp'],'within_region':e['summary']['v5_comparisons']['rms_pp']['within_region'],'decision':e['decision']} for e in (e1,e2)],'blocked_actions':blocked,'iid_continuous_planning':[{'n':n,**stability(list(range(n)),.95)['iid_continuous_planning_only']} for n in (19,20,30,50,100,200)]}
    save(out/'release_growth_report.json',summary)
    save(out/'candidate_early_STAFF_ONLY.json',e1); save(out/'candidate_later_STAFF_ONLY.json',e2)
    with (out/'release_growth.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(history[0]));w.writeheader();w.writerows(history)
    return summary

if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',default='v6_demo_SYNTHETIC'); a=p.parse_args(); r=demo(a.output);print([(x['n_calibrators'],x['radius_pp']) for x in r['release_history']]);print(r['candidate_results']); print(r['blocked_actions'])

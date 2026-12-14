"""Reproducible synthetic data, NOT company observations."""
import csv,json,random
from pathlib import Path
from catalogue import compile_catalogue
from run_v3 import save
from model2 import REQUIRED
from multidimensional import profile_report
from model2 import read_rows

def main():
    cat=json.loads(Path('sample_signal_catalogue.json').read_text())
    ids=[s['signal_id'] for c in cat['categories'] for s in c['signals']]
    policy={'version':'demo-catalogue1-cap8','scenarios':['DEMO-SCENARIO'],'max_points':dict.fromkeys(ids,1),'cap':8,'minimum_per_category':1,'mandatory':[],'excluded':[]}
    save('demo_policy.json',policy); m=compile_catalogue(cat,**policy,demo=True); save('demo_manifest.json',m)
    # Demonstrate impact of selection cap without claiming importance = validity.
    variants={}
    for cap in (None,4,6,8,10,12):
        mm=compile_catalogue(cat,**{**policy,'cap':cap},demo=True)
        variants[str(cap)]={'selected':mm['selection']['selected_ids'],'category_counts':{c:sum(s['category_id']==c for s in mm['signals'].values()) for c in mm['categories']},'ties':mm['selection']['ties_across_selection']}
    save('selection_sensitivity.json',variants)
    ids=m['selection']['selected_ids']; rng=random.Random(42)
    fields=list(REQUIRED)+['assessment_id','rater_id','rater_role']; rows=[]
    for v in range(4):
        vid=f'V{v+1:02}'; base=[int((i+v)%len(ids)<len(ids)//2) for i in range(len(ids))]
        # Three independent panel ratings, with one disagreement per video.
        expert_vectors=[base.copy() for _ in range(3)]; expert_vectors[2][v%len(ids)]^=1
        def emit(rid,role,vals):
            for i,(sid,val) in enumerate(zip(ids,vals)):
                rows.append(dict(recording_id=vid,scenario_id='DEMO-SCENARIO',item_id=sid,value=val,max_value=1,evidence_turns=str(10+i) if val else '',source='reviewed' if role=='reference' else 'facilitator',uncertain=0,model1_run='',codebook_version=policy['version'],assessment_id=f'{vid}-{rid}',rater_id=rid,rater_role=role))
        for e,vec in enumerate(expert_vectors): emit(f'E{e+1}','experienced',vec)
        emit('REF','reference',base)
        for c in range(20):
            vec=base.copy()
            for idx in rng.sample(range(len(ids)),rng.choice([0,0,1,1,1,2])): vec[idx]^=1
            emit(f'C{c+1:02}','calibration',vec)
        emit('NEW-GOOD','new',base)
        emit('NEW-SAME-TOTAL','new',[1-x for x in base])
    with open('demo_assessments_SYNTHETIC.csv','w',newline='') as f:
        w=csv.DictWriter(f,fields); w.writeheader(); w.writerows(rows)
    parsed=read_rows('demo_assessments_SYNTHETIC.csv')
    report=profile_report(parsed,m,allow_demo=True); save('demo_report_SYNTHETIC.json',report)
    small=[r for r in parsed if r['rater_role']!='calibration' or r['rater_id'] in {'C01','C02','C03'}]
    save('small_panel_report_SYNTHETIC.json',profile_report(small,m,allow_demo=True))
    save('demo_summary_SYNTHETIC.json',{'joint_reference_region':report['joint_reference_region'],'new_raters':[s for s in report['rater_summaries'] if s['role']=='new'],'selection':m['selection'],'small_calibration_region':profile_report(small,m,allow_demo=True)['joint_reference_region']})
if __name__=='__main__': main()

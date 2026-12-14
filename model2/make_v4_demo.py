"""Synthetic fixtures only. All 12 signals stored before any cap is applied."""
import csv,random
from pathlib import Path
from model2 import REQUIRED,read_rows
from pipeline_v4 import full_manifest,variant,reliability_report,assert_development_separate
from diagnostics import development_report
from run_v3 import load,save


def main():
    cat=load('sample_signal_catalogue.json'); ids=[s['signal_id'] for c in cat['categories'] for s in c['signals']]
    policy={'version':'demo-full-catalogue-v1','scenarios':['DEMO-SCENARIO'],'max_points':dict.fromkeys(ids,1),'cap':None,'minimum_per_category':1}
    src=full_manifest(cat,policy,True); save('v4_source_policy.json',policy); save('v4_source_manifest.json',src)
    fields=list(REQUIRED)+['assessment_id','rater_id','rater_role']; rng=random.Random(208)
    def emit(rows,rec,rid,role,vals):
        for i,(sid,val) in enumerate(zip(ids,vals)):
            rows.append(dict(recording_id=rec,scenario_id='DEMO-SCENARIO',item_id=sid,value='' if val is None else val,max_value=1,evidence_turns=str(10+i) if val else '',source='reviewed' if role=='reference' else 'facilitator',uncertain=0,model1_run='',codebook_version=policy['version'],assessment_id=f'{rec}-{rid}',rater_id=rid,rater_role=role))
    def write(name,rows):
        with open(name,'w',newline='',encoding='utf-8') as f:
            w=csv.DictWriter(f,fields); w.writeheader(); w.writerows(rows)
    dev=[]; cert=[]
    for v in range(80):
        base=[rng.randrange(2) for _ in ids]; base[1]=base[0]; base[11]=1 # engineered perfect duplicate & constant
        if v%7==0: base[8]=None # missing opportunity, never recoded zero
        rec=f'DEV{v+1:03}'; emit(dev,rec,'DEVREF','reference',base)
        for e in range(3):
            vec=base.copy()
            if rng.random()<.18: vec[0]^=1; vec[1]^=1 # correlated scoring errors
            for j in range(2,len(ids)):
                if vec[j] is not None and rng.random()<.08: vec[j]^=1
            emit(dev,rec,f'DEV-E{e+1}','experienced',vec)
    for v in range(6):
        rec=f'CERT{v+1:02}'; base=[(j+v)%2 for j in range(len(ids))]
        for e in range(3):
            vec=base.copy()
            if e==2: vec[v%len(ids)]^=1
            emit(cert,rec,f'E{e+1}','experienced',vec)
        emit(cert,rec,'REF','reference',base)
        for e in range(20):
            vec=base.copy()
            for j in rng.sample(range(len(ids)),rng.choice([0,1,1,2,3])): vec[j]^=1
            emit(cert,rec,f'C{e+1:02}','calibration',vec)
        emit(cert,rec,'NEW-GOOD','new',base)
        # all equal under full cap, opposite every signal
        emit(cert,rec,'NEW-OPPOSITE','new',[1-x for x in base])
        vec=base.copy()
        for j in (0,1,2,8): vec[j]^=1
        emit(cert,rec,'NEW-LOCALIZED','new',vec)
    write('v4_development_SYNTHETIC.csv',dev); write('v4_certification_SYNTHETIC.csv',cert)
    dev=read_rows('v4_development_SYNTHETIC.csv'); cert=read_rows('v4_certification_SYNTHETIC.csv'); assert_development_separate(dev,cert)
    d=development_report(dev,src); save('v4_diagnostics_SYNTHETIC.json',d)
    # Engineering stress test across caps only. Never select real policy on certification outcomes.
    sweep=[]
    for cap in (4,6,8,10,12):
        for metric in ('equal_items','equal_categories'):
            p={'cap':cap,'metric':metric}; m=variant(cat,src,**p); rep=reliability_report(cert,src,m)
            sweep.append({'cap':cap,'metric':metric,'view_sha256':m['manifest_sha256'],'selected':m['selection']['selected_ids'],'radius_pp':rep['selected_reference_region']['radius_pp'],'new_raters':[{k:t[k] for k in ('rater_id','total_mae_pp','selected_profile_distance_pp','within_selected_reference_region')} for t in rep['rater_summaries'] if t['role']=='new']})
            if cap==8 and metric=='equal_items': save('v4_demo_selection.json',p);save('v4_demo_view.json',m); save('v4_demo_report_SYNTHETIC.json',rep)
    save('v4_cap_sensitivity_SYNTHETIC.json',{'warning':'Engineering stress test on synthetic certification data; never select policy using real calibration or evaluation outcomes.','variants':sweep})
if __name__=='__main__':main()

"""Build a fresh synthetic five-expert pilot. No calibration profiles are invented by bootstrap."""
from pathlib import Path
import json, csv
import numpy as np
from model2 import read_rows
from lifecycle_v6 import Registry, role_rows
from pipeline_v5 import build_plan
from run_v3 import load
from bootstrap_v7 import diagnose

def demo(out='v7_demo_SYNTHETIC'):
    out=Path(out); out.mkdir(exist_ok=True,parents=True); db=out/'registry_SYNTHETIC.sqlite'
    if db.exists(): raise ValueError('Choose fresh demo path')
    src=load('v4_source_manifest.json'); view=load('v4_demo_view.json'); dev=read_rows('v4_development_SYNTHETIC.csv'); rr=read_rows('v4_certification_SYNTHETIC.csv')
    # Use existing full catalogue/reference records, then generate five independent synthetic expert profiles.
    refs=role_rows(rr,{'reference'}); rng=np.random.default_rng(47); bank=list(refs)
    for j,p in enumerate((.04,.10,.15,.20,.27),1):
        rid=f'PILOT-E{j}'
        for row in refs:
            value=row['value']; value=(1-value if rng.random()<p else value) if value is not None else None
            bank.append({**row,'source':'facilitator','value':value,'rater_id':rid,'rater_role':'experienced','assessment_id':f"{row['recording_id']}-{rid}",'evidence_turns':''})
    candidate=[]
    for row in refs:
        value=row['value']; value=(1-value if rng.random()<.18 else value) if value is not None else None
        candidate.append({**row,'source':'facilitator','value':value,'rater_id':'PILOT-NEW','rater_role':'new','assessment_id':f"{row['recording_id']}-PILOT-NEW",'evidence_turns':''})
    plan,_=build_plan(dev,src,view); reg=Registry(db)
    try:
        rel=reg.release(dev,bank,src,view,plan,[],'SYNTHETIC-PILOT-APPROVAL'); assignment=reg.assign(rel['release_id'],'PILOT-NEW','SYNTHETIC-ASSIGN'); e=reg.evaluate(assignment['assignment_id'],candidate); b=diagnose(e,rel)
        # No entire release dumped for candidate access: these are staff-only examples.
        for name,obj in [('bootstrap_STAFF_ONLY.json',b),('evaluation_STAFF_ONLY.json',e),('release_summary_STAFF_ONLY.json',{'release_id':rel['release_id'],'scope':rel['scope'],'regions':rel['regions']})]: (out/name).write_text(json.dumps(obj,indent=2,allow_nan=False))
        with (out/'pilot_assessments_SYNTHETIC.csv').open('w',newline='') as f:
            writer=csv.DictWriter(f,fieldnames=list(refs[0])); writer.writeheader(); writer.writerows([{**r,'uncertain':int(r['uncertain'])} for r in bank+candidate])
        return b
    finally: reg.close()
if __name__=='__main__':
    b=demo(); print({k:b[k] for k in ['n_experts','n_recordings','official_fixed_reviewed_reference_distance_pp','official_region','panel_mean_distance_pp','expert_panel_sensitivity','recording_bootstrap','crossed_sensitivity']})

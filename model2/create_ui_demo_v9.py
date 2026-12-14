"""Create fictional CSVs for the five-step local UI walkthrough."""
import csv,json
from pathlib import Path
from local_workflow import Workflow
from model2 import REQUIRED

def main():
    root=Path(__file__).resolve().parent;out=root/'demo_v9_SYNTHETIC';out.mkdir(exist_ok=True)
    c=json.loads((root/'sample_signal_catalogue.json').read_text());ids=[s['signal_id'] for cat in c['categories'] for s in cat['signals']];rows=[]
    for j in range(2):
        rec=f'CERT0{j+1}'
        for rid,role in [(f'E{i+1}','experienced') for i in range(5)]+[('REF','reference'),('NEW1','new')]:
            for i,sid in enumerate(ids):
                value=(i+j)%2
                if role=='experienced' and i==int(rid[1:])-1 and j==0:value=1-value
                if role=='new' and i in (0,1,2,3) and j==0:value=1-value
                rows.append(dict(recording_id=rec,scenario_id='DEMO-SCENARIO',item_id=sid,value=value,max_value=1,evidence_turns='Synthetic fixture',source='reviewed' if role=='reference' else 'facilitator',uncertain=0,model1_run='',codebook_version='pilot-v1',assessment_id=f'{rec}-{rid}',rater_id=rid,rater_role=role))
    for name,role in [('bank_SYNTHETIC.csv','bank'),('candidate_SYNTHETIC.csv','new')]:
        with (out/name).open('w',newline='') as f:
            w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(r for r in rows if (r['rater_role']=='new')==(role=='new'))
if __name__=='__main__': main()

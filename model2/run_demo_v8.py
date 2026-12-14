"""Run the actual research CLI step by step using synthetic inputs only."""
import sys, subprocess, tempfile, csv, json
from pathlib import Path
from demo_v7 import demo
from model2 import read_rows
from run_v3 import load

BASE=Path(__file__).resolve().parent

def main(out):
    out=Path(out).resolve()
    if out.exists(): raise ValueError('Choose a fresh demo directory')
    out.mkdir(parents=True)
    def path(n): return str(out/n)
    with tempfile.TemporaryDirectory() as tmp:
        # Use existing synthetic generator; actual CLI below creates an independent fresh run.
        demo(tmp)
        rr=read_rows(Path(tmp)/'pilot_assessments_SYNTHETIC.csv')
    def write(name,rows):
        with (out/name).open('w',newline='',encoding='utf-8') as f:
            w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows([{**r,'uncertain':int(r['uncertain'])} for r in rows])
    write('bank_SYNTHETIC.csv',[r for r in rr if r['rater_role']!='new']); write('candidate_SYNTHETIC.csv',[r for r in rr if r['rater_role']=='new']); (out/'roster.json').write_text('[]\n')
    def call(*args): subprocess.run([sys.executable,str(BASE/'research_v8.py'),*args,'--demo'],cwd=BASE,check=True)
    dev=str(BASE/'v4_development_SYNTHETIC.csv'); db=path('registry_SYNTHETIC.sqlite'); p=path('prepared.json')
    call('prepare',str(BASE/'sample_signal_catalogue.json'),str(BASE/'v4_source_policy.json'),str(BASE/'v4_demo_selection.json'),p,'--development',dev)
    call('preflight',path('bank_SYNTHETIC.csv'),p,path('preflight.json'))
    call('release',db,p,path('bank_SYNTHETIC.csv'),path('roster.json'),path('release.json'),'--development',dev,'--approval','SYNTHETIC-DEMO')
    rid=load(path('release.json'))['release_id']; call('assign',db,rid,'PILOT-NEW',path('assignment.json'),'--approval','SYNTHETIC-DEMO')
    call('evaluate',db,load(path('assignment.json'))['assignment_id'],path('candidate_SYNTHETIC.csv'),path('evaluation_STAFF_ONLY.json'))
    call('report',db,load(path('evaluation_STAFF_ONLY.json'))['evaluation_id'],path('reports'))
    print('Synthetic statistical workflow completed:',out)
if __name__=='__main__':
    if len(sys.argv)!=2: raise SystemExit('Usage: python run_demo_v8.py NEW_OUTPUT_DIRECTORY')
    main(sys.argv[1])

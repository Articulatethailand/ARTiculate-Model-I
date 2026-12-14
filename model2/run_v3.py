"""CLI for catalogue compilation and multidimensional Model 2 reporting."""
import argparse,json
from pathlib import Path
from catalogue import compile_catalogue,verify_manifest
from model2 import read_rows,score
from multidimensional import profile_report

def load(p): return json.loads(Path(p).read_text(encoding='utf-8'))
def save(p,obj): Path(p).write_text(json.dumps(obj,indent=2,ensure_ascii=False,allow_nan=False)+'\n',encoding='utf-8')
def main():
    p=argparse.ArgumentParser(description=__doc__); sub=p.add_subparsers(dest='command',required=True)
    c=sub.add_parser('compile'); c.add_argument('catalogue'); c.add_argument('policy'); c.add_argument('output'); c.add_argument('--demo',action='store_true')
    for name in ('score','compare'):
        s=sub.add_parser(name); s.add_argument('input'); s.add_argument('manifest'); s.add_argument('output'); s.add_argument('--demo',action='store_true')
        if name=='compare': s.add_argument('--coverage',type=float,default=.95)
    a=p.parse_args()
    try:
        if a.command=='compile': out=compile_catalogue(load(a.catalogue),**load(a.policy),demo=a.demo)
        else:
            m=load(a.manifest); conf=verify_manifest(m)
            if m['demo_only'] and not a.demo: raise ValueError('Illustrative manifest requires --demo')
            rows=read_rows(a.input)
            if any(r['codebook_version']!=m['codebook_version'] or r['scenario_id'] not in conf['expected_items'][m['codebook_version']] for r in rows): raise ValueError('Input version/scenario not in manifest')
            out=profile_report(rows,m,a.coverage,a.demo) if a.command=='compare' else {'manifest_sha256':m['manifest_sha256'],'demo_only':m['demo_only'],'assessments':score(rows,conf)}
        save(a.output,out)
    except (ValueError,TypeError,KeyError,OSError) as e: p.exit(2,f'Input error: {e}\n')
if __name__=='__main__': main()

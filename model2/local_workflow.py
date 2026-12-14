"""V9 local synthetic integration, no remote service or automatic certification."""
import argparse, csv, io, json, os, re, secrets, hmac, tempfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
from catalogue import digest
from model2 import read_rows
from research_v8 import prepare, preflight, review_report
from lifecycle_v6 import Registry

MAX_BYTES=16*1024*1024
ROLES={'experienced','reference','calibration','new'}

def identifier(value):
    if not isinstance(value,str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,120}',value):
        raise ValueError('Use a nonempty identifier (letters, digits, dot, dash, underscore)')
    return value

def csv_rows(text):
    if not isinstance(text,str): raise ValueError('CSV text required')
    with tempfile.TemporaryDirectory() as d:
        p=Path(d)/'input.csv'; p.write_text(text,encoding='utf-8'); return read_rows(p)

def packet(prep, recordings, rater, role, assignment=None):
    identifier(rater)
    if role not in ROLES: raise ValueError('Invalid assessment role')
    src=prep['source']; v=src['codebook_version']; cfg=src['config']; view=prep['view']
    if not recordings or not isinstance(recordings,dict): raise ValueError('Recording map required')
    bank=[]
    for rec,sc in sorted(recordings.items()):
        identifier(rec); identifier(sc)
        if sc not in cfg['max_values'][v]: raise ValueError('Unknown scenario')
        bank.append({'recording_id':rec,'scenario_id':sc,'items':[{'item_id':i,'signal':src['signals'][i]['signal'],'category':src['signals'][i]['category'],'max_value':m,'selected':i in view['signals']} for i,m in sorted(cfg['max_values'][v][sc].items())]})
    body={'schema':'model2_packet_v9','demo_only':True,'source_sha256':src['manifest_sha256'],'view_sha256':view['manifest_sha256'],'codebook_version':v,'rater_id':rater,'rater_role':role,'assignment_id':assignment,'recordings':bank}
    return {**body,'packet_sha256':digest(body)}

def rows_from_submission(p,submission):
    if submission.get('packet_sha256')!=p['packet_sha256']: raise ValueError('Submission does not match issued packet')
    if submission.get('schema')!='model2_submission_v9': raise ValueError('Unknown submission format')
    answers=submission.get('answers'); expected={(r['recording_id'],i['item_id']):(r,i) for r in p['recordings'] for i in r['items']}
    if not isinstance(answers,list) or len(answers)!=len(expected): raise ValueError('Complete packet required')
    seen=set(); rows=[]
    for a in answers:
        k=(a['recording_id'],a['item_id'])
        if k not in expected or k in seen: raise ValueError('Unexpected/duplicate answer')
        seen.add(k); rec,item=expected[k]; status=a.get('status'); val=a.get('value'); ev=a.get('evidence','')
        if not isinstance(ev,str): raise ValueError('Evidence must be text')
        if status=='scored':
            if type(val)!=int or not 0<=val<=item['max_value']: raise ValueError('Invalid discrete value')
        elif status in ('na','uncertain'):
            if val is not None or not ev.strip(): raise ValueError('N/A and uncertain require an explanation, not a number')
        else: raise ValueError('Every item must be explicitly scored or marked N/A/uncertain')
        rows.append({'recording_id':k[0],'scenario_id':rec['scenario_id'],'item_id':k[1],'value':val,'max_value':item['max_value'],'evidence_turns':ev.strip(),'source':'reviewed' if p['rater_role']=='reference' else 'facilitator','uncertain':status=='uncertain','model1_run':'','codebook_version':p['codebook_version'],'assessment_id':digest([p['packet_sha256'],k[0]]),'rater_id':p['rater_id'],'rater_role':p['rater_role']})
    return rows

class Workflow:
    def __init__(self,path):
        self.root=Path(path); self.root.mkdir(parents=True,exist_ok=True)
        self.dbpath=self.root/'registry.sqlite'
    def save(self,kind,obj):
        key=digest(obj); path=self.root/f'{kind}-{key}.json'
        if not path.exists():
            tmp=path.with_suffix('.tmp'); tmp.write_text(json.dumps(obj,allow_nan=False),encoding='utf-8'); tmp.replace(path)
        return key
    def load(self,kind,key):
        if not isinstance(key,str) or not re.fullmatch('[0-9a-f]{64}',key): raise ValueError('Invalid object ID')
        path=self.root/f'{kind}-{key}.json'
        if not path.exists(): raise ValueError('Unknown workspace object')
        obj=json.loads(path.read_text(encoding='utf-8'))
        if digest(obj)!=key: raise ValueError('Workspace object integrity mismatch')
        return obj
    def issue(self,p):
        key=self.save('packet',p)
        return {'packet_id':key,'packet':p}
    def imported(self,submissions,prep):
        rows=[]
        for s in submissions:
            p=self.load('packet',s['packet_id'])
            if p['source_sha256']!=prep['source']['manifest_sha256'] or p['view_sha256']!=prep['view']['manifest_sha256']: raise ValueError('Packet is from another prepared rubric')
            rows.extend(rows_from_submission(p,s))
        return rows
    def dispatch(self,action,b):
        if action=='prepare':
            cat=b['catalogue']; full=b.get('full_catalogue',cat)
            # Preserve exact original discovery output; Model 1 selection is the source inventory.
            if not b.get('demo_ack') is True: raise ValueError('Explicit synthetic-demo acknowledgement required')
            if full.get('output_type')!='communication_signal_catalogue': raise ValueError('Invalid original catalogue')
            full_by={s['signal_id']:(c['category_id'],s['signal']) for c in full['categories'] for s in c['signals']}
            if any(full_by.get(s['signal_id'])!=(c['category_id'],s['signal']) for c in cat['categories'] for s in c['signals']): raise ValueError('Selected catalogue not consistent with original')
            version=identifier(b['version']); scenarios=b['scenarios']; maxima=b['max_points']
            if not isinstance(maxima,dict) or any(type(x)!=int or not 1<=x<=100 for x in maxima.values()): raise ValueError('Offline form supports integer maxima 1–100')
            for sc in scenarios: identifier(sc)
            if any(type(x)!=int or not 1<=x<=100 for vals in b.get('scenario_max_points',{}).values() for x in vals.values()): raise ValueError('Scenario maximum must be an integer 1–100')
            dev=csv_rows(b['development_csv']) if b.get('development_csv') else None
            p=prepare(cat,{'version':version,'scenarios':scenarios,'max_points':maxima,'scenario_max_points':b.get('scenario_max_points',{})},b.get('selection',{}),dev,demo=True,coverage=b.get('coverage',.95),review_policy=b.get('review_policy'))
            key=self.save('prep',{'preparation':p,'development':dev,'catalogue':cat,'full_catalogue':full})
            return {'prep_id':key,'selected_ids':p['view']['selection']['selected_ids'],'source_ids':list(p['source']['signals']),'diagnostics':p['diagnostics'],'plan':p['plan']}
        if action=='list':
            reg=Registry(self.dbpath)
            try:
                return {'preparations':[{'prep_id':f.stem.removeprefix('prep-'),'codebook_version':self.load('prep',f.stem.removeprefix('prep-'))['preparation']['source']['codebook_version']} for f in sorted(self.root.glob('prep-*.json'))], 'releases':[{'release_id':r['release_id'],'codebook_version':r['source']['codebook_version'],'scope':r['scope'],'regions':r['regions']} for r in [json.loads(x[0]) for x in reg.db.execute('SELECT body FROM releases ORDER BY rowid')]],'assignments':[json.loads(x[0]) for x in reg.db.execute('SELECT body FROM assignments ORDER BY rowid')],'evaluations':[{'evaluation_id':e['evaluation_id'],'rater_id':e['rater_id'],'release_id':e['release_id']} for e in [json.loads(x[0]) for x in reg.db.execute('SELECT body FROM evaluations ORDER BY rowid')]]}
            finally: reg.close()
        if action=='get_preparation':
            p=self.load('prep',b['prep_id'])['preparation']; return {'prep_id':b['prep_id'],'selected_ids':p['view']['selection']['selected_ids'],'source_ids':list(p['source']['signals']),'diagnostics':p['diagnostics'],'plan':p['plan']}
        if action in ('packet','release','preflight'):
            stored=self.load('prep',b['prep_id']); p=stored['preparation']
            if action=='packet':
                if b['role']=='new': raise ValueError('Assign candidates to a frozen release first')
                return self.issue(packet(p,b['recordings'],b['rater_id'],b['role']))
            rows=csv_rows(b['bank_csv']) if b.get('bank_csv') else self.imported(b.get('submissions',[]),p)
            if action=='preflight': return preflight(rows,p['source'],p['view'])
            reg=Registry(self.dbpath)
            try:
                rel=reg.release(stored['development'],rows,p['source'],p['view'],p['plan'],b.get('roster',[]),b['approval'],parent=b.get('parent'),change=b.get('change','initial'))
                return {'release_id':rel['release_id'],'scope':rel['scope'],'regions':rel['regions'],'panel':rel['reference_panel_diagnostics']}
            finally: reg.close()
        reg=Registry(self.dbpath)
        try:
            if action=='assign':
                identifier(b['rater_id']); a=reg.assign(b['release_id'],b['rater_id'],b['approval']); return a
            if action in ('candidate_packet','evaluate'):
                ar=reg.db.execute('SELECT body FROM assignments WHERE id=?',(b['assignment_id'],)).fetchone()
                if not ar: raise ValueError('Unknown assignment')
                a=json.loads(ar[0]); rel=reg.get(a['release_id']); recordings={r['recording_id']:r['scenario_id'] for r in rel['bank_rows']}
                p=packet(rel,recordings,a['rater_id'],'new',a['assignment_id'])
                if action=='candidate_packet': return self.issue(p)
                if b.get('candidate_csv'): rows=csv_rows(b['candidate_csv'])
                else:
                    sub=b['submission']; issued=self.load('packet',sub['packet_id'])
                    if issued!=p: raise ValueError('Submission is not the assigned candidate packet')
                    rows=rows_from_submission(p,sub)
                e=reg.evaluate(a['assignment_id'],rows)
                return {'evaluation_id':e['evaluation_id'],'decision':e['decision']}
            if action=='report':
                er=reg.db.execute('SELECT body FROM evaluations WHERE id=?',(b['evaluation_id'],)).fetchone()
                if not er: raise ValueError('Unknown evaluation')
                e=json.loads(er[0]); return review_report(e,reg.get(e['release_id']))
            raise ValueError('Unknown action')
        finally: reg.close()

def serve(path,port,token):
    workflow=Workflow(path)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def do_POST(self):
            def reply(code,obj):
                data=json.dumps(obj,allow_nan=False).encode(); self.send_response(code); self.send_header('Content-Type','application/json'); self.send_header('Cache-Control','no-store'); self.send_header('Content-Length',str(len(data))); self.end_headers(); self.wfile.write(data)
            if not hmac.compare_digest(self.headers.get('X-Local-Model2-Token',''),token): return reply(403,{'error':'Local launcher required'})
            if self.headers.get('Content-Type','').split(';')[0]!='application/json': return reply(415,{'error':'JSON required'})
            try:
                n=int(self.headers.get('Content-Length','0'))
                if not 0<n<=MAX_BYTES: raise ValueError('Invalid request size')
                body=json.loads(self.rfile.read(n)); action=self.path.removeprefix('/model2-api/')
                if not isinstance(body,dict): raise ValueError('JSON object required')
                return reply(200,workflow.dispatch(action,body))
            except (ValueError,KeyError,TypeError,AttributeError,OverflowError) as e: return reply(400,{'error':str(e)})
            except Exception as e: return reply(500,{'error':f'Local engine error: {type(e).__name__}'})
    HTTPServer(('127.0.0.1',port),Handler).serve_forever()

if __name__=='__main__':
    a=argparse.ArgumentParser(); a.add_argument('--workspace',default=str(Path.home()/'.articulate-model2'/'synthetic-v9')); a.add_argument('--port',type=int,default=8765); args=a.parse_args(); token=os.environ.get('MODEL2_LOCAL_TOKEN');
    if not token: a.error('Use the local launcher (token missing)')
    serve(args.workspace,args.port,token)

"""Local, versioned release workflow for Model 2. No automatic certification or learning."""
import argparse
import hashlib
import sys
import numpy as np
import json
import sqlite3
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from catalogue import digest, compare_inventories
from model2 import read_rows, score, validate_typed_rows
from pipeline_v4 import project, assert_development_separate
from pipeline_v5 import build_plan, report, calibrate
from panel_v5 import panel_report
from calibration_stability import stability
from run_v3 import load, save

METRICS = ('rms_pp','mae_pp','equal_category_rms_pp','covariance_distance')


def engine_fingerprint():
    files=("catalogue.py","model2.py","reliability.py","multidimensional.py","pipeline_v4.py","pipeline_v5.py","metrics_v5.py","panel_v5.py","calibration_stability.py","lifecycle_v6.py")
    return digest({f:hashlib.sha256((Path(__file__).resolve().parent/f).read_bytes()).hexdigest() for f in files})

def now():
    return datetime.now(timezone.utc).isoformat()


def canonical_rows(rows):
    return sorted(rows, key=lambda r: (r['recording_id'],r['rater_id'],r['assessment_id'],r['item_id']))


def role_rows(rows, roles):
    return canonical_rows([r for r in rows if r.get('rater_role') in roles])


def ids(rows):
    return {r['rater_id'] for r in rows}


def recs(rows):
    return {r['recording_id'] for r in rows}


def validate_bank(rows, source, view):
    """Validate even reference-only launches. Require one reviewed reference per recording."""
    if not rows or any(r.get('rater_role') not in ('experienced','reference','calibration') for r in rows):
        raise ValueError('Release data requires experienced/reference/calibration rows only')
    # Full archive integrity is verified by project; selected items need fully resolved scores.
    aa=score(project(rows,source,view),view['config'])
    by=defaultdict(list); roles={}; scenario={}; panels=set(); reviewers=set(); calsets=set()
    for a in aa:
        rid=a['rater_id']; role=a['rater_role']; rec=a['recording_id']
        if not rid or not a['assessment_id'] or a['status']!='complete':
            raise ValueError('Complete identified assessment required')
        if roles.setdefault(rid,role)!=role or scenario.setdefault(rec,a['scenario_id'])!=a['scenario_id']:
            raise ValueError('Inconsistent identities or recording scenario')
        if any(i['source']!=('reviewed' if role=='reference' else 'facilitator') for i in a['items']):
            raise ValueError('Incorrect rating source')
        by[rec].append(a)
    for rec, group in by.items():
        if len({a['rater_id'] for a in group})!=len(group): raise ValueError('Duplicate rater snapshot')
        e=tuple(sorted(a['rater_id'] for a in group if a['rater_role']=='experienced'))
        r=tuple(a['rater_id'] for a in group if a['rater_role']=='reference')
        c=tuple(sorted(a['rater_id'] for a in group if a['rater_role']=='calibration'))
        if len(e)<2 or len(r)!=1: raise ValueError('Each video needs >=2 experts and exactly one reviewed reference')
        signatures={tuple(sorted((i['item_id'],i['max_value'],i['value'] is not None) for i in a['items'])) for a in group}
        if len(signatures)!=1: raise ValueError('Resolve selected item applicability disagreements before release')
        panels.add(e); reviewers.add(r); calsets.add(c)
    if len(panels)!=1 or len(calsets)!=1: raise ValueError('Use the same panel and complete calibration profiles across the bank')
    return {'recordings':sorted(by),'reference_panel_ids':list(next(iter(panels))), 'reviewed_reference_ids':sorted({r for group in reviewers for r in group}), 'calibration_ids':list(next(iter(calsets)))}


def validate_roster(roster, cal_ids):
    """Explicit human attestations: metadata is not proof of expertise or independence."""
    if not isinstance(roster,list): raise ValueError('Roster must be a list')
    lookup={}
    for r in roster:
        if not isinstance(r,dict) or set(r)!={'rater_id','approved_by','eligibility_basis','independent_unseen_assessment','evidence_id'}:
            raise ValueError('Invalid roster record fields')
        if any(not isinstance(r[k],str) or not r[k].strip() for k in ('rater_id','approved_by','eligibility_basis','evidence_id')) or r['independent_unseen_assessment'] is not True:
            raise ValueError('Calibration requires explicit approval, basis, evidence and independent unseen assessment attestation')
        if r['rater_id'] in lookup: raise ValueError('Duplicate roster rater')
        if r['approved_by']==r['rater_id']: raise ValueError('Calibration rater cannot approve their own eligibility')
        lookup[r['rater_id']]=r
    if set(lookup)!=set(cal_ids): raise ValueError('Approved roster must match all and only calibration raters')
    return [lookup[k] for k in sorted(lookup)]


def build_release(dev, bank, source, view, plan, roster, approval, parent=None, change='initial'):
    validate_typed_rows(bank)
    if dev is not None: validate_typed_rows(dev)
    bank=canonical_rows(bank); dev=None if dev is None else canonical_rows(dev)
    # Existing plan hash used as explicit freeze check, not proof of temporal separation.
    p,_=build_plan(dev,source,view,plan['coverage'],plan['shrinkage'],plan['floor'],plan['review_policy'])
    if p!=plan: raise ValueError('Release must match frozen analysis plan')
    if not isinstance(approval,str) or not approval.strip(): raise ValueError('Release approval reference required')
    if dev is not None: assert_development_separate(dev,bank)
    scope=validate_bank(bank,source,view)
    roster=validate_roster(roster,scope['calibration_ids'])
    reference=role_rows(bank,{'experienced','reference'}); calibration=role_rows(bank,{'calibration'})
    if calibration:
        r=report(dev,bank,source,view,plan['coverage'],plan['shrinkage'],plan['floor'],plan['review_policy'],plan,calibration_only=True)
        regions=r['v5_regions']; summaries=[{'rater_id':s['rater_id'],'metrics':s['v5_metrics']} for s in r['rater_summaries']]
    else:
        regions={m:{**calibrate([],plan['coverage']),'unit':'dimensionless' if m=='covariance_distance' else 'percentage_points'} for m in METRICS}
        summaries=[]
    diagnostics={m:stability([v['metrics'][m] for v in summaries],plan['coverage']) if all(v['metrics'][m] is not None for v in summaries) else {'status':'metric_unavailable'} for m in METRICS}
    body={'schema':'model2_release_v6','created_utc':now(),'engine_sha256':engine_fingerprint(),'runtime':{'python':sys.version.split()[0],'numpy':np.__version__},'change':change,'parent_release_id':parent,'approval_reference':approval,'source':source,'view':view,'plan':plan,'development_rows':dev,'bank_rows':bank,'scope':scope,'roster':roster,'reference_sha256':digest(reference),'calibration_sha256':digest(calibration),'regions':regions,'calibration_stability':diagnostics,'calibration_profiles':summaries,'reference_panel_diagnostics':panel_report(reference,source,view)}
    body['release_id']=digest(body)
    return body


def verify_release(x):
    if x.get('schema')!='model2_release_v6' or digest({k:v for k,v in x.items() if k!='release_id'})!=x.get('release_id'): raise ValueError('Release integrity mismatch')


def compare_regions(a,b):
    # Metric availability can differ for a candidate when covariance geometry is unavailable;
    # never silently replace the stored primary region or radius.
    keys=('radius','rank','n_calibration_profiles','coverage','minimum_rank_p','status')
    for m in METRICS:
        if a[m]['status']=='metric_unavailable' and b[m]['status'] in ('metric_unavailable','insufficient_calibration_profiles'): continue
        if any(a[m].get(k)!=b[m].get(k) for k in keys): raise ValueError('Frozen calibration region changed unexpectedly')


class Registry:
    """SQLite local research registry. API append-only; not tamper-proof or production auth."""
    def __init__(self,path):
        self.db=sqlite3.connect(path,timeout=15,isolation_level=None)
        self.db.execute('PRAGMA foreign_keys=ON')
        self.db.executescript('''CREATE TABLE IF NOT EXISTS releases (id TEXT PRIMARY KEY, parent TEXT REFERENCES releases(id), body TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS assignments (id TEXT PRIMARY KEY, release TEXT NOT NULL REFERENCES releases(id), rater TEXT NOT NULL, body TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS evaluations (id TEXT PRIMARY KEY, release TEXT NOT NULL REFERENCES releases(id), rater TEXT NOT NULL, body TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS exposures (rater TEXT NOT NULL, recording TEXT NOT NULL, purpose TEXT NOT NULL, event TEXT NOT NULL, PRIMARY KEY(rater,recording,purpose,event));
          CREATE TABLE IF NOT EXISTS used_assessments (id TEXT PRIMARY KEY, content_hash TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS used_recordings (id TEXT PRIMARY KEY, scenario TEXT NOT NULL);
        ''')
    def close(self): self.db.close()
    def get(self,release_id):
        row=self.db.execute('SELECT body FROM releases WHERE id=?',(release_id,)).fetchone()
        if not row: raise ValueError('Unknown release')
        x=json.loads(row[0]); verify_release(x)
        if x['release_id']!=release_id: raise ValueError('Stored release identity mismatch')
        return x
    def _identities(self,rows):
        aa=defaultdict(list)
        for r in rows:
            aid=r.get('assessment_id'); rec=r['recording_id']; sc=r['scenario_id']
            if not aid: raise ValueError('Assessment ID required')
            aa[aid].append(r)
            prev=self.db.execute('SELECT scenario FROM used_recordings WHERE id=?',(rec,)).fetchone()
            if prev and prev[0]!=sc: raise ValueError('Recording ID reused for a different scenario')
            self.db.execute('INSERT OR IGNORE INTO used_recordings VALUES (?,?)',(rec,sc))
        for aid,rr in aa.items():
            h=digest(canonical_rows(rr)); old=self.db.execute('SELECT content_hash FROM used_assessments WHERE id=?',(aid,)).fetchone()
            if old and old[0]!=h: raise ValueError('Assessment ID reused with changed data; preserve originals, assign a new ID to a reviewed revision')
            self.db.execute('INSERT OR IGNORE INTO used_assessments VALUES (?,?)',(aid,h))
    def _exposed(self,rid,recordings,purposes):
        return any(rec in recordings and purpose in purposes for rec,purpose in self.db.execute('SELECT recording,purpose FROM exposures WHERE rater=?',(rid,)))
    def _add_exposures(self,rows,purpose,event):
        for rid,rec in {(r['rater_id'],r['recording_id']) for r in rows}:
            self.db.execute('INSERT INTO exposures VALUES (?,?,?,?)',(rid,rec,purpose,event))
    def release(self,dev,bank,source,view,plan,roster,approval,*,parent=None,change='initial'):
        self.db.execute('BEGIN IMMEDIATE')
        try:
            if change not in ('initial','append_calibration','new_protocol') or (parent is None)!=(change=='initial'):
                raise ValueError('Explicit initial, append_calibration or new_protocol with parent required')
            if parent is None and self.db.execute('SELECT count(*) FROM releases').fetchone()[0]: raise ValueError('Registry already initialized; append or create an explicit new protocol')
            x=build_release(dev,bank,source,view,plan,roster,approval,parent,change)
            old=self.get(parent) if parent else None
            for body, in self.db.execute('SELECT body FROM releases'):
                previous=json.loads(body)['source']
                if previous['codebook_version']==source['codebook_version'] and compare_inventories(previous,source)['requires_new_codebook_version']:
                    raise ValueError('Changed scoring semantics require a new codebook version; do not reuse an old version label')
            newcal=set(x['scope']['calibration_ids']); inherited=set()
            if old:
                if old['source']['demo_only']!=x['source']['demo_only']: raise ValueError('Do not mix demo and actual releases')
                if change=='append_calibration':
                    for body, in self.db.execute('SELECT body FROM releases WHERE parent=?',(parent,)):
                        if json.loads(body)['change']=='append_calibration': raise ValueError('Append to the latest approved calibration release, not a historical branch')
                    if old['engine_sha256']!=x['engine_sha256'] or old['runtime']!=x['runtime']: raise ValueError('Engine/runtime changed; create a reviewed new protocol instead')
                    if old['plan']!=x['plan'] or old['reference_sha256']!=x['reference_sha256'] or old['scope']['recordings']!=x['scope']['recordings']: raise ValueError('Append cannot change plan, reference or recording bank')
                    inherited=set(old['scope']['calibration_ids'])
                    if not inherited<newcal: raise ValueError('Append must add at least one new calibration rater, without removals')
                    if digest(role_rows([r for r in bank if r['rater_id'] in inherited],{'calibration'}))!=old['calibration_sha256']: raise ValueError('Existing calibration assessments cannot be changed')
                    if [r for r in x['roster'] if r['rater_id'] in inherited]!=old['roster']: raise ValueError('Existing calibration approvals cannot be rewritten')
                elif old['plan']==x['plan'] and old['reference_sha256']==x['reference_sha256']:
                    raise ValueError('Use append or document a genuinely new plan/reference; do not refresh the same protocol')
            # Disallow calibration/evaluation test-bank exposure, even across changed rubric versions.
            for rid in newcal-inherited:
                if self._exposed(rid,set(x['scope']['recordings']),{'candidate','assigned','calibration','reference','development'}):
                    raise ValueError('New calibration rater has prior exposure to this recording bank; collect fresh independent recordings')
            self._identities(x['bank_rows']+(x['development_rows'] or []))
            self.db.execute('INSERT INTO releases VALUES (?,?,?)',(x['release_id'],parent,json.dumps(x,allow_nan=False)))
            for purpose,rr in [('reference',role_rows(bank,{'experienced','reference'})),('calibration',role_rows([r for r in bank if r['rater_id'] not in inherited],{'calibration'})),('development',dev or [])]:
                self._add_exposures(rr,purpose,x['release_id'])
            self.db.commit(); return x
        except Exception:
            self.db.rollback(); raise
    def assign(self,release_id,rater_id,approval):
        """Bind to a release before receiving candidate scores; retain exposure reservation."""
        self.db.execute('BEGIN IMMEDIATE')
        try:
            x=self.get(release_id); recordings=set(x['scope']['recordings'])
            if x['engine_sha256']!=engine_fingerprint() or x['runtime']!={'python':sys.version.split()[0],'numpy':np.__version__}: raise ValueError('Engine/runtime differs from frozen release')
            if not isinstance(rater_id,str) or not rater_id.strip() or not isinstance(approval,str) or not approval.strip(): raise ValueError('Rater ID and assignment approval required')
            if rater_id in ids(x['bank_rows']) or rater_id in ids(x['development_rows'] or []): raise ValueError('Candidate overlaps reference/calibration/development roles')
            if self._exposed(rater_id,recordings,{'candidate','assigned','calibration','reference','development'}): raise ValueError('Prior recorded exposure or assignment; use a fresh independent bank')
            for body, in self.db.execute('SELECT body FROM releases WHERE parent=?',(release_id,)):
                if json.loads(body)['change']=='append_calibration': raise ValueError('Release has been superseded by an appended calibration release; assign to the approved newer release')
            a={'schema':'model2_assignment_v6','release_id':release_id,'rater_id':rater_id,'approval_reference':approval,'created_utc':now(),'recordings':sorted(recordings)}
            a['assignment_id']=digest(a)
            self.db.execute('INSERT INTO assignments VALUES (?,?,?,?)',(a['assignment_id'],release_id,rater_id,json.dumps(a,allow_nan=False)))
            self._add_exposures([{'rater_id':rater_id,'recording_id':rec} for rec in recordings],'assigned',a['assignment_id'])
            self.db.commit(); return a
        except Exception:
            self.db.rollback(); raise
    def evaluate(self,assignment_id,candidate):
        self.db.execute('BEGIN IMMEDIATE')
        try:
            ar=self.db.execute('SELECT body FROM assignments WHERE id=?',(assignment_id,)).fetchone()
            if not ar: raise ValueError('Assign the candidate to a release before submitting scores')
            a=json.loads(ar[0])
            if digest({k:v for k,v in a.items() if k!='assignment_id'})!=assignment_id: raise ValueError('Assignment integrity mismatch')
            release_id=a['release_id']; x=self.get(release_id); validate_typed_rows(candidate); candidate=canonical_rows(candidate)
            if x['engine_sha256']!=engine_fingerprint() or x['runtime']!={'python':sys.version.split()[0],'numpy':np.__version__}: raise ValueError('Engine/runtime differs from frozen release; restore archived engine/runtime or use reviewed new protocol')
            if not candidate or any(r.get('rater_role')!='new' for r in candidate) or len(ids(candidate))!=1: raise ValueError('Submit exactly one independent new-facilitator profile')
            rid=next(iter(ids(candidate))); recordings=set(x['scope']['recordings'])
            if not rid or recs(candidate)!=recordings: raise ValueError('Candidate must cover the exact frozen recording bank')
            if rid in ids(x['bank_rows']) or rid in ids(x['development_rows'] or []): raise ValueError('Candidate overlaps reference/calibration/development roles')
            if rid!=a['rater_id']: raise ValueError('Candidate ID does not match the frozen assignment')
            if self._exposed(rid,recordings,{'candidate','calibration','reference','development'}): raise ValueError('Prior recorded exposure; use a fresh independent bank for a retest')
            p=x['plan']; self._identities(candidate)
            r=report(x['development_rows'],x['bank_rows']+candidate,x['source'],x['view'],p['coverage'],p['shrinkage'],p['floor'],p['review_policy'],p)
            compare_regions(r['v5_regions'],x['regions'])
            if x['calibration_profiles']:
                current=[{'rater_id':s['rater_id'],'metrics':s['v5_metrics']} for s in r['rater_summaries'] if s['role']=='calibration']
                if current!=x['calibration_profiles']: raise ValueError('Frozen calibration scores changed')
            s=next(s for s in r['rater_summaries'] if s['role']=='new')
            result={'schema':'model2_evaluation_v6','release_id':release_id,'assignment_id':assignment_id,'created_utc':now(),'rater_id':rid,'candidate_sha256':digest(candidate),'candidate_rows':candidate,'frozen_regions':x['regions'],'summary':s,'by_recording':[{**{k:v for k,v in v.items() if k!='targets'},'targets':[t for t in v['targets'] if t['rater_id']==rid]} for v in r['by_recording']],'decision':'human_review_required','notes':['Statistical typicality is not certification. Prior exposure checks cover only data registered here. No automatic promotion.']}
            result['evaluation_id']=digest(result)
            self.db.execute('INSERT INTO evaluations VALUES (?,?,?,?)',(result['evaluation_id'],release_id,rid,json.dumps(result,allow_nan=False)))
            self._add_exposures(candidate,'candidate',result['evaluation_id']); self.db.commit(); return result
        except Exception:
            self.db.rollback(); raise


def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('database'); sub=p.add_subparsers(dest='cmd',required=True)
    a=sub.add_parser('release')
    for k in ('development','bank','source','view','plan','roster','output'): a.add_argument(k)
    a.add_argument('--approval',required=True); a.add_argument('--parent'); a.add_argument('--change',default='initial',choices=['initial','append_calibration','new_protocol']); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('assign'); a.add_argument('release_id'); a.add_argument('rater_id'); a.add_argument('output'); a.add_argument('--approval',required=True); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('evaluate'); a.add_argument('assignment_id'); a.add_argument('candidate'); a.add_argument('output'); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('inspect'); a.add_argument('release_id'); a.add_argument('output'); a.add_argument('--demo',action='store_true')
    args=p.parse_args(); registry=Registry(args.database)
    try:
        if args.cmd=='release':
            src=load(args.source)
            if src['demo_only'] and not args.demo: raise ValueError('Use --demo for illustrative catalogue')
            out=registry.release(None if args.development=='-' else read_rows(args.development),read_rows(args.bank),src,load(args.view),load(args.plan),load(args.roster),args.approval,parent=args.parent,change=args.change)
            # Do not export underlying recordings/ratings by default.
            out={k:v for k,v in out.items() if k not in ('bank_rows','development_rows','source','view','roster','reference_panel_diagnostics')}
        elif args.cmd=='evaluate':
            ar=registry.db.execute('SELECT release FROM assignments WHERE id=?',(args.assignment_id,)).fetchone()
            if not ar: raise ValueError('Unknown assignment')
            if registry.get(ar[0])['source']['demo_only'] and not args.demo: raise ValueError('Use --demo for illustrative catalogue')
            out=registry.evaluate(args.assignment_id,read_rows(args.candidate))
        else:
            x=registry.get(args.release_id)
            if x['source']['demo_only'] and not args.demo: raise ValueError('Use --demo for illustrative catalogue')
            out=registry.assign(args.release_id,args.rater_id,args.approval) if args.cmd=='assign' else {k:v for k,v in x.items() if k not in ('bank_rows','development_rows','source','view','roster','reference_panel_diagnostics')}
        save(args.output,out)
    except (ValueError,KeyError,TypeError,OSError,sqlite3.Error) as e: p.exit(2,f'Input error: {e}\n')
    finally: registry.close()

if __name__=='__main__': main()

"""Local statistical workflow: prepare, freeze, release, assign, evaluate, report.
No web application, external API, automatic certification or automatic signal selection.
"""
import argparse, csv, json, math
from collections import defaultdict, Counter
from pathlib import Path
from catalogue import digest, verify_manifest, compare_inventories
from model2 import read_rows, score
from pipeline_v4 import full_manifest, variant, project, development_sweep
from pipeline_v5 import build_plan
from diagnostics import development_report
from lifecycle_v6 import Registry, verify_release, engine_fingerprint
from bootstrap_v7 import diagnose, verify_evaluation
from panel_v5 import pair_agreement
from run_v3 import load, save


def prepare(cat, inventory_policy, selection, dev=None, *, demo=False, coverage=.95, shrinkage=.5, floor=.01, review_policy=None):
    """Compile one complete inventory and one explicitly selected view. No candidate data."""
    src=full_manifest(cat,inventory_policy,demo)
    view=variant(cat,src,**selection)
    if dev is not None:
        projected=project(dev,src,view)
        diagnostics={'all_signals':development_report(dev,src),'selected_signals':development_report(projected,view)}
    else:
        diagnostics={'status':'awaiting_development_observations'}
    plan, geometry=build_plan(dev,src,view,coverage,shrinkage,floor,review_policy)
    return {'schema':'model2_preparation_v8','demo_only':demo,'source':src,'view':view,'plan':plan,'geometry':geometry,'diagnostics':diagnostics,
            'notes':['Selected view is explicit; no automatic VIF-based deletion.','No certification outcomes used in preparation.','Real signal approval and practical tolerances are human responsibilities.']}


def preflight(rows, source, view):
    """Non-certifying audit: missing rows, unresolved items and opportunity counts by role."""
    verify_manifest(source); verify_manifest(view)
    if view.get('source_manifest_sha256')!=source['manifest_sha256']:
        raise ValueError('Incompatible source and view')
    assessments=score(rows,source['config']); issues=[]; opportunities=defaultdict(Counter); identities=defaultdict(set)
    selected=set(view['signals']); version=source['codebook_version']
    for a in assessments:
        identity={k:a[k] for k in ('recording_id','scenario_id','assessment_id','rater_id','rater_role')}
        if a['rater_id']: identities[a['rater_id']].add(a['rater_role'])
        for k in ('missing_items','pending_items'):
            if a[k]: issues.append({**identity,'type':k,'items':a[k],'selected_items':[i for i in a[k] if i in selected]})
        if not a['assessment_id'] or not a['rater_id'] or a['rater_role'] not in ('experienced','reference','calibration','new'):
            issues.append({**identity,'type':'missing_or_invalid_rater_metadata'})
        for i in a['items']:
            key=(a['scenario_id'],a['rater_role'] or 'unidentified',i['item_id']); opportunities[key]['rows']+=1
            opportunities[key]['uncertain' if i['uncertain'] else 'not_applicable' if i['value'] is None else 'observed']+=1
            expected='reviewed' if a['rater_role']=='reference' else 'facilitator'
            if a['rater_role'] in ('experienced','reference','calibration','new') and i['source']!=expected:
                issues.append({**identity,'type':'source_role_mismatch','items':[i['item_id']]})
        if all(i['value'] is None or i['uncertain'] for i in a['items'] if i['item_id'] in selected):
            issues.append({**identity,'type':'no_resolved_applicable_selected_items'})
    for rid,roles in identities.items():
        if len(roles)>1: issues.append({'rater_id':rid,'type':'mixed_rater_roles','roles':sorted(roles)})
    return {'schema':'model2_preflight_v8','demo_only':source['demo_only'],'source_sha256':source['manifest_sha256'],'view_sha256':view['manifest_sha256'],'n_assessments':len(assessments),'n_recordings':len({a['recording_id'] for a in assessments}), 'n_rows':len(rows),'issues':issues,
            'opportunities':[{'scenario_id':sc,'role':role,'item_id':sid,'selected':sid in selected,**{k:v[k] for k in ('rows','observed','not_applicable','uncertain')}} for (sc,role,sid),v in sorted(opportunities.items())],
            'status':'issues_require_review' if issues else 'basic_checks_clear','note':'Basic checks only. Release/evaluation still enforce identical bank, resolved applicability, roster and independence requirements.'}


def review_report(e,release,*,draws=5000,seed=20261214,blocks=None):
    """A compact staff research report; no changes to original assessment or release."""
    verify_evaluation(e,release)
    boot=diagnose(e,release,draws,seed,blocks)
    by=defaultdict(list); scenarios=defaultdict(list); rows=[]
    for v in e['by_recording']:
        t=v['targets'][0]; sc=v['scenario_id']; rec=v['recording_id']; scenarios[sc].append(t)
        for i in t['items']:
            row={'recording_id':rec,'scenario_id':sc,'rater_id':e['rater_id'],'item_id':i['item_id'],'category_id':i['category_id'],'signal':i['signal'],'awarded':i['awarded'],'reference':i['benchmark_points'],'max_value':i['max_value'],'difference_pp':i['difference_pp'],'matches_reference':i['matches_reviewed_reference'],'expert_sd_pp':i['expert_sample_sd_pp'],'candidate_evidence':i['new_evidence_turns'],'reference_evidence':i['reviewed_evidence_turns']}
            rows.append(row); by[(sc,i['item_id'])].append(row)
    # Preserve every selected signal even if never applicable; no evidence is not agreement.
    signals=[]
    for sc,ts in sorted(scenarios.items()):
        for sid in sorted(release['view']['signals']):
            items=by[(sc,sid)]; a=[i['awarded']/i['max_value'] for i in items]; b=[i['reference']/i['max_value'] for i in items]
            stat=pair_agreement(a,b)
            if stat and any(i['max_value']!=1 for i in items):
                stat={k:v for k,v in stat.items() if k in ('n','exact_agreement','mean_absolute_difference_pp')}
            signals.append({'scenario_id':sc,'item_id':sid,'category_id':release['view']['signals'][sid]['category_id'],'n_recordings':len(ts),'n_applicable':len(items),'n_not_applicable':len(ts)-len(items),'agreement':stat,'mean_signed_difference_pp':sum(i['difference_pp'] for i in items)/len(items) if items else None,'status':'observed' if items else 'no_opportunity'})
    summary=e['summary']; primary=release['plan']['primary_metric']; region=release['regions'][primary]
    result={'schema':'model2_research_report_v8','classification':'STAFF_ONLY','demo_only':release['source']['demo_only'],'release_id':release['release_id'],'evaluation_id':e['evaluation_id'],'rater_id':e['rater_id'],'codebook_version':release['view']['codebook_version'],'selected_ids':release['view']['selection']['selected_ids'],'primary_metric':primary,'distance_pp':summary['v5_metrics'][primary],'primary_comparison':summary['v5_comparisons'][primary],'primary_region':region,'statistical_status':region['status'],'practical_review':summary['practical_review'],'decision':e['decision'],'summary':summary,'expert_panel_diagnostics':release['reference_panel_diagnostics'],'bootstrap':boot,'signal_summary':signals,'signal_discrepancies':rows,
            'scenario_summary':[{'scenario_id':s,'n_recordings':len(ts),'rms_pp':math.sqrt(sum(t['item_rms_distance_pp']**2 for t in ts)/len(ts)),'equal_category_rms_pp':math.sqrt(sum(t['equal_category_rms_distance_pp']**2 for t in ts)/len(ts)),'mean_signed_deviation_pp':sum(t['signed_deviation_pp'] for t in ts)/len(ts)} for s,ts in sorted(scenarios.items())],
            'notes':['Candidate-versus-reference agreement is descriptive, not independent ground truth.','Binary positive/negative agreement and kappa are withheld when there are no relevant opportunities or denominator is zero.','Alternative metrics are exploratory; primary metric and approved policy remain fixed.','No automatic certification.']}
    result['report_sha256']=digest(result)
    return result


def write_reports(report,out):
    out=Path(out); out.mkdir(parents=True,exist_ok=True)
    save(out/'research_report_STAFF_ONLY.json',report)
    for name,data in [('signal_discrepancies',report['signal_discrepancies']),('signal_summary',report['signal_summary']),('scenario_summary',report['scenario_summary'])]:
        if not data: continue
        cols=list(dict.fromkeys(k for r in data for k in r))
        with (out/f'{name}.csv').open('w',newline='',encoding='utf-8') as f:
            w=csv.DictWriter(f,fieldnames=cols); w.writeheader(); w.writerows([{k:json.dumps(v,allow_nan=False) if isinstance(v,(dict,list)) else v for k,v in r.items()} for r in data])


def ensure_demo(src,demo):
    if src['demo_only'] and not demo: raise ValueError('Illustrative inputs require explicit --demo')


def main():
    p=argparse.ArgumentParser(description=__doc__); sub=p.add_subparsers(dest='cmd',required=True)
    a=sub.add_parser('prepare'); a.add_argument('catalogue'); a.add_argument('inventory'); a.add_argument('selection'); a.add_argument('out'); a.add_argument('--development'); a.add_argument('--review-policy'); a.add_argument('--coverage',type=float,default=.95); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('preflight'); a.add_argument('rows'); a.add_argument('prepared'); a.add_argument('out'); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('release'); a.add_argument('database'); a.add_argument('prepared'); a.add_argument('bank'); a.add_argument('roster'); a.add_argument('out'); a.add_argument('--development'); a.add_argument('--approval',required=True); a.add_argument('--parent'); a.add_argument('--change',choices=['initial','append_calibration','new_protocol'],default='initial'); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('assign'); a.add_argument('database'); a.add_argument('release_id'); a.add_argument('rater_id'); a.add_argument('out'); a.add_argument('--approval',required=True); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('evaluate'); a.add_argument('database'); a.add_argument('assignment_id'); a.add_argument('candidate'); a.add_argument('out'); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('report'); a.add_argument('database'); a.add_argument('evaluation_id'); a.add_argument('outdir'); a.add_argument('--blocks'); a.add_argument('--draws',type=int,default=5000); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('sweep'); a.add_argument('catalogue'); a.add_argument('inventory'); a.add_argument('development'); a.add_argument('policies'); a.add_argument('out'); a.add_argument('--demo',action='store_true')
    a=sub.add_parser('diff'); a.add_argument('old_source'); a.add_argument('new_source'); a.add_argument('out'); a.add_argument('--demo',action='store_true')
    args=p.parse_args()
    try:
        if args.cmd=='diff':
            old,new=load(args.old_source),load(args.new_source); ensure_demo(old,args.demo); ensure_demo(new,args.demo); save(args.out,compare_inventories(old,new)); return
        if args.cmd=='prepare':
            x=prepare(load(args.catalogue),load(args.inventory),load(args.selection),read_rows(args.development) if args.development else None,demo=args.demo,coverage=args.coverage,review_policy=load(args.review_policy) if args.review_policy else None); save(args.out,x); return
        if args.cmd=='sweep':
            cat=load(args.catalogue); src=full_manifest(cat,load(args.inventory),args.demo); save(args.out,development_sweep(read_rows(args.development),cat,src,load(args.policies))); return
        if args.cmd=='preflight':
            x=load(args.prepared); ensure_demo(x['source'],args.demo); save(args.out,preflight(read_rows(args.rows),x['source'],x['view'])); return
        reg=Registry(args.database)
        try:
            if args.cmd=='release':
                x=load(args.prepared); ensure_demo(x['source'],args.demo); r=reg.release(read_rows(args.development) if args.development else None,read_rows(args.bank),x['source'],x['view'],x['plan'],load(args.roster),args.approval,parent=args.parent,change=args.change); save(args.out,{'release_id':r['release_id'],'scope':r['scope'],'regions':r['regions'],'calibration_stability':r['calibration_stability']})
            elif args.cmd=='assign':
                ensure_demo(reg.get(args.release_id)['source'],args.demo); save(args.out,reg.assign(args.release_id,args.rater_id,args.approval))
            elif args.cmd=='evaluate':
                a=reg.db.execute('SELECT release FROM assignments WHERE id=?',(args.assignment_id,)).fetchone()
                if not a: raise ValueError('Unknown assignment')
                ensure_demo(reg.get(a[0])['source'],args.demo); e=reg.evaluate(args.assignment_id,read_rows(args.candidate)); save(args.out,e)
            elif args.cmd=='report':
                row=reg.db.execute('SELECT body FROM evaluations WHERE id=?',(args.evaluation_id,)).fetchone()
                if not row: raise ValueError('Unknown evaluation')
                e=json.loads(row[0]); r=reg.get(e['release_id']); ensure_demo(r['source'],args.demo); write_reports(review_report(e,r,draws=args.draws,blocks=load(args.blocks) if args.blocks else None),args.outdir)
        finally: reg.close()
    except (ValueError,TypeError,KeyError,OSError) as exc: p.exit(2,f'Input error: {exc}\n')

if __name__=='__main__': main()

"""Freeze a reviewed (or explicitly illustrative) signal catalogue into a versioned scoring manifest."""
import hashlib,json,math
from collections import Counter

def digest(obj):
    return hashlib.sha256(json.dumps(obj,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode()).hexdigest()

def positive_int(v, label):
    if isinstance(v,bool) or not isinstance(v,int) or v<=0: raise ValueError(f'{label}: positive integer required')
    return v

def compile_catalogue(cat, *, version, scenarios, max_points, cap=None, per_category_cap=None, minimum_per_category=1, mandatory=(), excluded=(), demo=False, scenario_max_points=None):
    if cat.get('output_type')!='communication_signal_catalogue': raise ValueError('Wrong catalogue type')
    if not demo and cat.get('review_status')!='approved': raise ValueError('Catalogue not approved; use demo mode only for illustrative work')
    if not isinstance(version,str) or not version.strip() or not scenarios or len(set(scenarios))!=len(scenarios) or any(not isinstance(s,str) or not s.strip() for s in scenarios): raise ValueError('Unique nonblank scenarios and codebook version required')
    if cap is not None: positive_int(cap,'cap')
    if per_category_cap is not None: positive_int(per_category_cap,'per_category_cap')
    if isinstance(minimum_per_category,bool) or not isinstance(minimum_per_category,int) or minimum_per_category<0: raise ValueError('minimum_per_category must be nonnegative integer')
    if per_category_cap is not None and minimum_per_category>per_category_cap: raise ValueError('Category floor exceeds category cap')
    categories={}; signals={}
    for c in cat['categories']:
        cid=c['category_id']; name=c['category']
        if not isinstance(cid,str) or not cid.strip() or cid in categories or not isinstance(name,str) or not name.strip(): raise ValueError('Invalid/duplicate category')
        categories[cid]=name
        ranks=set()
        for s in c['signals']:
            sid=s['signal_id']; importance=s['importance_score']; rank=positive_int(s['rank'],'rank')
            if not isinstance(sid,str) or not sid.strip() or sid in signals or not isinstance(s['signal'],str) or not s['signal'].strip(): raise ValueError('Invalid/duplicate signal')
            if isinstance(importance,bool) or not isinstance(importance,(int,float)) or not math.isfinite(importance) or not 1<=importance<=5: raise ValueError('Importance must be in [1,5]')
            if rank in ranks: raise ValueError('Duplicate within-category rank; resolve before compiling')
            ranks.add(rank); signals[sid]={**s,'category_id':cid,'category':name}
        if not ranks: raise ValueError('Empty category')
    if not signals: raise ValueError('Empty catalogue')
    mandatory=set(mandatory); excluded=set(excluded)
    if (mandatory|excluded)-signals.keys() or mandatory&excluded: raise ValueError('Unknown or conflicting mandatory/excluded IDs')
    if set(max_points)-signals.keys(): raise ValueError('Unknown maxima IDs')
    for sid,m in max_points.items(): positive_int(m,f'{sid} max points')
    order=lambda sid:(-signals[sid]['importance_score'],sid)
    eligible=sorted(set(signals)-excluded,key=order); chosen=set(mandatory)
    counts=Counter(signals[s]['category_id'] for s in chosen)
    if per_category_cap is not None and any(n>per_category_cap for n in counts.values()): raise ValueError('Mandatory signals exceed category cap')
    for cid in categories:
        pool=[s for s in eligible if signals[s]['category_id']==cid and s not in chosen]
        need=max(0,minimum_per_category-counts[cid])
        if len(pool)<need: raise ValueError(f'{cid}: cannot satisfy category minimum')
        chosen.update(pool[:need]); counts[cid]+=need
    if cap is not None and len(chosen)>cap: raise ValueError('Cap too small to preserve mandatory signals/category minima')
    for sid in eligible:
        if cap is not None and len(chosen)>=cap: break
        cid=signals[sid]['category_id']
        if sid not in chosen and (per_category_cap is None or counts[cid]<per_category_cap): chosen.add(sid); counts[cid]+=1
    if not chosen: raise ValueError('No signals selected')
    if not chosen<=max_points.keys(): raise ValueError('Explicit point maxima required for each selected signal; importance is not a point maximum')
    scenario_max_points = scenario_max_points or {}
    if not isinstance(scenario_max_points,dict) or set(scenario_max_points)-set(scenarios): raise ValueError('Unknown scenario maxima override')
    for sc,overrides in scenario_max_points.items():
        if not isinstance(overrides,dict) or set(overrides)-signals.keys(): raise ValueError('Unknown signal in scenario maxima')
        for sid,m in overrides.items(): positive_int(m,f'{sc}/{sid} max points')
    selected=sorted(chosen,key=order); unselected=[s for s in eligible if s not in chosen]
    ties=[{'selected':a,'not_selected':b,'importance':signals[a]['importance_score']} for a in selected for b in unselected if signals[a]['importance_score']==signals[b]['importance_score']]
    config={'aggregation':'equal_items','discrete':True,'expected_items':{version:{s:selected for s in scenarios}},'max_values':{version:{s:{i:scenario_max_points.get(s,{}).get(i,max_points[i]) for i in selected} for s in scenarios}},'competency_map':{version:{i:signals[i]['category_id'] for i in selected}}}
    manifest={'manifest_type':'model2_rubric_manifest','codebook_version':version,'catalogue_version':cat['version'],'catalogue_sha256':digest(cat),'catalogue_review_status':cat.get('review_status'),'data_status':cat.get('data_status'),'demo_only':bool(demo),'selection':{'cap':cap,'per_category_cap':per_category_cap,'minimum_per_category':minimum_per_category,'mandatory':sorted(mandatory),'excluded':sorted(excluded),'tie_break':'signal_id ascending; ties require review','ties_across_selection':ties,'selected_ids':selected,'not_selected_ids':sorted(set(signals)-chosen)},'categories':categories,'signals':{i:signals[i] for i in selected},'config':config,'notes':['Importance used only to select signals, not to weight the score or distance.','Point maxima and category/selection rules require approval.','All selected items expected for each listed scenario; explicit N/A permitted subject to review.']}
    manifest['manifest_sha256']=digest(manifest)
    return manifest

def verify_manifest(m):
    if m.get('manifest_type')!='model2_rubric_manifest': raise ValueError('Wrong manifest type')
    if digest({k:v for k,v in m.items() if k!='manifest_sha256'})!=m.get('manifest_sha256'): raise ValueError('Manifest hash mismatch; compile a new version rather than editing in place')
    return m['config']


def scoring_semantics(manifest):
    """Ignore importance/rank and version labels; retain item meaning and point scales."""
    cfg=verify_manifest(manifest); version=manifest['codebook_version']
    return {'signals':{sid:{'category_id':s['category_id'],'signal':s['signal']} for sid,s in manifest['signals'].items()},
            'max_values':cfg['max_values'][version], 'expected_items':{sc:sorted(ids) for sc,ids in cfg['expected_items'][version].items()},
            'discrete':cfg['discrete'],'aggregation':cfg['aggregation']}


def compare_inventories(old,new):
    a,b=scoring_semantics(old),scoring_semantics(new)
    x,y=set(a['signals']),set(b['signals']); common=x&y
    scenarios=set(a['max_values'])&set(b['max_values'])
    changed=[sid for sid in sorted(common) if a['signals'][sid]!=b['signals'][sid]]
    maxima=[{'scenario_id':sc,'item_id':sid,'old':a['max_values'][sc].get(sid),'new':b['max_values'][sc].get(sid)} for sc in sorted(scenarios) for sid in sorted(common) if a['max_values'][sc].get(sid)!=b['max_values'][sc].get(sid)]
    semantic_change=a!=b
    return {'old_version':old['codebook_version'],'new_version':new['codebook_version'],'added_signals':sorted(y-x),'removed_signals':sorted(x-y),'changed_definitions_or_categories':changed,'changed_maxima':maxima,'added_scenarios':sorted(set(b['max_values'])-set(a['max_values'])),'removed_scenarios':sorted(set(a['max_values'])-set(b['max_values'])),'importance_or_rank_changes':[sid for sid in sorted(common) if any(old['signals'][sid][k]!=new['signals'][sid][k] for k in ('importance_score','rank'))],'scoring_semantics_changed':semantic_change,'requires_new_codebook_version':semantic_change and old['codebook_version']==new['codebook_version'],'note':'No automatic historical re-scoring or migration. If semantics change, review which old evidence is compatible and collect/recode missing or changed observations; freeze a new plan and recalibrate.'}

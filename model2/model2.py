"""Configurable rubric scorer and descriptive facilitator comparison, v0.2.
Python 3.10+, standard library only. No fitted ML model or automatic certification decision.
"""
import argparse
import csv
import json
import math
import statistics
from numbers import Real
from collections import defaultdict
from pathlib import Path

REQUIRED = ('recording_id','scenario_id','item_id','value','max_value','evidence_turns',
            'source','uncertain','model1_run','codebook_version')

def number(s, label):
    try:
        n = float(s)
    except (ValueError, TypeError):
        raise ValueError(f'{label}: expected a number, got {s!r}') from None
    if not math.isfinite(n):
        raise ValueError(f'{label}: number must be finite')
    return n

def read_rows(path):
    with open(path, newline='', encoding='utf-8-sig') as f:
        reader = csv.DictReader(f)
        if reader.fieldnames and len(set(reader.fieldnames)) != len(reader.fieldnames):
            raise ValueError('Duplicate CSV column names')
        if not reader.fieldnames or not set(REQUIRED) <= set(reader.fieldnames):
            raise ValueError(f'Missing columns: {sorted(set(REQUIRED)-set(reader.fieldnames or []))}')
        rows = []
        for line, row in enumerate(reader, 2):
            if None in row or any(v is None for v in row.values()):
                raise ValueError(f'Line {line}: malformed CSV row')
            row = {k: (v.strip() if isinstance(v,str) else v) for k,v in row.items()}
            for k in ('recording_id','scenario_id','item_id','codebook_version'):
                if not row[k]:
                    raise ValueError(f'Line {line}: {k} is required')
            if row['source'] not in ('model1','facilitator','reviewed') or row['uncertain'] not in ('0','1'):
                raise ValueError(f'Line {line}: invalid source or uncertain flag')
            maximum = number(row['max_value'], f'Line {line} max_value')
            value = None if row['value']=='' else number(row['value'], f'Line {line} value')
            if maximum <= 0 or (value is not None and not 0 <= value <= maximum):
                raise ValueError(f'Line {line}: require max_value > 0 and 0 <= value <= max_value')
            row.update(value=value, max_value=maximum, uncertain=row['uncertain']=='1')
            rows.append(row)
    if not rows:
        raise ValueError('No assessment rows')
    return rows

def pct(a,b):
    return 100*a/b if b else None

def validate_typed_rows(rows):
    """Validate normalized CSV or in-memory data identically before any computation."""
    if not isinstance(rows, (list, tuple)) or not rows:
        raise ValueError('Nonempty normalized assessment rows required')
    for idx, r in enumerate(rows, 1):
        if not isinstance(r, dict) or not set(REQUIRED) <= r.keys():
            raise ValueError(f'Row {idx}: required fields missing')
        for k in ('recording_id','scenario_id','item_id','codebook_version'):
            if not isinstance(r[k],str) or not r[k].strip() or r[k]!=r[k].strip():
                raise ValueError(f'Row {idx}: invalid {k}')
        for k in ('evidence_turns','model1_run','assessment_id','rater_id','rater_role'):
            if k in r and (not isinstance(r[k],str) or r[k]!=r[k].strip()):
                raise ValueError(f'Row {idx}: invalid {k}')
        if r['source'] not in ('model1','facilitator','reviewed') or type(r['uncertain']) is not bool:
            raise ValueError(f'Row {idx}: invalid source or uncertainty flag')
        m,v=r['max_value'],r['value']
        if isinstance(m,bool) or not isinstance(m,Real) or not math.isfinite(m) or m<=0:
            raise ValueError(f'Row {idx}: invalid maximum')
        if v is not None and (isinstance(v,bool) or not isinstance(v,Real) or not math.isfinite(v) or not 0<=v<=m):
            raise ValueError(f'Row {idx}: invalid value')
    return rows


def score(rows, config=None):
    """One resolved row per item per assessment. Config optional; no fixed signal IDs."""
    validate_typed_rows(rows)
    config = config or {}
    policy = config.get('aggregation','raw_points')
    if policy not in ('raw_points','equal_items'):
        raise ValueError('aggregation must be raw_points or equal_items')
    groups = defaultdict(list)
    snapshots = {}
    for r in rows:
        meta = tuple(r.get(k,'') for k in ('assessment_id','rater_id','rater_role'))
        if any(meta) and not all(meta):
            raise ValueError('Supply all three assessment metadata fields or none')
        if all(meta):
            identity = (r['recording_id'],r['scenario_id'],r['codebook_version'],meta[1],meta[2])
            if meta[0] in snapshots and snapshots[meta[0]] != identity:
                raise ValueError('Assessment ID reused across distinct assessments')
            snapshots[meta[0]] = identity
        if config.get('discrete', True) and (not float(r['max_value']).is_integer() or (r['value'] is not None and not float(r['value']).is_integer())):
            raise ValueError('Non-integer points; set discrete=false only for an approved rubric')
        key = tuple(r.get(k,'') for k in ('recording_id','scenario_id','codebook_version','assessment_id','rater_id','rater_role'))
        groups[key].append(r)
    results=[]
    for key, rs in sorted(groups.items()):
        ids=[r['item_id'] for r in rs]
        runs={r['model1_run'] for r in rs if r['source']=='model1'}
        if len(runs)>1:
            raise ValueError(f'{key}: mixed Model 1 runs')
        if len(ids)!=len(set(ids)):
            raise ValueError(f'{key}: duplicate item; select a resolved assessment snapshot, do not combine competing ratings')
        # Optional expected items by scenario/version; absent rows are not N/A.
        expected = config.get('expected_items',{}).get(key[2],{}).get(key[1])
        if config.get('expected_items') and expected is None:
            raise ValueError('Unknown rubric version or scenario')
        missing = sorted(set(expected)-set(ids)) if expected is not None else []
        unexpected = sorted(set(ids)-set(expected)) if expected is not None else []
        maxima = config.get('max_values',{}).get(key[2],{}).get(key[1],{})
        if expected is not None and (not isinstance(expected,list) or len(expected)!=len(set(expected))):
            raise ValueError('Expected item inventory must contain unique IDs')
        if maxima and expected is not None and set(maxima)!=set(expected):
            raise ValueError('Configured maxima must cover the entire expected inventory')
        for r in rs:
            if r['item_id'] in maxima and r['max_value'] != maxima[r['item_id']]:
                raise ValueError(f'{key}: maximum differs from codebook for {r["item_id"]}')
        if unexpected:
            raise ValueError(f'{key}: unexpected items {unexpected}')
        confirmed = [r for r in rs if not r['uncertain'] and r['value'] is not None]
        pending = [r for r in rs if r['uncertain']]
        na = [r for r in rs if not r['uncertain'] and r['value'] is None]
        def metric(items):
            raw=sum(r['value'] for r in items); maximum=sum(r['max_value'] for r in items)
            equal=pct(sum(r['value']/r['max_value'] for r in items),len(items))
            return {'earned_points':raw,'available_points':maximum,'raw_percent':pct(raw,maximum),'equal_item_percent':equal,
                    'selected_percent':pct(raw,maximum) if policy=='raw_points' else equal}
        metrics=metric(confirmed)
        status='pending_review' if pending or missing else ('no_applicable_items' if not confirmed else ('complete' if expected is not None else 'inventory_unverified'))
        result=dict(zip(('recording_id','scenario_id','codebook_version','assessment_id','rater_id','rater_role'),key))
        result.update(aggregation=policy,status=status,completeness_checked=expected is not None,maxima_checked=expected is not None and set(maxima)==set(expected),
            confirmed=metrics,resolved_potential_item_percent=pct(len(confirmed),len(confirmed)+len(pending)+len(missing)),final_percent=metrics['selected_percent'] if status=='complete' else None,
            pending_items=[r['item_id'] for r in pending],not_applicable_items=[r['item_id'] for r in na],missing_items=missing,
            items=rs)
        # Only explicit mappings; no assumptions based on D1 etc.
        mapping=config.get('competency_map',{}).get(key[2],{})
        competencies=defaultdict(list)
        for r in confirmed:
            if r['item_id'] in mapping: competencies[mapping[r['item_id']]].append(r)
        result['competency_confirmed']={k:metric(v) for k,v in sorted(competencies.items())}
        results.append(result)
    return results

from reliability import compare

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('input'); p.add_argument('--config'); p.add_argument('--compare',action='store_true'); p.add_argument('--calibration'); p.add_argument('--coverage',type=float,default=.95); p.add_argument('--output')
    a=p.parse_args()
    try:
        config=json.loads(Path(a.config).read_text()) if a.config else {}
        result=score(read_rows(a.input),config)
        if a.calibration and not a.compare: raise ValueError('--calibration requires --compare')
        if a.compare: result=compare(result,score(read_rows(a.calibration),config) if a.calibration else None,a.coverage)
        txt=json.dumps(result,indent=2,ensure_ascii=False,allow_nan=False)+'\n'
        if a.output: Path(a.output).write_text(txt,encoding='utf-8')
        else: print(txt,end='')
    except (ValueError, OSError, TypeError) as e: p.exit(2,f'Input error: {e}\n')

if __name__=='__main__': main()

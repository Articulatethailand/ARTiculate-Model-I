"""Export reviewable CSVs from a v3 comparison report. No automatic certification."""
import argparse,csv,json
from pathlib import Path

def write(path,rows,fields):
    with path.open('w',newline='',encoding='utf-8') as f:
        w=csv.DictWriter(f,fieldnames=fields,extrasaction='ignore'); w.writeheader();w.writerows(rows)

def export(report,outdir):
    outdir=Path(outdir); outdir.mkdir(parents=True,exist_ok=True)
    items=[]; summaries=[]; categories=[]
    for v in report['by_recording']:
        for t in v['targets']:
            if t['role']!='new':continue
            for i in t['items']:
                items.append({**i,'recording_id':v['recording_id'],'scenario_id':v['scenario_id'],'rater_id':t['rater_id'],'assessment_id':t['assessment_id'],'codebook_version':v['codebook_version'],'demo_only':report['demo_only'],'expert_item_scores':json.dumps(i['expert_item_scores'],ensure_ascii=False)})
    for t in report['rater_summaries']:
        if t['role']!='new':continue
        summaries.append({**t,'codebook_version':report['codebook_version'],'demo_only':report['demo_only'],'joint_radius_pp':report['joint_reference_region']['radius_pp']})
        for c,values in t['categories'].items():categories.append({'rater_id':t['rater_id'],'category_id':c,'codebook_version':report['codebook_version'],'demo_only':report['demo_only'],**values})
    write(outdir/'signal_discrepancies.csv',items,['demo_only','codebook_version','recording_id','scenario_id','rater_id','assessment_id','category_id','item_id','signal','importance_score','awarded','benchmark_points','max_value','difference_points','difference_pp','expert_sample_sd_pp','exact_agreement_with_experts_percent','matches_reviewed_reference','new_evidence_turns','reviewed_evidence_turns','expert_item_scores'])
    write(outdir/'facilitator_summary.csv',summaries,['demo_only','codebook_version','rater_id','n_recordings','mean_total_signed_deviation_pp','total_mae_pp','total_rmse_pp','total_deviation_sd_pp','profile_rms_distance_pp','profile_mae_pp','worst_item_difference_pp','mean_item_agreement_with_experts_percent','mean_reviewed_reference_agreement_percent','joint_radius_pp','within_joint_reference_region','within_mean_total_deviation_interval','decision'])
    write(outdir/'category_discrepancies.csv',categories,['demo_only','codebook_version','rater_id','category_id','n_recordings','rms_distance_pp','mean_signed_difference_pp'])
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('report');p.add_argument('outdir');a=p.parse_args();export(json.loads(Path(a.report).read_text()),a.outdir)

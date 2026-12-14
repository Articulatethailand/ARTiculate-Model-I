import unittest,json,copy
from pathlib import Path
from catalogue import compile_catalogue,verify_manifest
from multidimensional import profile_report,qradius,vector_metrics
from model2 import read_rows

class V3(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cat=json.loads(Path('sample_signal_catalogue.json').read_text()); cls.policy=json.loads(Path('demo_policy.json').read_text()); cls.m=json.loads(Path('demo_manifest.json').read_text()); cls.rows=read_rows('demo_assessments_SYNTHETIC.csv')
    def compile(self,**kwargs): return compile_catalogue(self.cat,**{**self.policy,**kwargs},demo=True)
    def report(self,rows=None,m=None): return profile_report(copy.deepcopy(self.rows if rows is None else rows),m or self.m,allow_demo=True)
    def targets(self,report): return {s['rater_id']:s for s in report['rater_summaries'] if s['role']=='new'}
    def test_selected(self): self.assertEqual(self.m['selection']['selected_ids'],['SIG-010','SIG-001','SIG-007','SIG-011','SIG-004','SIG-005','SIG-002','SIG-008'])
    def test_all(self): self.assertEqual(len(self.compile(cap=None)['signals']),12)
    def test_category_floor(self): self.assertEqual(len({s['category_id'] for s in self.compile(cap=4)['signals'].values()}),4)
    def test_cap_too_small(self):
        with self.assertRaises(ValueError): self.compile(cap=3)
    def test_mandatory_low_importance(self): self.assertIn('SIG-006',self.compile(cap=4,mandatory=['SIG-006'])['signals'])
    def test_per_category_cap(self): self.assertEqual(len(self.compile(cap=12,per_category_cap=1)['signals']),4)
    def test_ties(self): self.assertTrue(self.compile(cap=7)['selection']['ties_across_selection'])
    def test_importance_not_weight(self): self.assertEqual(set(self.m['config']['max_values'][self.m['codebook_version']]['DEMO-SCENARIO'].values()),{1})
    def test_missing_maxima(self):
        with self.assertRaises(ValueError): self.compile(max_points={})
    def test_unapproved(self):
        with self.assertRaises(ValueError): compile_catalogue(self.cat,**self.policy)
    def test_tamper(self):
        m=copy.deepcopy(self.m); m['signals']['SIG-001']['importance_score']=5
        with self.assertRaises(ValueError): verify_manifest(m)
    def test_demo_gate(self):
        with self.assertRaises(ValueError): profile_report(self.rows,self.m)
    def test_same_total(self):
        r=self.targets(self.report()); a,b=r['NEW-GOOD'],r['NEW-SAME-TOTAL']; self.assertEqual(a['total_mae_pp'],0); self.assertEqual(b['total_mae_pp'],0); self.assertEqual(a['profile_rms_distance_pp'],0); self.assertEqual(b['profile_rms_distance_pp'],100); self.assertTrue(a['within_joint_reference_region']); self.assertFalse(b['within_joint_reference_region']); self.assertTrue(b['within_mean_total_deviation_interval'])
    def test_repeated_rater_count(self):
        r=self.report(); self.assertEqual(r['joint_reference_region']['n_independent_calibration_rater_profiles'],20); self.assertEqual(len(r['recordings']),4)
    def test_small_calibration(self):
        r=self.report([x for x in self.rows if x['rater_role']!='calibration' or x['rater_id'] in {'C01','C02','C03'}]); self.assertIsNone(r['joint_reference_region']['radius_pp']); self.assertIsNone(self.targets(r)['NEW-GOOD']['within_joint_reference_region'])
    def test_no_calibration(self): self.assertIsNone(self.report([x for x in self.rows if x['rater_role']!='calibration'])['joint_reference_region']['radius_pp'])
    def test_incomplete_profile(self):
        with self.assertRaises(ValueError): self.report([x for x in self.rows if not(x['rater_id']=='C01' and x['recording_id']=='V01')])
    def test_missing_item(self):
        with self.assertRaises(ValueError): self.report(self.rows[1:])
    def test_opportunity_conflict(self):
        rows=copy.deepcopy(self.rows); rows[0]['value']=None
        with self.assertRaises(ValueError): self.report(rows)
    def test_role_collision(self):
        rows=copy.deepcopy(self.rows)
        for r in rows:
            if r['rater_id']=='C01': r['rater_id']='NEW-GOOD'
        with self.assertRaises(ValueError): self.report(rows)
    def test_panel_change(self):
        rows=copy.deepcopy(self.rows)
        for r in rows:
            if r['rater_id']=='E1' and r['recording_id']=='V01': r['rater_id']='OTHER'
        with self.assertRaises(ValueError): self.report(rows)
    def test_mixed_reference_mode(self):
        with self.assertRaises(ValueError): self.report([x for x in self.rows if not(x['rater_role']=='reference' and x['recording_id']=='V01')])
    def test_quantile(self): self.assertEqual(qradius(list(range(19)),.95),(18,19)); self.assertEqual(qradius(list(range(18)),.95),(None,19))
    def test_distance(self): self.assertAlmostEqual(vector_metrics([100,-100,0,0])['item_rms_distance_pp'],70.710678,places=5); self.assertEqual(vector_metrics([100,-100])['signed_item_mean_pp'],0)
    def test_all_na_one_item(self):
        rows=copy.deepcopy(self.rows)
        for r in rows:
            if r['item_id']=='SIG-010': r['value']=None
        report=self.report(rows); self.assertIn('SIG-010',report['by_recording'][0]['not_applicable_ids']); self.assertEqual(self.targets(report)['NEW-GOOD']['signals'].get('SIG-010'),None)
    def test_pending(self):
        rows=copy.deepcopy(self.rows); rows[0]['uncertain']=True
        with self.assertRaises(ValueError): self.report(rows)
    def test_signal_report(self):
        r=self.report(); x=self.targets(r)['NEW-SAME-TOTAL']; self.assertEqual(len(x['signals']),8); self.assertTrue(all(s['item_mae_pp']==100 for s in x['signals'].values()))
if __name__=='__main__': unittest.main()

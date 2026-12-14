import unittest,copy
import numpy as np
from run_v3 import load
from model2 import read_rows
from catalogue import verify_manifest,digest
from diagnostics import matrix_report,development_report
from pipeline_v4 import variant,project,reliability_report,assert_development_separate,full_manifest,development_sweep

class V4(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cat=load('sample_signal_catalogue.json');cls.src=load('v4_source_manifest.json');cls.dev=read_rows('v4_development_SYNTHETIC.csv');cls.cert=read_rows('v4_certification_SYNTHETIC.csv');cls.view=load('v4_demo_view.json')
        cls.rep=reliability_report(cls.cert,cls.src,cls.view)
    def v(self,**kw): return variant(self.cat,self.src,**kw)
    def test_source_full(self): self.assertEqual(len(self.src['signals']),12)
    def test_source_cannot_be_capped(self):
        with self.assertRaises(ValueError): full_manifest(self.cat,{**load('v4_source_policy.json'),'cap':8},True)
    def test_cap_change_uses_same_rows(self):
        for n in (4,6,8,10,12): self.assertEqual(len(project(self.cert,self.src,self.v(cap=n))),len(self.cert)*n//12)
    def test_cap_hash_changes_version_not_changed(self):
        a,b=self.v(cap=4),self.v(cap=8);self.assertNotEqual(a['manifest_sha256'],b['manifest_sha256']);self.assertEqual(a['codebook_version'],b['codebook_version'])
    def test_new_signal_requires_new_inventory(self):
        cat=copy.deepcopy(self.cat);cat['categories'][0]['signals'][0]['signal']='different definition'
        with self.assertRaises(ValueError): variant(cat,self.src,cap=8)
    def test_maxima_bad_even_if_excluded(self):
        rows=copy.deepcopy(self.cert); rows[11]['max_value']=2
        with self.assertRaises(ValueError): project(rows,self.src,self.v(cap=4))
    def test_missing_excluded_not_silent(self):
        with self.assertRaises(ValueError): project(self.cert[:11]+self.cert[12:],self.src,self.v(cap=4))
    def test_duplicate_excluded_not_silent(self):
        with self.assertRaises(ValueError): project(self.cert+[self.cert[11]],self.src,self.v(cap=4))
    def test_pending_excluded_can_project(self):
        rows=copy.deepcopy(self.cert); rows[11]['uncertain']=True
        self.assertEqual(len(project(rows,self.src,self.v(cap=4))),len(self.cert)//3)
    def test_pending_included_blocks_comparison(self):
        rows=copy.deepcopy(self.cert);rows[0]['uncertain']=True
        with self.assertRaises(ValueError): reliability_report(rows,self.src,self.v(cap=4))
    def test_split_overlap(self):
        with self.assertRaises(ValueError): assert_development_separate(self.cert,self.cert)
    def test_split_ok(self): assert_development_separate(self.dev,self.cert)
    def test_tuning_rater_overlap(self):
        rows=copy.deepcopy(self.dev);rows[0]['rater_id']='C01'
        with self.assertRaises(ValueError): assert_development_separate(rows,self.cert)
    def test_diagnostics_duplicate_constant(self):
        d=development_report(self.dev,self.src)['scenarios']['DEMO-SCENARIO']['signal_values']; v={x['item_id']:x for x in d['vif']}
        self.assertEqual(d['n_rows'],80);self.assertEqual(v['SIG-001']['status'],'perfect_linear_dependence');self.assertEqual(v['SIG-002']['status'],'perfect_linear_dependence');self.assertIsNone(v['SIG-012']['vif']);self.assertTrue(d['complete_case']['rank_deficient'])
    def test_pairwise_na_count(self):
        d=development_report(self.dev,self.src)['scenarios']['DEMO-SCENARIO']['signal_values'];self.assertEqual(next(x for x in d['columns'] if x['item_id']=='SIG-009')['n_missing'],12)
    def test_insufficient_rows(self):
        d=matrix_report([[0,0,1],[1,0,0],[0,1,1]],['a','b','c']);self.assertTrue(all(x['vif'] is None for x in d['vif']))
    def test_independent_columns(self):
        d=matrix_report([[a,b] for a in (0,1) for b in (0,1)]*10,['a','b']);self.assertTrue(all(abs(x['vif']-1)<1e-9 for x in d['vif']))
    def test_dependence_vif_disabled(self):
        d=development_report(self.dev,self.src)['scenarios']['DEMO-SCENARIO']['pooled_signed_errors_DESCRIPTIVE'];self.assertTrue(all(x['vif'] is None for x in d['vif']));self.assertEqual(d['n_rows'],240)
    def test_errors_detected(self):
        d=development_report(self.dev,self.src)['scenarios']['DEMO-SCENARIO']['pooled_signed_errors_DESCRIPTIVE'];p=next(x for x in d['pairs'] if {x['item_a'],x['item_b']}=={'SIG-001','SIG-002'});self.assertAlmostEqual(p['pearson'],1)
    def test_calibration_recomputed(self):
        a=reliability_report(self.cert,self.src,self.v(cap=4));b=reliability_report(self.cert,self.src,self.v(cap=12));self.assertNotEqual(a['calibration_policy_sha256'],b['calibration_policy_sha256']);self.assertNotEqual(a['selected_reference_region']['radius_pp'],b['selected_reference_region']['radius_pp'])
    def test_metric_recomputed(self):
        a=reliability_report(self.cert,self.src,self.v(cap=6));b=reliability_report(self.cert,self.src,self.v(cap=6,metric='equal_categories'));self.assertNotEqual(a['selected_reference_region']['radius_pp'],b['selected_reference_region']['radius_pp']);self.assertNotEqual(a['calibration_policy_sha256'],b['calibration_policy_sha256'])
    def test_same_total_opposite(self):
        r=reliability_report(self.cert,self.src,self.v(cap=12));x=next(x for x in r['rater_summaries'] if x['rater_id']=='NEW-OPPOSITE');self.assertEqual(x['total_mae_pp'],0);self.assertEqual(x['selected_profile_distance_pp'],100);self.assertFalse(x['within_selected_reference_region'])
    def test_small_calibration(self):
        rows=[r for r in self.cert if r['rater_role']!='calibration' or r['rater_id'] in ('C01','C02','C03')];r=reliability_report(rows,self.src,self.view);self.assertIsNone(r['selected_reference_region']['radius_pp'])
    def test_changed_coverage_changes_fingerprint(self):
        r=reliability_report(self.cert,self.src,self.view,.9);self.assertNotEqual(r['calibration_policy_sha256'],self.rep['calibration_policy_sha256'])
    def test_development_sweep_rechecks_vif(self):
        r=development_sweep(self.dev,self.cat,self.src,[{'cap':12},{'cap':8,'excluded':['SIG-002']}]); a,b=r['variants']; self.assertTrue(a['scenarios']['DEMO-SCENARIO']['flagged_vif']); self.assertFalse(b['scenarios']['DEMO-SCENARIO']['flagged_vif']); self.assertNotIn('SIG-002',b['selected_ids'])
    def test_development_sweep_rejects_new_raters(self):
        with self.assertRaises(ValueError): development_sweep(self.cert,self.cat,self.src,[{'cap':8}])
    def test_report_preserves_items(self): self.assertTrue(self.rep['by_recording'][0]['targets'][0]['items'])
if __name__=='__main__':unittest.main()

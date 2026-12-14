import unittest,copy
import numpy as np
from metrics_v5 import fit_second_moment,covariance_distance,fit_geometry
from panel_v5 import crossed,pair_agreement,panel_report
from pipeline_v5 import calibrate,rank_p,report,review_flags,build_plan
from model2 import read_rows
from run_v3 import load
from pipeline_v4 import variant

class V5(unittest.TestCase):
    @classmethod
    def setUpClass(c):
        c.dev=read_rows('v4_development_SYNTHETIC.csv'); c.cert=read_rows('v4_certification_SYNTHETIC.csv'); c.src=load('v4_source_manifest.json'); c.view=load('v4_demo_view.json'); c.rep=report(c.dev,c.cert,c.src,c.view)
    def test_rank_minimum(self):
        self.assertIsNone(calibrate([1]*3,.95)['radius']); self.assertEqual(rank_p([1]*3,2),.25)
    def test_rank_ties(self): self.assertEqual(rank_p([1,1,2],1),1)
    def test_covariance_singular(self):
        f=fit_second_moment([(str(i),str(j),[j%2,j%2,0]) for i in range(3) for j in range(5)],['a','b','c']); self.assertEqual(f['raw_rank'],1); self.assertGreater(f['min_eigenvalue'],0)
        self.assertGreater(covariance_distance([1],['c'],f),0)
    def test_zero_errors(self):
        f=fit_second_moment([(str(i),str(j),[0,0]) for i in range(3) for j in range(5)],['a','b']); self.assertEqual(covariance_distance([0,0],['a','b'],f),0); self.assertTrue(np.isfinite(covariance_distance([1,0],['a','b'],f)))
    def test_metric_reorder(self):
        f=fit_second_moment([(str(i),str(j),[j%2,j%2,0]) for i in range(3) for j in range(5)],['a','b','c']); self.assertAlmostEqual(covariance_distance([1,0],['a','c'],f),covariance_distance([0,1],['c','a'],f))
    def test_withhold(self): self.assertIsNone(fit_second_moment([('a','b',[1])],['x'])['matrix'])
    def test_no_impute(self):
        f=fit_second_moment([(str(i),str(j),[0,np.nan]) for i in range(3) for j in range(5)],['a','b']); self.assertEqual(f['n_complete_rows'],0)
    def test_duplicate(self):
        with self.assertRaises(ValueError): fit_second_moment([('a','b',[1]),('a','b',[1])],['x'])
    def test_crossed_perfect(self):
        g=crossed([[0,0],[50,50],[100,100]],'video','rater'); self.assertAlmostEqual(g['icc_absolute_single_raw'],1); self.assertEqual(g['d_study'][0]['absolute_sem_pp'],0)
    def test_crossed_bias(self):
        g=crossed([[0,20],[40,60],[80,100]],'video','rater'); self.assertAlmostEqual(g['d_study'][0]['relative_g'],1); self.assertLess(g['d_study'][0]['absolute_phi'],1)
    def test_crossed_constant(self): self.assertIsNone(crossed([[1,1],[1,1]],'a','b')['icc_absolute_single_raw'])
    def test_binary(self):
        x=pair_agreement([1,1,0,0],[1,0,1,0]); self.assertEqual(x['positive_agreement'],.5); self.assertEqual(x['cohen_kappa'],0)
    def test_rare(self):
        x=pair_agreement([0]*10,[0]*10); self.assertIsNone(x['cohen_kappa']); self.assertIsNone(x['positive_agreement']); self.assertEqual(x['gwet_ac1'],1)
    def test_report(self):
        self.assertEqual(self.rep['version'],'0.5'); self.assertEqual(self.rep['v5_regions']['rms_pp']['n_calibration_profiles'],20); self.assertEqual(self.rep['v5_regions']['covariance_distance']['status'],'provisional_exchangeability_required')
        self.assertEqual(self.rep['v5_protocol']['primary_metric'],'rms_pp' if self.view['distance_metric']=='equal_items' else 'equal_category_rms_pp')
    def test_disjoint(self):
        with self.assertRaises(ValueError): report(self.cert,self.cert,self.src,self.view)
    def test_cap_refit(self):
        v=variant(load('sample_signal_catalogue.json'),self.src,cap=4); f=fit_geometry(self.dev,self.src,v); self.assertNotEqual(f['geometry_sha256'],self.rep['geometry']['geometry_sha256']); self.assertEqual(len(next(iter(f['scenarios'].values()))['ids']),4)
    def test_review(self):
        s=next(s for s in self.rep['rater_summaries'] if s['role']=='new'); self.assertEqual(s['practical_review']['status'],'not_configured'); x=review_flags(s,[],{'critical_items':{next(iter(self.view['signals'])):0}},self.view); self.assertEqual(x['flags'][0]['status'],'no_applicable_opportunity')
    def test_frozen_plan(self):
        plan,_=build_plan(self.dev,self.src,self.view)
        self.assertEqual(report(self.dev,self.cert,self.src,self.view,expected_plan=plan)['frozen_plan_check'],'matched')
        with self.assertRaises(ValueError): report(self.dev,self.cert,self.src,self.view,coverage=.90,expected_plan=plan)
    def test_no_development(self):
        r=report(None,self.cert,self.src,self.view); self.assertIsNone(r['development_panel_diagnostics']); self.assertEqual(r['v5_regions']['covariance_distance']['status'],'metric_unavailable'); self.assertIsNotNone(r['v5_regions']['rms_pp']['radius'])
    def test_small_panel(self):
        cert=[r for r in self.cert if r['rater_role']!='calibration' or r['rater_id'] in ('C01','C02','C03')]; rep=report(self.dev,cert,self.src,self.view); self.assertIsNone(rep['v5_regions']['rms_pp']['radius']); self.assertEqual(rep['v5_regions']['rms_pp']['minimum_rank_p'],.25)
if __name__=='__main__': unittest.main()

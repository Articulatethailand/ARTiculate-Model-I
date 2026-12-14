import copy, json, tempfile, unittest
from pathlib import Path
from demo_v7 import demo
from bootstrap_v7 import diagnose,band
from lifecycle_v6 import Registry,role_rows
from model2 import read_rows
from pipeline_v5 import build_plan
from pipeline_v4 import variant
from run_v3 import load

class V7(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=tempfile.TemporaryDirectory(); cls.folder=Path(cls.temp.name); cls.b=demo(cls.folder); cls.reg=Registry(cls.folder/'registry_SYNTHETIC.sqlite'); cls.e=json.loads((cls.folder/'evaluation_STAFF_ONLY.json').read_text()); cls.r=cls.reg.get(cls.e['release_id'])
    @classmethod
    def tearDownClass(cls): cls.reg.close(); cls.temp.cleanup()
    def test_exact_5(self):
        s=self.b['expert_panel_sensitivity']; self.assertEqual(s['n_resamples'],3125); self.assertEqual(s['observed_unique_compositions'],126)
    def test_frozen_result(self):
        self.assertEqual(self.b['official_region'],self.r['regions']['rms_pp']); self.assertIsNone(self.b['official_region']['radius']); self.assertAlmostEqual(self.b['official_fixed_reviewed_reference_distance_pp'],self.e['summary']['profile_rms_distance_pp']); self.assertEqual(self.reg.get(self.r['release_id']),self.r)
    def test_seed(self): self.assertEqual(diagnose(self.e,self.r),self.b)
    def test_panel_seed_invariance(self): self.assertEqual(diagnose(self.e,self.r,seed=9)['expert_panel_sensitivity'],self.b['expert_panel_sensitivity'])
    def test_one_block(self):
        b=diagnose(self.e,self.r,blocks={v:'one' for v in self.r['scope']['recordings']}); self.assertIsNone(b['recording_bootstrap']); self.assertIsNone(b['crossed_sensitivity'])
    def test_blocks(self):
        b=diagnose(self.e,self.r,blocks={v:str(i//2) for i,v in enumerate(self.r['scope']['recordings'])}); self.assertEqual(b['n_recording_blocks'],3); self.assertEqual(b['recording_bootstrap']['status'],'exploratory_few_blocks')
    def test_bad_blocks(self):
        with self.assertRaises(ValueError): diagnose(self.e,self.r,blocks={})
    def test_tampered(self):
        e=copy.deepcopy(self.e); e['summary']['profile_rms_distance_pp']=0
        with self.assertRaises(ValueError): diagnose(e,self.r)
    def test_degenerate(self): self.assertTrue(band([4,4,4])['degenerate'])
    def test_four_experts_and_equal_categories(self):
        with tempfile.TemporaryDirectory() as d:
            reg=Registry(Path(d)/'test.sqlite')
            try:
                src=self.r['source']; view=variant(load('sample_signal_catalogue.json'),src,cap=8,metric='equal_categories'); plan,_=build_plan(self.r['development_rows'],src,view); bank=[r for r in self.r['bank_rows'] if r['rater_id']!='PILOT-E5']; x=reg.release(self.r['development_rows'],bank,src,view,plan,[],'demo'); a=reg.assign(x['release_id'],self.e['rater_id'],'demo'); e=reg.evaluate(a['assignment_id'],self.e['candidate_rows']); b=diagnose(e,x); self.assertEqual(b['expert_panel_sensitivity']['n_resamples'],256); self.assertEqual(b['expert_panel_sensitivity']['observed_unique_compositions'],35); self.assertAlmostEqual(b['official_fixed_reviewed_reference_distance_pp'],e['summary']['v5_metrics']['equal_category_rms_pp'])
            finally: reg.close()
if __name__=='__main__': unittest.main()

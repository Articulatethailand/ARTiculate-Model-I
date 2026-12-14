import unittest,json
from copy import deepcopy
from model2 import read_rows,score,compare
from reliability import exploratory_t
class Tests(unittest.TestCase):
 def setUp(self):
  self.rows=read_rows('example_model1.csv'); self.c=json.loads(__import__('pathlib').Path('example_config.json').read_text())
  self.raters=read_rows('example_raters_SYNTHETIC.csv'); self.cal=read_rows('example_calibration_SYNTHETIC.csv')
 def comp(self,cal=None): return compare(score(self.raters,self.c),score(cal,self.c) if cal is not None else None)
 def test_sample(self):
  r=score(self.rows,self.c)[0]; self.assertEqual(r['confirmed']['earned_points'],5); self.assertEqual(r['confirmed']['available_points'],7); self.assertIsNone(r['final_percent']); self.assertEqual(r['pending_items'],['D3.1']); self.assertEqual(r['not_applicable_items'],['D4.1'])
 def test_review(self):
  self.rows[2]['uncertain']=False; self.assertAlmostEqual(score(self.rows,self.c)[0]['final_percent'],100*6/11)
 def test_zero(self):
  self.rows[0]['value']=0; self.assertEqual(score(self.rows,self.c)[0]['confirmed']['available_points'],7)
 def test_new_item(self):
  extra=deepcopy(self.rows[1]); extra['item_id']='NEW'; self.c['expected_items']['cb0.9']['NARIN_v2'].append('NEW'); self.c['max_values']['cb0.9']['NARIN_v2']['NEW']=1; self.assertEqual(score(self.rows+[extra],self.c)[0]['confirmed']['earned_points'],6)
 def test_duplicate(self):
  with self.assertRaises(ValueError): score(self.rows+[self.rows[0]],self.c)
 def test_missing(self):
  r=score(self.rows[:2],self.c)[0]; self.assertEqual(r['missing_items'],['D3.1','D4.1']); self.assertIsNone(r['final_percent'])
 def test_equal(self):
  self.c['aggregation']='equal_items'; self.assertAlmostEqual(score(self.rows,self.c)[0]['confirmed']['selected_percent'],83.333333,places=5)
 def test_unverified(self):
  self.rows[2]['uncertain']=False; self.assertEqual(score(self.rows)[0]['status'],'inventory_unverified'); self.assertIsNone(score(self.rows)[0]['final_percent'])
 def test_bad_max(self):
  self.rows[0]['max_value']=7
  with self.assertRaises(ValueError): score(self.rows,self.c)
 def test_discrete(self):
  self.rows[0]['value']=3.5
  with self.assertRaises(ValueError): score(self.rows,self.c)
 def test_no_interval(self):
  r=self.comp(); self.assertIsNone(r['by_recording'][0]['prediction_interval']['bounds_percent']); self.assertAlmostEqual(r['by_recording'][0]['new_raters'][0]['mean_exact_item_agreement_percent'],58.333333,places=5)
 def test_calibrated(self):
  r=self.comp(self.cal); a,b=r['by_recording']; self.assertEqual(a['prediction_interval']['calibration_n'],20); self.assertAlmostEqual(a['prediction_interval']['radius_pp'],25); self.assertTrue(a['new_raters'][0]['within_prediction_interval']); self.assertFalse(b['new_raters'][0]['within_prediction_interval']); self.assertEqual(r['across_recordings'][0]['n_outside_interval'],1)
 def test_insufficient(self):
  r=self.comp([x for x in self.cal if x['recording_id']!='CAL20' and x['recording_id']!='CAL19']); self.assertIsNone(r['by_recording'][0]['prediction_interval']['bounds_percent'])
 def test_overlap(self):
  for x in self.cal:
   if x['recording_id']=='CAL01': x['recording_id']='DEMO01'
  with self.assertRaises(ValueError): self.comp(self.cal)
 def test_repeated_calibrator(self):
  for x in self.cal:
   if x['rater_id']=='C02': x['rater_id']='C01'
  with self.assertRaises(ValueError): self.comp(self.cal)
 def test_mismatch_applicability(self):
  self.raters[0]['value']=None
  with self.assertRaises(ValueError): self.comp()
 def test_model_source_rejected(self):
  self.raters[0]['source']='model1'
  with self.assertRaises(ValueError): self.comp()
 def test_reviewed_reference(self):
  ref=[deepcopy(x) for x in self.raters if x['assessment_id']=='DEMO01-E1'];
  for x in ref: x.update(assessment_id='REF01',rater_id='REF',rater_role='reference',source='reviewed',value=1)
  self.raters+=ref; a=self.comp()['by_recording'][0]; self.assertEqual(a['benchmark_type'],'reviewed_reference'); self.assertEqual(a['benchmark_percent'],100); self.assertEqual(a['new_raters'][0]['signed_deviation_pp'],-25)
 def test_zero_variance(self): self.assertIsNone(exploratory_t([100,100,100]))
 def test_assessment_id_collision(self):
  self.raters[-1]['assessment_id']=self.raters[0]['assessment_id']
  with self.assertRaises(ValueError): score(self.raters,self.c)
 def test_missing_max_inventory(self):
  self.c.pop('max_values');
  with self.assertRaises(ValueError): self.comp()
 def test_wrong_panel_no_interval(self):
  for x in self.cal:
   if x['rater_id']=='E3': x['rater_id']='OTHER'
  self.assertIsNone(self.comp(self.cal)['by_recording'][0]['prediction_interval']['bounds_percent'])
if __name__=='__main__': unittest.main()

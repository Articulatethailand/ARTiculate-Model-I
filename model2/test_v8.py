import copy, json, tempfile, unittest
from pathlib import Path
from run_v3 import load
from model2 import read_rows, score
from catalogue import digest, compare_inventories
from pipeline_v4 import full_manifest, variant, project
from research_v8 import prepare, preflight, review_report, write_reports
from demo_v7 import demo
from lifecycle_v6 import Registry

class V8(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cat=load('sample_signal_catalogue.json'); cls.policy=load('v4_source_policy.json'); cls.select=load('v4_demo_selection.json')
        cls.dev=read_rows('v4_development_SYNTHETIC.csv'); cls.rows=read_rows('v4_certification_SYNTHETIC.csv'); cls.src=load('v4_source_manifest.json'); cls.view=load('v4_demo_view.json')
        cls.tmp=tempfile.TemporaryDirectory(); cls.folder=Path(cls.tmp.name); demo(cls.folder); cls.reg=Registry(cls.folder/'registry_SYNTHETIC.sqlite'); cls.e=load(cls.folder/'evaluation_STAFF_ONLY.json'); cls.release=cls.reg.get(cls.e['release_id'])
    @classmethod
    def tearDownClass(cls): cls.reg.close(); cls.tmp.cleanup()
    def test_prepare_without_data(self):
        p=prepare(self.cat,self.policy,self.select,demo=True); self.assertEqual(p['diagnostics']['status'],'awaiting_development_observations'); self.assertEqual(p['view']['manifest_sha256'],self.view['manifest_sha256'])
    def test_prepare_with_data(self):
        p=prepare(self.cat,self.policy,self.select,self.dev,demo=True); self.assertIn('all_signals',p['diagnostics']); self.assertIn('selected_signals',p['diagnostics'])
    def test_unapproved_catalogue(self):
        with self.assertRaises(ValueError): prepare(self.cat,self.policy,self.select)
    def test_caps_and_input_unchanged(self):
        h=digest(self.rows)
        for n in (4,6,8,10,12):
            p=prepare(self.cat,self.policy,{'cap':n},demo=True); self.assertEqual(len(p['view']['signals']),n); self.assertEqual(len(project(self.rows,p['source'],p['view'])),len(self.rows)*n//12)
        self.assertEqual(digest(self.rows),h)
    def test_new_categories(self):
        cat=copy.deepcopy(self.cat); cat['categories'].append({'category_id':'NEW','category':'New area','signals':[{'signal_id':'NEW-1','signal':'New illustrative behaviour','importance_score':5,'rank':1}]}); p=copy.deepcopy(self.policy);p['max_points']['NEW-1']=2
        x=prepare(cat,p,{'cap':5},demo=True); self.assertIn('NEW-1',x['view']['signals']); self.assertEqual(len(x['source']['signals']),13)
        with self.assertRaises(ValueError): project(self.rows,x['source'],x['view'])
    def test_scenario_maxima(self):
        p=copy.deepcopy(self.policy);p['scenarios'].append('OTHER');p['scenario_max_points']={'OTHER':{'SIG-001':3}}
        x=prepare(self.cat,p,{'cap':8},demo=True); v=p['version'];self.assertEqual(x['view']['config']['max_values'][v]['OTHER']['SIG-001'],3);self.assertEqual(x['view']['config']['max_values'][v]['DEMO-SCENARIO']['SIG-001'],1)
        rows=copy.deepcopy(self.rows[:12]);
        for r in rows:
            r['scenario_id']='OTHER'; r['max_value']=3 if r['item_id']=='SIG-001' else 1
        self.assertTrue(project(rows,x['source'],x['view'])); next(r for r in rows if r['item_id']=='SIG-001')['max_value']=1
        with self.assertRaises(ValueError): project(rows,x['source'],x['view'])
    def test_bad_override(self):
        p=copy.deepcopy(self.policy);p['scenario_max_points']={'UNKNOWN':{'SIG-001':3}}
        with self.assertRaises(ValueError): full_manifest(self.cat,p,True)
    def test_invalid_typed_values(self):
        for key,val in [('value',-1),('value',2),('value',float('nan')),('value',True),('max_value',0),('max_value',float('inf')),('uncertain','0'),('source','arbitrary'),('recording_id','')]:
            rows=copy.deepcopy(self.rows[:12]);rows[0][key]=val
            with self.subTest(key=key,val=val), self.assertRaises(ValueError): score(rows,self.src['config'])
    def test_unknown_scenario(self):
        rows=copy.deepcopy(self.rows[:12]);
        for r in rows:r['scenario_id']='unknown'
        with self.assertRaises(ValueError): score(rows,self.src['config'])
    def test_changed_view_definition(self):
        view=copy.deepcopy(self.view);i=next(iter(view['signals']));view['signals'][i]['signal']='modified';view['manifest_sha256']=digest({k:v for k,v in view.items() if k!='manifest_sha256'})
        with self.assertRaises(ValueError): project(self.rows,self.src,view)
    def test_missing_and_pending_distinct(self):
        rows=copy.deepcopy(self.rows[:12]);rows[0]['uncertain']=True;rows.pop();out=preflight(rows,self.src,self.view);self.assertIn('missing_items',{x['type'] for x in out['issues']});self.assertIn('pending_items',{x['type'] for x in out['issues']})
    def test_preflight_complete(self):
        out=preflight(self.rows,self.src,self.view);self.assertEqual(out['status'],'basic_checks_clear')
    def test_report_and_opportunities(self):
        x=review_report(self.e,self.release,draws=1000);self.assertEqual(x['decision'],'human_review_required');self.assertEqual(x['distance_pp'],self.e['summary']['profile_rms_distance_pp']);self.assertEqual(len(x['signal_summary']),8);self.assertEqual(x['statistical_status'],'insufficient_calibration_profiles');self.assertTrue(all(a['n_recordings']==a['n_applicable']+a['n_not_applicable'] for a in x['signal_summary']));
        with tempfile.TemporaryDirectory() as d:
            write_reports(x,d);self.assertTrue((Path(d)/'signal_discrepancies.csv').exists());self.assertEqual(load(Path(d)/'research_report_STAFF_ONLY.json'),x)
    def test_tampered_release(self):
        r=copy.deepcopy(self.release);r['scope']['reference_panel_ids'][0]='FAKE'
        with self.assertRaises(ValueError): review_report(self.e,r,draws=1000)
    def test_report_deterministic(self):
        self.assertEqual(review_report(self.e,self.release,draws=1000),review_report(self.e,self.release,draws=1000))

    def test_inventory_diff(self):
        cat=copy.deepcopy(self.cat); cat['categories'][0]['signals'][0]['signal']='Different behaviour'
        new=full_manifest(cat,self.policy,True); diff=compare_inventories(self.src,new)
        self.assertTrue(diff['requires_new_codebook_version']);self.assertEqual(diff['changed_definitions_or_categories'],['SIG-001'])
        cat=copy.deepcopy(self.cat);cat['categories'][0]['signals'][0]['importance_score']=4.4
        new=full_manifest(cat,self.policy,True);diff=compare_inventories(self.src,new);self.assertFalse(diff['scoring_semantics_changed']);self.assertEqual(diff['importance_or_rank_changes'],['SIG-001'])
    def test_reused_version_block(self):
        cat=copy.deepcopy(self.cat);cat['categories'][0]['signals'][0]['signal']='Different behaviour'
        p=prepare(cat,self.policy,self.select,self.dev,demo=True)
        with self.assertRaisesRegex(ValueError,'Changed scoring semantics'):
            self.reg.release(self.dev,self.release['bank_rows'],p['source'],p['view'],p['plan'],[],'demo',parent=self.release['release_id'],change='new_protocol')
    def test_multiscenario_end_to_end(self):
        p=copy.deepcopy(self.policy);p['scenarios'].append('OTHER');p['scenario_max_points']={'OTHER':{'SIG-001':3}}
        all_rows=copy.deepcopy(self.release['bank_rows']+self.e['candidate_rows']); ids=sorted({r['recording_id'] for r in all_rows}); split=set(ids[::2]);
        for r in all_rows:
            if r['recording_id'] in split:
                r['scenario_id']='OTHER'
                if r['item_id']=='SIG-001':
                    r['max_value']=3
                    if r['value'] is not None:r['value']*=3
        x=prepare(self.cat,p,self.select,demo=True)
        with tempfile.TemporaryDirectory() as d:
            reg=Registry(Path(d)/'multiscenario.sqlite')
            try:
                bank=[r for r in all_rows if r['rater_role']!='new']; candidate=[r for r in all_rows if r['rater_role']=='new']
                rel=reg.release(None,bank,x['source'],x['view'],x['plan'],[],'demo'); a=reg.assign(rel['release_id'],candidate[0]['rater_id'],'demo'); e=reg.evaluate(a['assignment_id'],candidate); q=review_report(e,rel,draws=1000)
                self.assertEqual(len(q['scenario_summary']),2);self.assertAlmostEqual(q['distance_pp'],self.e['summary']['profile_rms_distance_pp']);self.assertTrue(any(i['max_value']==3 for i in q['signal_discrepancies']))
            finally:reg.close()

if __name__=='__main__': unittest.main()

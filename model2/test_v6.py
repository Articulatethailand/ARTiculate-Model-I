import copy, tempfile, unittest
from pathlib import Path
from lifecycle_v6 import Registry, role_rows, verify_release
from model2 import read_rows
from pipeline_v5 import build_plan
from pipeline_v4 import variant
from run_v3 import load

class V6(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dev=read_rows('v4_development_SYNTHETIC.csv'); cls.cert=read_rows('v4_certification_SYNTHETIC.csv'); cls.src=load('v4_source_manifest.json'); cls.view=load('v4_demo_view.json'); cls.plan,_=build_plan(cls.dev,cls.src,cls.view)
        cls.ref=role_rows(cls.cert,{'experienced','reference'}); cls.cal=role_rows(cls.cert,{'calibration'}); cls.new=role_rows(cls.cert,{'new'}); cls.cids=sorted({r['rater_id'] for r in cls.cal}); cls.nids=sorted({r['rater_id'] for r in cls.new})
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.path=Path(self.tmp.name)/'registry.sqlite'; self.reg=Registry(self.path)
    def tearDown(self): self.reg.close(); self.tmp.cleanup()
    def roster(self,ids): return [{'rater_id':r,'approved_by':'DEMO-REVIEWER','eligibility_basis':'synthetic example only','independent_unseen_assessment':True,'evidence_id':'DEMO-'+r} for r in ids]
    def bank(self,n): return self.ref+[r for r in self.cal if r['rater_id'] in self.cids[:n]]
    def release(self,n,parent=None,**kw):
        args={'dev':self.dev,'bank':self.bank(n),'source':self.src,'view':self.view,'plan':self.plan,'roster':self.roster(self.cids[:n]),'approval':'synthetic approval','parent':parent,'change':'append_calibration' if parent else 'initial'}; args.update(kw); return self.reg.release(**args)
    def candidate(self,i=0): return [r for r in self.new if r['rater_id']==self.nids[i]]
    def evaluate(self,release,candidate):
        a=self.reg.assign(release,candidate[0]['rater_id'],'synthetic assignment')
        return self.reg.evaluate(a['assignment_id'],candidate)
    def test_reference_only(self):
        x=self.release(0); self.assertIsNone(x['regions']['rms_pp']['radius']); r=self.evaluate(x['release_id'],self.candidate()); self.assertIsNone(r['summary']['v5_comparisons']['rms_pp']['within_region'])
    def test_append_and_history(self):
        a=self.release(3); b=self.release(9,a['release_id']); c=self.release(20,b['release_id']); self.assertIsNone(a['regions']['rms_pp']['radius']); self.assertIsNone(b['regions']['rms_pp']['radius']); self.assertIsNotNone(c['regions']['rms_pp']['radius']); self.assertEqual(a['reference_sha256'],c['reference_sha256']); self.assertEqual(self.reg.get(a['release_id']),a)
        r=self.evaluate(c['release_id'],self.candidate()); self.assertEqual(r['frozen_regions'],c['regions']); self.assertEqual(r['decision'],'human_review_required')
    def test_missing_roster(self):
        with self.assertRaises(ValueError): self.release(3,roster=[])
    def test_self_approval(self):
        roster=self.roster(self.cids[:3]); roster[0]['approved_by']=roster[0]['rater_id'];
        with self.assertRaises(ValueError): self.release(3,roster=roster)
    def test_no_attestation(self):
        roster=self.roster(self.cids[:3]); roster[0]['independent_unseen_assessment']=False
        with self.assertRaises(ValueError): self.release(3,roster=roster)
    def test_candidate_in_bank(self):
        with self.assertRaises(ValueError): self.release(3,bank=self.bank(3)+self.candidate())
    def test_no_reference(self):
        with self.assertRaises(ValueError): self.release(0,bank=role_rows(self.ref,{'experienced'}))
    def test_rewrite_reference(self):
        a=self.release(3); b=copy.deepcopy(self.bank(9)); b[0]['value']=1-b[0]['value']
        with self.assertRaises(ValueError): self.release(9,a['release_id'],bank=b)
    def test_rewrite_cal(self):
        a=self.release(3); b=copy.deepcopy(self.bank(9)); r=next(r for r in b if r['rater_role']=='calibration'); r['value']=1-r['value']
        with self.assertRaises(ValueError): self.release(9,a['release_id'],bank=b)
    def test_no_removals(self):
        a=self.release(3)
        with self.assertRaises(ValueError): self.release(2,a['release_id'])
    def test_plan_changed(self):
        a=self.release(3); p,_=build_plan(self.dev,self.src,self.view,.90)
        with self.assertRaises(ValueError): self.release(9,a['release_id'],plan=p)
    def test_retest_block(self):
        a=self.release(3); self.evaluate(a['release_id'],self.candidate()); b=self.release(9,a['release_id'])
        with self.assertRaises(ValueError): self.evaluate(b['release_id'],self.candidate())
    def test_circular_promotion(self):
        a=self.release(3); self.evaluate(a['release_id'],self.candidate()); b=[{**r,'rater_role':'calibration','assessment_id':'PROMOTE-'+r['assessment_id']} for r in self.candidate()]; roster=self.roster(self.cids[:3]+[self.nids[0]])
        with self.assertRaises(ValueError): self.release(3,a['release_id'],bank=self.bank(3)+b,roster=roster)
    def test_calibrator_cannot_be_candidate(self):
        a=self.release(3); b=[{**r,'rater_role':'new'} for r in self.cal if r['rater_id']==self.cids[0]]
        with self.assertRaises(ValueError): self.evaluate(a['release_id'],b)
    def test_incomplete_bank(self):
        with self.assertRaises(ValueError): self.release(3,bank=self.bank(3)[:-1])
    def test_incomplete_candidate(self):
        a=self.release(3); assignment=self.reg.assign(a['release_id'],self.nids[0],'demo')
        with self.assertRaises(ValueError): self.reg.evaluate(assignment['assignment_id'],self.candidate()[:-1])
        self.assertEqual(self.reg.db.execute('SELECT count(*) FROM evaluations').fetchone()[0],0)
        self.reg.evaluate(assignment['assignment_id'],self.candidate())
    def test_changed_cap_new_bank_required_for_old_calibrators(self):
        a=self.release(3); v=variant(load('sample_signal_catalogue.json'),self.src,cap=4); p,_=build_plan(self.dev,self.src,v)
        with self.assertRaises(ValueError): self.release(3,a['release_id'],view=v,plan=p,change='new_protocol')
    def test_integrity(self):
        a=self.release(0); a['regions']['rms_pp']['radius']=10
        with self.assertRaises(ValueError): verify_release(a)
    def test_reopen(self):
        a=self.release(3); self.reg.close(); self.reg=Registry(self.path); self.assertEqual(self.reg.get(a['release_id']),a)
    def test_new_bank_allows_previous_candidate_after_independent_approval(self):
        a=self.release(3); self.evaluate(a['release_id'],self.candidate());
        newbank=[{**r,'recording_id':'FRESH-'+r['recording_id'],'assessment_id':'FRESH-'+r['assessment_id']} for r in self.bank(0)+[{**r,'rater_role':'calibration'} for r in self.candidate()]]
        b=self.release(0,a['release_id'],bank=newbank,roster=self.roster([self.nids[0]]),change='new_protocol'); self.assertEqual(b['scope']['calibration_ids'],[self.nids[0]])

    def test_assignment_freezes_old_release(self):
        a=self.release(3); assignment=self.reg.assign(a['release_id'],self.nids[0],'demo'); b=self.release(20,a['release_id']); r=self.reg.evaluate(assignment['assignment_id'],self.candidate()); self.assertEqual(r['release_id'],a['release_id']); self.assertIsNone(r['frozen_regions']['rms_pp']['radius'])
        with self.assertRaises(ValueError): self.reg.assign(a['release_id'],self.nids[1],'demo')
    def test_unassigned_candidate(self):
        a=self.release(3)
        with self.assertRaises(ValueError): self.reg.evaluate(a['release_id'],self.candidate())
    def test_candidate_identity_mismatch(self):
        a=self.release(3); assignment=self.reg.assign(a['release_id'],self.nids[0],'demo')
        with self.assertRaises(ValueError): self.reg.evaluate(assignment['assignment_id'],self.candidate(1))
    def test_assigned_candidate_cannot_enter_calibration(self):
        a=self.release(3); self.reg.assign(a['release_id'],self.nids[0],'demo'); b=[{**r,'rater_role':'calibration','assessment_id':'PROMOTE-'+r['assessment_id']} for r in self.candidate()]
        with self.assertRaises(ValueError): self.release(3,a['release_id'],bank=self.bank(3)+b,roster=self.roster(self.cids[:3]+[self.nids[0]]))
    def test_append_branch_block(self):
        a=self.release(3); self.release(9,a['release_id'])
        with self.assertRaises(ValueError): self.release(20,a['release_id'])
    def test_coverage_planning(self):
        from calibration_stability import stability, prob_coverage_at_least, lower_coverage_bound
        self.assertAlmostEqual(prob_coverage_at_least(19,19,.95),1-.95**19)
        self.assertAlmostEqual(lower_coverage_bound(19,19),.05**(1/19))
        x=stability([1]*19,.95); self.assertEqual(x['leave_one_profile_out']['n_with_finite_radius'],0)
        self.assertEqual(stability(list(range(20)),.95)['leave_one_profile_out']['min_radius'],18)
        self.assertEqual(stability(list(range(20)),.95)['leave_one_profile_out']['max_radius'],19)
if __name__=='__main__': unittest.main()

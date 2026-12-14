import unittest,tempfile,subprocess,json,sys,copy,os
from pathlib import Path
from local_workflow import Workflow,packet,rows_from_submission
ROOT=Path(__file__).resolve().parent.parent

# Generate a real Model 1 handoff through its existing JS functions (no Ollama).
SCRIPT="""
import {assembleSignalCatalogue} from './model1/src/synthesis.js';
import {selectSignals} from './model1/src/selection.js';
const items=[1,2,3,4,5,6].map(i=>({key:'G'+i,is_new:false,facilitator_ids:['E1','E2'],recording_ids:['D1'],note_ids:['N'+i]}));
const cats=[{category:'Listening',signals:[1,2,3].map(i=>({signal:'Behaviour '+i,importance_score:5-i/10,item_keys:['G'+i]}))},{category:'Autonomy',signals:[4,5,6].map(i=>({signal:'Behaviour '+i,importance_score:5-i/10,item_keys:['G'+i]}))}];
const full=assembleSignalCatalogue({categories:cats,items,meta:{dataStatus:'Synthetic fixture',synthesisModel:'fake',provenance:{run_id:'integration-test'}}});
console.log(JSON.stringify({full,selected:selectSignals(full,['SIG-001','SIG-002','SIG-004','SIG-005'],{selectedAt:'2026-12-14T00:00:00Z'})}));
"""

def submission(issued,flips=()):
    p=issued['packet']; a=[]
    for j,r in enumerate(p['recordings']):
        for i,item in enumerate(r['items']):
            val=(i+j)%2
            if (j,i) in flips: val=1-val
            a.append({'recording_id':r['recording_id'],'item_id':item['item_id'],'status':'scored','value':val,'evidence':'Synthetic observation'})
    return {'schema':'model2_submission_v9','packet_id':issued['packet_id'],'packet_sha256':p['packet_sha256'],'answers':a}

class WorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.handoff=json.loads(subprocess.check_output(['node','--input-type=module','-e',SCRIPT],cwd=ROOT,text=True))
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.w=Workflow(self.tmp.name);self.rec={'C1':'S1','C2':'S1','C3':'S1'}
        self.body={'catalogue':self.handoff['selected'],'full_catalogue':self.handoff['full'],'version':'test-v1','scenarios':['S1'],'max_points':{s['signal_id']:1 for c in self.handoff['selected']['categories'] for s in c['signals']},'demo_ack':True}
        self.prep=self.w.dispatch('prepare',self.body);self.pid=self.prep['prep_id']
    def tearDown(self): self.tmp.cleanup()
    def issue(self,rid,role):return self.w.dispatch('packet',{'prep_id':self.pid,'rater_id':rid,'role':role,'recordings':self.rec})
    def bank(self):return [submission(self.issue('E'+str(i),'experienced'),[(0,i%4)]) for i in range(5)]+[submission(self.issue('REF','reference'))]
    def release(self,bank=None,**extra):return self.w.dispatch('release',{'prep_id':self.pid,'submissions':bank or self.bank(),'approval':'SYNTHETIC-APPROVAL',**extra})
    def test_real_handoff(self):
        self.assertEqual(set(self.prep['source_ids']),{'SIG-001','SIG-002','SIG-004','SIG-005'}); self.assertEqual(self.prep['diagnostics']['status'],'awaiting_development_observations'); self.assertEqual(len(self.w.load('prep',self.pid)['full_catalogue']['categories']),2)
        self.assertEqual(self.w.dispatch('list',{})['preparations'][0]['prep_id'],self.pid)
    def test_requires_ack(self):
        with self.assertRaises(ValueError):self.w.dispatch('prepare',{**self.body,'demo_ack':False})
    def test_invalid_selection(self):
        b=copy.deepcopy(self.body); b['catalogue']['categories'][0]['signals'][0]['signal']='Changed'
        with self.assertRaises(ValueError):self.w.dispatch('prepare',b)
    def test_packet_integrity_and_missing(self):
        p=self.issue('E1','experienced'); s=submission(p); s['answers'].pop()
        with self.assertRaises(ValueError): rows_from_submission(p['packet'],s)
        s=submission(p);s['answers'][0]['value']=True
        with self.assertRaises(ValueError): rows_from_submission(p['packet'],s)
    def test_uncertain_not_zero(self):
        p=self.issue('E1','experienced');s=submission(p);s['answers'][0].update(status='uncertain',value=None,evidence='Review needed')
        self.assertTrue(rows_from_submission(p['packet'],s)[0]['uncertain']);self.assertIsNone(rows_from_submission(p['packet'],s)[0]['value'])
    def test_candidate_cannot_get_unassigned_packet(self):
        with self.assertRaises(ValueError):self.issue('NEW','new')
    def test_full_cycle(self):
        b=self.bank(); self.w.dispatch('preflight',{'prep_id':self.pid,'submissions':b});r=self.release(b)
        self.assertEqual(r['regions']['rms_pp']['status'],'insufficient_calibration_profiles')
        a=self.w.dispatch('assign',{'release_id':r['release_id'],'rater_id':'NEW','approval':'SYNTHETIC'}); p=self.w.dispatch('candidate_packet',{'assignment_id':a['assignment_id']})
        raw=json.dumps(p); self.assertNotIn('benchmark_points',raw);self.assertNotIn('bank_rows',raw);self.assertNotIn('reference_sha256',raw)
        sub=submission(p,[(0,0),(0,1)]); e=self.w.dispatch('evaluate',{'assignment_id':a['assignment_id'],'submission':sub})
        report=self.w.dispatch('report',{'evaluation_id':e['evaluation_id']}); self.assertAlmostEqual(report['distance_pp'],100*(2/12)**.5); self.assertEqual(report['decision'],'human_review_required');self.assertEqual(len(report['signal_discrepancies']),12);self.assertEqual(report['bootstrap']['n_experts'],5)
        with self.assertRaises(ValueError):self.w.dispatch('evaluate',{'assignment_id':a['assignment_id'],'submission':sub})
        (Path(os.environ.get('MODEL2_TEST_OUTPUT',self.tmp.name))/'integration_report_SYNTHETIC.json').write_text(json.dumps(report,indent=2,allow_nan=False))
    def test_calibrated_cycle(self):
        b=self.bank(); roster=[]
        for i in range(19):
            rid='CAL'+str(i); b.append(submission(self.issue(rid,'calibration'),[(0,i%4)]));roster.append({'rater_id':rid,'approved_by':'REVIEWER','eligibility_basis':'synthetic fixture','independent_unseen_assessment':True,'evidence_id':'SYN-'+rid})
        r=self.release(b,roster=roster);self.assertEqual(r['regions']['rms_pp']['n_calibration_profiles'],19);self.assertIsNotNone(r['regions']['rms_pp']['radius'])
    def test_wrong_packet(self):
        r=self.release();a=self.w.dispatch('assign',{'release_id':r['release_id'],'rater_id':'NEW','approval':'SYN'});s=submission(self.issue('E9','experienced'))
        with self.assertRaises(ValueError):self.w.dispatch('evaluate',{'assignment_id':a['assignment_id'],'submission':s})
    def test_lower_cap_preserves_source(self):
        p=self.w.dispatch('prepare',{**self.body,'selection':{'cap':2}});self.assertEqual(len(p['selected_ids']),2);self.assertEqual(len(p['source_ids']),4)

if __name__=='__main__':unittest.main()

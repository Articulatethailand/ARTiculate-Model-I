"""HTTP boundary and offline scoring-form smoke tests. Chromium optional."""
import json, os, socket, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.error
from pathlib import Path
from local_workflow import Workflow
from test_integration_v9 import SCRIPT, ROOT

class BoundaryTests(unittest.TestCase):
    def test_http_token_and_preparation(self):
        with tempfile.TemporaryDirectory() as tmp:
            with socket.socket() as s:
                s.bind(('127.0.0.1',0)); port=s.getsockname()[1]
            proc=subprocess.Popen([sys.executable,str(ROOT/'model2/local_workflow.py'),'--workspace',tmp,'--port',str(port)],env={**os.environ,'MODEL2_LOCAL_TOKEN':'synthetic-test-token'},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            def post(path,data,token=None):
                headers={'Content-Type':'application/json'}
                if token: headers['X-Local-Model2-Token']=token
                req=urllib.request.Request(f'http://127.0.0.1:{port}/model2-api/{path}',data=json.dumps(data).encode(),headers=headers)
                with urllib.request.urlopen(req,timeout=5) as res:return json.load(res)
            try:
                for _ in range(60):
                    try: post('list',{},'synthetic-test-token');break
                    except (OSError,urllib.error.URLError):time.sleep(.1)
                else:self.fail('Service failed to start')
                with self.assertRaises(urllib.error.HTTPError) as e:post('list',{})
                self.assertEqual(e.exception.code,403)
                self.assertEqual(post('list',{},'synthetic-test-token')['releases'],[])
                with self.assertRaises(urllib.error.HTTPError) as e:post('prepare',{},'synthetic-test-token')
                self.assertEqual(e.exception.code,400)
            finally:proc.terminate();proc.wait(timeout=5)
    def test_offline_html(self):
        try:from playwright.sync_api import sync_playwright
        except ImportError:self.skipTest('Optional Python Playwright missing')
        import shutil
        chrome=shutil.which('chromium') or shutil.which('google-chrome')
        if not chrome:self.skipTest('Optional Chromium missing')
        with tempfile.TemporaryDirectory() as tmp:
            t=Path(tmp);w=Workflow(t/'db');cat=json.loads((ROOT/'model1/contract/sample_signal_catalogue.json').read_text());
            p=w.dispatch('prepare',{'catalogue':cat,'version':'SYN-v1','scenarios':['S1'],'max_points':{s['signal_id']:1 for c in cat['categories'] for s in c['signals']},'demo_ack':True})
            issued=w.dispatch('packet',{'prep_id':p['prep_id'],'recordings':{'V1':'S1'},'rater_id':'E1','role':'experienced'})
            (t/'issued.json').write_text(json.dumps(issued));script="import fs from 'node:fs';import {packetHtml} from './src/facilitatorAssessment/packet.js';console.log(packetHtml(JSON.parse(fs.readFileSync(process.argv[1],'utf8'))));"
            html=subprocess.check_output(['node','--input-type=module','-e',script,str(t/'issued.json')],cwd=ROOT,text=True);(t/'form.html').write_text(html)
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=chrome,headless=True,args=['--no-sandbox']);page=browser.new_page(accept_downloads=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_content(html);self.assertEqual(page.locator('select').count(),12)
                page.get_by_role('button',name='Download completed assessment').click();self.assertIn('Complete',page.locator('#error').inner_text())
                for i in range(12):page.locator('select').nth(i).select_option('1' if i%2 else '0')
                page.locator('select').nth(0).select_option('na');page.locator('textarea').nth(0).fill('No opportunity in synthetic clip')
                with page.expect_download() as d:page.get_by_role('button',name='Download completed assessment').click()
                d.value.save_as(str(t/'returned.json'));returned=json.loads((t/'returned.json').read_text());self.assertEqual(len(returned['answers']),12);self.assertIsNone(returned['answers'][0]['value']);self.assertEqual(returned['packet_id'],issued['packet_id']);self.assertFalse(errors,errors);browser.close()
                rows=w.imported([returned],w.load('prep',p['prep_id'])['preparation']);self.assertEqual(len(rows),12)

if __name__=='__main__':unittest.main()

"""Run both local processes on loopback. Synthetic workspace only."""
import os, sys, secrets, subprocess, shutil, time
from pathlib import Path
root=Path(__file__).resolve().parent.parent
if not (root/'node_modules'/'vite'/'package.json').exists(): raise SystemExit('Run npm ci first')
env={**os.environ,'MODEL2_LOCAL_TOKEN':secrets.token_hex(32),'MODEL2_LOCAL_PORT':'8765','VITE_SUPABASE_URL':'','VITE_SUPABASE_ANON_KEY':'','VITE_MODEL2_LOCAL':'1'}
service=subprocess.Popen([sys.executable,'model2/local_workflow.py','--workspace',str(Path.home()/'.articulate-model2'/'synthetic-v9')],cwd=root,env=env)
web=None
try:
    time.sleep(.4)
    if service.poll() is not None: raise SystemExit('Local Model 2 service failed to start')
    web=subprocess.Popen([shutil.which('npm') or 'npm','run','dev','--','--host','127.0.0.1','--port','5173','--strictPort'],cwd=root,env=env)
    web.wait()
except KeyboardInterrupt: pass
finally:
    for p in (web,service):
        if p and p.poll() is None: p.terminate()

"""Run the delivered ZIP on Windows without an installed Node on PATH."""
import hashlib,http.cookiejar,json,os,re,subprocess,sys,tempfile,time,urllib.request,zipfile
from pathlib import Path

if os.name!='nt':raise SystemExit('Portable package verification requires Windows')
archive=Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory(prefix='ownertracker-delivered-package-') as temporary:
 root=Path(temporary);destination=root/'Extracted app with spaces'
 with zipfile.ZipFile(archive) as z:z.extractall(destination)
 app=destination/'OwnerTracker-Windows-Test';manifest=json.loads((app/'WINDOWS-BUILD.json').read_text())
 assert manifest['platform']=='Windows x64' and re.fullmatch('[a-f0-9]{40}',manifest['commit'])
 for name,digest in manifest['sha256'].items():assert hashlib.sha256((app/name).read_bytes()).hexdigest()==digest,name
 assert (app/'START-OWNER-TRACKER.cmd').is_file()
 portable=app/'portable-node/node.exe'
 assert subprocess.check_output([str(portable),'--version'],text=True).strip()=='v22.23.4'
 subprocess.run([str(portable),'--input-type=module','-e',"import sharp from 'sharp'; const bytes=await sharp({create:{width:4,height:4,channels:3,background:'blue'}}).png().toBuffer(); if(bytes.length<20)throw Error('Windows image codec failed');"],cwd=app,check=True)
 local=root/'Private application data';local.mkdir();runtime=local/'OwnerTrackerEmployeeTest/runtime'
 system=Path(os.environ['SystemRoot']);environment={**os.environ,'LOCALAPPDATA':str(local),'PATH':str(system/'System32')+';'+str(system/'System32/WindowsPowerShell/v1.0')}
 environment.pop('PSModulePath',None)
 previous=None
 for attempt in range(2):
  logpath=root/f'portable-start-{attempt}.log';log=logpath.open('wb')
  process=subprocess.Popen([str(system/'System32/cmd.exe'),'/d','/c','START-OWNER-TRACKER.cmd -NoBrowser'],cwd=app,env=environment,stdout=log,stderr=log)
  try:
   ready=False
   for _ in range(300):
    try:
     with urllib.request.urlopen('http://127.0.0.1:18879/health',timeout=1) as response:ready=response.status==200 and json.load(response).get('appVersion')==manifest['version']
     if ready:break
    except Exception:pass
    if process.poll() is not None:break
    time.sleep(.2)
   assert ready,'Extracted portable launcher did not start. '+logpath.read_text(errors='replace')[-2500:]
   if attempt==0:
    conflict=subprocess.run([str(system/'System32/WindowsPowerShell/v1.0/powershell.exe'),'-NoProfile','-ExecutionPolicy','Bypass','-File',str(app/'windows/Start-OwnerTracker.ps1'),'-NoBrowser'],cwd=app,env=environment,capture_output=True,text=True,timeout=15)
    assert conflict.returncode!=0 and 'has NOT started' in conflict.stdout and 'Close the OLD Owner Tracker' in conflict.stdout,'An occupied port must clearly report that the update did not start'
   credentials=json.loads((runtime/'credentials.json').read_text());account=next(a for a in credentials['accounts'] if a['key']=='frontdesk')
   opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
   request=urllib.request.Request('http://127.0.0.1:18879/api/login',data=json.dumps({'username':account['username'],'password':account['password']}).encode(),headers={'Content-Type':'application/json','Origin':'http://127.0.0.1:18879'})
   with opener.open(request,timeout=10) as response:assert response.status==200
   with opener.open('http://127.0.0.1:18879/api/employee/jobs',timeout=10) as response:ids=sorted(job['id'] for job in json.load(response)['jobs'])
   assert ids
   retained=(ids,hashlib.sha256((runtime/'credentials.json').read_bytes()).hexdigest())
   if previous is not None:assert retained==previous,'Packaged update/reset changed persistent jobs or private passwords'
   previous=retained
   if attempt:assert list((runtime/'backups').glob('*.otb')),'Restart did not retain an encrypted backup'
  finally:
   subprocess.run([str(system/'System32/taskkill.exe'),'/PID',str(process.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False)
   process.wait(timeout=20);log.close();time.sleep(1)
print('PASS: extracted portable Windows ZIP, manifest, bundled Node/Sharp, one-click CMD, private login and persistent restart with encrypted backup')

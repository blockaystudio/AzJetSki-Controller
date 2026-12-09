"""Windows-only real HTTP/Chromium regression and new shop workflow acceptance."""
import argparse,base64,hashlib,importlib.util,json,os,re,shutil,subprocess,tempfile,time,uuid
from pathlib import Path
from playwright.sync_api import sync_playwright
if os.name!='nt':raise SystemExit('This verification must run on Windows, not Linux')
APP=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('employee_acceptance',APP/'test/employee-e2e.py');helpers=importlib.util.module_from_spec(spec);spec.loader.exec_module(helpers)
parser=argparse.ArgumentParser();parser.add_argument('--node',default='node');args=parser.parse_args();args.port=18882;args.runtime_root=None
suite=helpers.Acceptance(args);checks=[]
key=lambda:str(uuid.uuid4())
def check(name,action):
 try:action();checks.append({'name':name,'status':'PASS'});print('PASS:',name,flush=True)
 except Exception as error:
  text=str(error)
  for account in getattr(suite,'accounts',[]):text=text.replace(account['password'],'[REDACTED]')
  checks.append({'name':name,'status':'FAIL','detail':text[:3000]});raise AssertionError(text) from None

def api_workflow():
 global customer,vehicles,job_id,checkin_id,video_bytes,video_id,qc_video_id
 customer,vehicles,old_job=suite.fixture('Fictional Windows Acceptance')
 asset,headers,_=suite.desk.call('/purchase-target.js',raw=True);assert b'export function makePurchaseTarget' in asset and 'javascript' in headers.get('content-type','')
 suite.desk.call('/api/purchase','POST',{},409)
 result=suite.desk.call('/api/pos/work-orders','POST',{'requestKey':key(),'customer_id':customer['id'],'vehicle_id':vehicles[1]['id'],'ref_number':'WINDOWS-DIAG-'+key(),'complaint':'Fictional cold-start complaint','diagnostic_mode':'diagnostic','estimate_total':1},201)
 job_id=result['id'];job=suite.desk.call(f'/api/work-orders/{job_id}')['workOrder'];assert job['estimate_total']==140
 suite.desk.call(f'/api/pos/work-orders/{job_id}','PATCH',{'expectedRevision':job['revision'],'assigned_user_id':suite.tech_id})
 context=suite.desk.call(f'/api/vehicle-checkins/context?workOrderId={job_id}')
 row=suite.desk.call('/api/vehicle-checkins','POST',{'requestKey':key(),'workOrderId':job_id,'customerId':customer['id'],'vehicleId':vehicles[1]['id']},201)['checkin'];checkin_id=row['id']
 row=suite.desk.call(f'/api/vehicle-checkins/{checkin_id}','PATCH',{'version':row['version'],'lotLocation':'Front lot','keysTag':'WINDOWS-TEST-KEY','conditionNotes':'Synthetic walk-around: existing cosmetic scuff; no belongings.','checklist':{item['key']:True for item in context['checklist']}})['checkin']
 suite.desk.call(f'/api/vehicle-checkins/{checkin_id}/complete','POST',{'version':row['version'],'requestKey':key()},400)
 row=suite.desk.call(f'/api/vehicle-checkins/{checkin_id}','PATCH',{'version':row['version'],'metadata':{'representative':{'type':'owner','name':'Synthetic Customer','authority':'Owner of this fictional unit'},'trailer':{'status':'none','details':'No trailer'},'accessories':'None','itemsLeft':'None','fuel':{'status':'unknown','observation':'Not operated in synthetic fixture'},'battery':{'status':'unknown','observation':'Not operated in synthetic fixture'}}})['checkin']
 suite.desk.call(f'/api/vehicle-checkins/{checkin_id}/complete','POST',{'version':row['version'],'requestKey':key()},400)
 path=f'/api/employee/arrival-evidence/checkins/{checkin_id}'
 for kind,color in [('vin',(90,20,80)),('hours',(20,90,80))]:
  suite.desk.call(path,'POST',{'kind':kind,'requestKey':key(),'filename':kind+'.png','mimeType':'image/png','dataBase64':helpers.synthetic_png(color),**({'hoursReading':321.4} if kind=='hours' else {})},201)
 fixture=suite.root/'fictional-video.mp4'
 subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=64x64:d=1','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',str(fixture)],check=True)
 video_bytes=fixture.read_bytes();encoded=base64.b64encode(video_bytes).decode()
 body={'kind':'walkaround','requestKey':key(),'filename':'fictional-video.mp4','mimeType':'video/mp4','dataBase64':encoded}
 video_id=suite.desk.call(path,'POST',body,201)['id'];assert suite.desk.call(path,'POST',body)['replayed']
 suite.desk.call(path,'POST',{**body,'dataBase64':base64.b64encode(b'MZ-not-video'*20).decode(),'requestKey':key()},415)
 wrong=helpers.Client(suite.base);wrong.login(suite.other_account);wrong.call(f'/api/employee/arrival-evidence/files/{video_id}',expect=403)
 raw,headers,code=suite.desk.call(f'/api/employee/arrival-evidence/files/{video_id}',raw=True);assert raw==video_bytes
 partial,_,_=suite.desk.call(f'/api/employee/arrival-evidence/files/{video_id}',headers={'Range':'bytes=0-15'},expect=206,raw=True);assert partial==video_bytes[:16]
 done=suite.desk.call(f'/api/vehicle-checkins/{checkin_id}/complete','POST',{'version':row['version'],'requestKey':key()},200)['checkin'];assert len(done['completionSnapshot']['arrivalEvidence'])==3
 suite.desk.call(path,'POST',{**body,'requestKey':key()},409)
 def document(kind,scope,**extra):
  saved=suite.desk.call(f'/api/work-orders/{job_id}')['workOrder']
  return suite.desk.call('/api/employee/signing/documents','POST',{'workOrderId':job_id,'kind':kind,'scope':scope,'expectedRevision':saved['revision'],'requestKey':key(),'signatureMethod':'pos','signatureFallbackReason':'Fictional customer has no email or device',**extra},201)['document']
 def sign(doc):
  hand=suite.desk.call(f'/api/employee/signing/documents/{doc["id"]}/session','POST',{},201)
  return suite.accept(hand['url'].split('#')[1])
 diag=document('diagnostic_authorization','Perform diagnostic service only for $140; waived with authorized repairs here.');assert diag['amountCents']==14000;sign(diag)
 suite.tech.call(f'/api/employee/jobs/{job_id}/labor','POST',{'action':'start','mode':'diagnostic','requestKey':key()},409)
 intake=document('intake_acknowledgment','Acknowledge this saved vehicle condition and the disclosed $140 diagnostic policy.');assert intake['amountCents']==14000;receipt=sign(intake);assert receipt['snapshot']['signatureRoute']['used']=='pos'
 labor=suite.tech.call(f'/api/employee/jobs/{job_id}/labor','POST',{'action':'start','mode':'diagnostic','requestKey':key()},200)
 suite.tech.call(f'/api/employee/jobs/{job_id}/labor','POST',{'action':'finish','sessionId':labor['sessionId'],'requestKey':key()},200)
 saved=suite.desk.call(f'/api/work-orders/{job_id}')['workOrder'];suite.desk.call(f'/api/pos/work-orders/{job_id}/lines','POST',{'requestKey':key(),'expectedRevision':saved['revision'],'line_type':'labor','description':'Quoted fictional repair labor','qty':2,'rate':250,'taxable':False},201)
 repair=document('repair_estimate','Replace the fictional failed part; full repair estimate $500, diagnostic fee waived.',diagnosticWaiverConfirmed=True);assert repair['amountCents']==50000
 receipt=sign(repair);assert any('fee is waived' in term for term in receipt['snapshot']['terms'])
 approved=suite.desk.call(f'/api/employee/jobs/{job_id}')['job'];assert approved['approval']['repairAuthorized'];assert approved['approval']['approvedRepairCapCents']==50000;assert approved['quotedLaborHours']==2
 image=suite.tech.call(f'/api/employee/jobs/{job_id}/media','POST',{'requestKey':key(),'filename':'fictional-qc.png','mimeType':'image/png','dataBase64':helpers.synthetic_png((40,90,120)),'category':'qc','visibility':'internal','caption':'Synthetic completed part photo'},201);assert image['media']['id']
 video={'requestKey':key(),'category':'qc','caption':'Synthetic completed-job test clip','mimeType':'video/mp4','dataBase64':encoded,'vehicleId':vehicles[1]['id']}
 qc_video_id=suite.tech.call(f'/api/employee/job-videos/jobs/{job_id}','POST',video,201)['id'];assert suite.tech.call(f'/api/employee/job-videos/jobs/{job_id}','POST',video)['replayed']
 wrong.call(f'/api/employee/job-videos/files/{qc_video_id}',expect=403)
 raw,_,_=suite.tech.call(f'/api/employee/job-videos/files/{qc_video_id}',raw=True);assert raw==video_bytes
 # Explicit specific-work request has no diagnostic fee or diagnostic authorization.
 vehicle=suite.desk.call('/api/pos/vehicles','POST',{'requestKey':key(),'customer_id':customer['id'],'category':'PWC','make':'Fictional','model':'Specific work only','vin':'WINDOWS-SPECIFIC-'+key()},201)['vehicle']
 specific=suite.desk.call('/api/pos/work-orders','POST',{'requestKey':key(),'customer_id':customer['id'],'vehicle_id':vehicle['id'],'diagnostic_mode':'specific_work','requestedWork':'Replace the supplied fictional accessory; no diagnostics','complaint':'Specific requested installation'},201)['id'];saved=suite.desk.call(f'/api/work-orders/{specific}')['workOrder'];assert saved['estimate_total']==0
 suite.desk.call('/api/employee/signing/documents','POST',{'requestKey':key(),'workOrderId':specific,'kind':'diagnostic_authorization','scope':'Unexpected diagnostics','expectedRevision':saved['revision'],'signatureMethod':'pos','signatureFallbackReason':'Fictional test'},409)

def camera_wait(page,expression,phase):
 try:page.wait_for_function(expression,timeout=20000)
 except Exception:
  page.screenshot(path=str(APP/f'docs/screenshots/windows-camera-FAIL-{phase}.png'),full_page=True)
  raise AssertionError(json.dumps({'cameraPhase':phase,'status':page.locator('#completion-status').inner_text(),'queue':page.locator('#completion-queue').inner_text(),'page':page.locator('body').inner_text()[-4000:],'recordingTypes':page.evaluate("['video/mp4','video/mp4;codecs=avc1.42001E','video/mp4;codecs=avc1.42E01E'].map(type=>[type,MediaRecorder.isTypeSupported(type)])")})) from None

def browser_tabs():
 with sync_playwright() as p:
  for channel in ['chromium','msedge']:
   browser=p.chromium.launch(headless=True,args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'],**({'channel':channel} if channel!='chromium' else {}));context=browser.new_context(viewport={'width':1440,'height':1000});context.grant_permissions(['camera'],origin=suite.base);page=context.new_page();errors=[];page.on('pageerror',lambda error:errors.append(str(error)));page.on('console',lambda message:errors.append(message.text) if message.type=='error' and 'favicon' not in message.text and 'Failed to load resource' not in message.text else None)
   page.goto(suite.base+'/employee.html');page.locator('input[name="username"]').fill(suite.owner_account['username']);page.locator('input[name="password"]').fill(suite.owner_account['password']);page.get_by_role('button',name='Sign in',exact=True).click();page.get_by_role('heading',name='Front desk',exact=True).wait_for()
   core=[('dashboard','Today'),('workorders','My Jobs'),('payments','Payment Ledger'),('employees','Employees & Access'),('customers','Customers'),('vehicles','Vehicles & Units'),('mywork','My Jobs'),('hardware','POS Hardware & Tax'),('security','Shop access and employee recovery'),('procurement','Parts Command Center')]
   for route,title in core:
    errors.clear();page.goto(suite.base+'/?view='+route)
    try:page.get_by_role('heading',name=title,exact=True).first.wait_for(timeout=20000)
    except Exception:
     page.screenshot(path=str(APP/f'docs/screenshots/windows-{channel}-FAIL-{route}.png'),full_page=True)
     raise AssertionError(json.dumps({'route':route,'url':page.url,'body':page.locator('body').inner_text()[:2500],'scriptErrors':errors})) from None
    assert not errors,(route,errors);assert page.locator('#page-startup-recovery').count()==0
    if route in ('workorders','payments','employees'):page.screenshot(path=str(APP/f'docs/screenshots/windows-{channel}-{route}.png'),full_page=True)
    print('PASS Windows',channel,route,flush=True)
   page.goto(suite.base+'/?view=payments');page.locator('nav[aria-label="Shop navigation"]').wait_for();links=page.locator('nav[aria-label="Shop navigation"] a[data-shop-area]').evaluate_all('(links)=>links.map(a=>a.getAttribute("href"))');paths=sorted(set(x for x in links if x and x.startswith('/') and not x.startswith('/?')))
   paths += [f'/vehicle-checkin.html?workOrderId={job_id}',f'/arrival-evidence.html?checkin={checkin_id}',f'/completion-evidence.html?job={job_id}',f'/index.html?view=workorders&workOrderId={job_id}']
   for path in paths:
    errors.clear();page.goto(suite.base+path);page.wait_for_function("document.body.innerText.trim().length>150",timeout=20000);page.wait_for_timeout(700)
    assert not errors,(path,errors);assert page.locator('#page-startup-recovery').count()==0,(path,'recovery warning');text=page.locator('body').inner_text();assert 'Employee access protected' not in text,(path,'guard did not uncover');assert 'Unable to load' not in text,(path,'load failed');print('PASS Windows',channel,path.split('?')[0],flush=True)
   page.goto(suite.base+f'/index.html?view=workorders&workOrderId={job_id}&tab=estimate');page.locator('#editEstimate').click();page.locator('#verificationPreset').select_option('tank');assert page.locator('#newLine [name=rate]').input_value()=='195.00';assert page.locator('#newLine [name=description]').input_value()=='Tank test';assert 'top speed' in page.locator('#verificationDisclosure').inner_text();page.locator('#verificationPreset').select_option('lake');assert page.locator('#newLine [name=rate]').input_value()=='325.00';page.once('dialog',lambda dialog:dialog.accept());page.locator('#backJob').click();page.locator('#newLine').wait_for(state='detached')
   page.goto(suite.base+f'/completion-evidence.html?job={job_id}');page.get_by_role('button',name='Open camera · take photo',exact=True).click();page.get_by_role('button',name='Take photo',exact=True).wait_for();page.get_by_role('button',name='Take photo',exact=True).click();page.get_by_role('button',name='Use capture · queue for saving',exact=True).click();camera_wait(page,"document.querySelector('#completion-queue').innerText.includes('camera-')",channel+'-photo-capture');page.get_by_role('button',name='Save / retry queued evidence',exact=True).click();camera_wait(page,"document.querySelector('#completion-queue').innerText.includes('No queued uploads')",channel+'-photo-save');
   page.get_by_role('button',name='Open camera · record video',exact=True).click();page.get_by_role('button',name='Start recording',exact=True).click();page.wait_for_timeout(2200);page.get_by_role('button',name='Stop recording',exact=True).click();page.get_by_role('button',name='Use capture · queue for saving',exact=True).click();camera_wait(page,"document.querySelector('#completion-queue').innerText.includes('.mp4')",channel+'-video-capture');page.get_by_role('button',name='Save / retry queued evidence',exact=True).click();camera_wait(page,"document.querySelector('#completion-queue').innerText.includes('No queued uploads')",channel+'-video-save');page.screenshot(path=str(APP/f'docs/screenshots/windows-{channel}-direct-camera.png'),full_page=True)
   page.goto(suite.base+f'/employee.html?job={job_id}');page.locator('#labor-exception').wait_for();assert page.locator('#job-time').count()==0;assert 'Job time' not in page.locator('body').inner_text()
   # Failed module must remain visible rather than becoming a blank screen.
   page.route('**/app.js',lambda route:route.abort());page.goto(suite.base+'/?view=payments');page.get_by_text('The interface could not load.',exact=False).wait_for();page.unroute('**/app.js')
   context.close();browser.close()

def persistence():
 suite.stop();suite.start();suite.desk.login(suite.desk_account);suite.tech.login(suite.tech_account)
 assert suite.desk.call(f'/api/employee/arrival-evidence/files/{video_id}',raw=True)[0]==video_bytes
 assert suite.tech.call(f'/api/employee/job-videos/files/{qc_video_id}',raw=True)[0]==video_bytes
 suite.stop()
 for command in ['backup','restore-check']:subprocess.run([args.node,'deploy/employee-test-maintenance.mjs',command,'--runtime-root',str(suite.root)],cwd=APP,check=True,stdout=subprocess.DEVNULL)
 proof=sorted((suite.root/'backups').glob('restore-proof-*'),key=lambda p:p.stat().st_mtime)[-1];data=json.loads((proof/'restore-proof.json').read_text());assert data['databaseIntegrity']=='ok' and data['liveRuntimeModified'] is False
 restored=proof/'restored/uploads';wanted=hashlib.sha256(video_bytes).hexdigest();matches=[f for f in restored.rglob('*') if f.is_file() and hashlib.sha256(f.read_bytes()).hexdigest()==wanted];assert len(matches)>=2

def launcher():
 with tempfile.TemporaryDirectory(prefix='windows-launcher-') as temporary:
  root=Path(temporary);source=root/'App folder with spaces';shutil.copytree(APP,source,ignore=shutil.ignore_patterns('__pycache__','.updates'))
  local=root/'Private local data';local.mkdir();environment={**os.environ,'LOCALAPPDATA':str(local)};runtime=local/'OwnerTrackerEmployeeTest/runtime';client=helpers.Client('http://127.0.0.1:18879');before=None
  for attempt in range(2):
   log=open(root/f'launcher-{attempt}.log','wb');process=subprocess.Popen(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',str(source/'windows/Start-OwnerTracker.ps1'),'-NoBrowser'],cwd=source,env=environment,stdout=log,stderr=log)
   try:
    ready=False
    for _ in range(200):
     if process.poll() is not None:raise RuntimeError('Windows launcher stopped before readiness; inspect private synthetic launcher log')
     try:client.call('/health');ready=True;break
     except Exception:time.sleep(.2)
    assert ready,'Windows launcher did not become ready'
    acl=subprocess.check_output(['powershell.exe','-NoProfile','-Command',"[System.IO.Directory]::GetAccessControl('"+str(runtime.parent).replace("'","''")+"').GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value }"],text=True);assert 'S-1-1-0' not in acl and 'S-1-5-32-545' not in acl,'Broad Windows access group found on private runtime parent';credentials=json.loads((runtime/'credentials.json').read_text());account=next(a for a in credentials['accounts'] if a['key']=='frontdesk');client.login(account);ids=sorted(j['id'] for j in client.call('/api/employee/jobs')['jobs']);assert ids
    if before is not None:assert before==ids,'Launcher restart changed persistent jobs'
    before=ids
   finally:
    subprocess.run(['taskkill','/PID',str(process.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False);process.wait(timeout=15);log.close();time.sleep(.5)


try:
 check('Windows Node22 synthetic persistent runtime',suite.setup)
 check('$140 policy, mandatory signatures, VIN/hours/video, private QC uploads and retries',api_workflow)
 check('All menu tabs on Windows Chromium and Microsoft Edge, including failure recovery',browser_tabs)
 check('Windows restart and encrypted restore retain original videos and signatures',persistence)
 check('Real PowerShell launcher, paths with spaces and persistent restart',launcher)
finally:
 suite.stop();(APP/'docs/windows-verification.json').write_text(json.dumps({'platform':os.name,'checks':checks,'physicalShopPC':False,'liveProviders':False},indent=2)+'\n')

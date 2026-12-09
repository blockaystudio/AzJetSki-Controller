import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {openDb,ensureAdmin} from '../src/db.mjs';
import {extendDatabase} from '../src/pos-extension.mjs';
import {installShopOps} from '../src/shop-ops.mjs';
import {authorizationRoutes} from '../src/authorizations.mjs';
import {createEmployeeTestAdapters,TEST_SECRET_KEYS,TEST_RUNTIME_MARKER,testSecretDigest} from '../src/employee-test-mode.mjs';
import {employeeOperationsRoutes,assertEmployeeReadyGate,assertEmployeeWorkGate,scopedEmployeeJob,employeeQcChecklist} from '../src/employee-operations.mjs';
const key=()=>crypto.randomUUID();
function fixture(t,{communications=false}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'employee-operations-')),filename=path.join(root,'data','employee-test.sqlite');
  const db=openDb(filename);extendDatabase(db);installShopOps(db);ensureAdmin(db,'owner',crypto.randomBytes(30).toString('base64url'));
  const owner=db.prepare("SELECT * FROM users WHERE username='owner'").get();
  for(const [name,role] of [['tech','technician'],['other','technician'],['desk','service_writer']])db.prepare('INSERT INTO users(username,password_hash,salt,role,active,display_name) VALUES(?,?,?,?,1,?)').run(name,'unusable',crypto.randomBytes(20).toString('hex'),role,name);
  const tech=db.prepare("SELECT * FROM users WHERE username='tech'").get(),other=db.prepare("SELECT * FROM users WHERE username='other'").get(),desk=db.prepare("SELECT * FROM users WHERE username='desk'").get();
  db.exec(`INSERT INTO customers(id,name,phone) VALUES(1,'Fictional Customer','555-0101');INSERT INTO vehicles(id,customer_id,year,make,model,hin) VALUES(1,1,'2024','Test','PWC','FICTIONAL-1'),(2,1,'2023','Test','UTV','FICTIONAL-2');`);
  for(const [id,vehicle,assigned,stage] of [[1,1,tech.id,'Intake'],[2,2,other.id,'Intake'],[3,1,other.id,'Closed'],[4,2,tech.id,'Closed']])db.prepare('INSERT INTO work_orders(id,source,ref_number,customer_id,vehicle_id,customer_name,unit_label,serial,complaint,authorized_work,assigned_user_id,stage,estimate_total,balance,parts_total,labor_total) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,'manual',`TEST-${id}`,1,vehicle,'Fictional Customer',`Test machine ${vehicle}`,`FICTIONAL-${vehicle}`,id===4?'Private unrelated machine complaint':'Customer complaint','Replace authorized part',assigned,stage,100,100,55,45);
  db.exec("INSERT INTO work_order_lines(work_order_id,line_type,item_ref,description,qty,rate,amount,cost) VALUES(1,'part','TEST-PART','Approved part',1,100,100,19.99)");
  db.prepare("INSERT INTO unit_custody(vehicle_id,work_order_id,status,lot_location,keys_tag) VALUES(1,1,'in_lot','Test bay','T1')").run();
  let clock=Date.parse('2026-11-13T10:00:00Z');
  const json=(res,status,value,headers)=>{res.status=status;res.headers=headers;res.body=value;};
  let adapters=null;
  if(communications){
    for(const dir of ['uploads','backups'])fs.mkdirSync(path.join(root,dir));
    const instanceId=crypto.randomBytes(12).toString('hex'),secretDigests={},env={EMPLOYEE_APP_ENABLED:'true',EMPLOYEE_TEST_MODE:'true',EMPLOYEE_TEST_RUNTIME_ROOT:root,OWNERTRACKER_DB:filename,OWNERTRACKER_UPLOADS_DIR:path.join(root,'uploads'),OWNERTRACKER_BACKUP_DIR:path.join(root,'backups'),OWNERTRACKER_COOKIE_NAME:'employee_test_'+instanceId.slice(0,12),HOST:'127.0.0.1',PUBLIC_BASE_URL:'http://127.0.0.1:18879'};
    for(const secret of TEST_SECRET_KEYS){env[secret]=crypto.randomBytes(30).toString('base64url');secretDigests[secret]=testSecretDigest(env[secret]);}
    fs.writeFileSync(path.join(root,TEST_RUNTIME_MARKER),JSON.stringify({purpose:'ownertracker-employee-synthetic-test',version:1,runtimeRoot:root,instanceId,secretDigests}));
    adapters=createEmployeeTestAdapters({db,env});
  }
  const route=employeeOperationsRoutes({db,currentUser:req=>req.user,json,readBody:async req=>req.body||{},now:()=>clock,testCommunications:adapters,testMode:communications});
  const auth=authorizationRoutes({db,currentUser:req=>req.user,json,readBody:async req=>req.body||{},uploadDir:path.join(root,'uploads'),now:()=>clock});
  const request=async(p,method='GET',body,user=tech)=>{const res={};res.handled=await route({method,body,user},res,p);return res;};
  async function authorize(){const res={};await auth({user:owner,method:'POST',body:{description:'Replace authorized part',expectedRevision:db.prepare('SELECT revision FROM work_orders WHERE id=1').get().revision}},res,'/api/work-orders/1/authorizations');assert.equal(res.status,200,JSON.stringify(res.body));const signed={};await auth({user:null,method:'POST',body:{choice:'Approve Repairs',signerName:'Fictional Customer',agree:true}},signed,new URL(res.body.approvalUrl,'http://example.test').pathname);assert.equal(signed.status,200,JSON.stringify(signed.body));}
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  return {root,filename,db,owner,tech,other,desk,adapters,request,authorize,advance:ms=>clock+=ms};
}
const checklist=Object.fromEntries(employeeQcChecklist.map(item=>[item.key,true]));
async function patch(f,progress,user=f.tech,extra={}){const before=await f.request('/api/employee/jobs/1','GET',undefined,user);return f.request('/api/employee/jobs/1','PATCH',{version:before.body.job.version,progress,...extra},user);}
async function post(f,action,input={},user=f.tech){return f.request(`/api/employee/jobs/1/${action}`,'POST',{requestKey:key(),...input},user);}

test('technicians see only assigned jobs and narrowly scoped same-machine history, without financial/admin fields',async t=>{
  const f=fixture(t),list=await f.request('/api/employee/jobs');assert.deepEqual(list.body.jobs.map(j=>j.id),[1]);
  const res=await f.request('/api/employee/jobs/1');assert.equal(res.status,200);
  const encoded=JSON.stringify(res.body);for(const secret of ['estimate_total','parts_total','labor_total','paid_total','qb_cost','password_hash','supplier','19.99','Private unrelated'])assert.ok(!encoded.includes(secret),secret);
  assert.equal(res.body.job.history.length,1);assert.equal(res.body.job.history[0].refNumber,'TEST-3');
  assert.equal((await f.request('/api/employee/jobs/2')).status,403);assert.equal((await f.request('/api/employee/queues')).status,403);
  assert.equal((await f.request('/api/employee/jobs/1','GET',undefined,null)).status,401);
  f.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.tech.id);assert.equal((await f.request('/api/employee/jobs/1')).status,401);
});

test('findings default internal, require measurement units, retain actor, and use fingerprinted retry keys',async t=>{
  const f=fixture(t),requestKey=key(),input={requestKey,kind:'finding',body:'Impeller damage observed'};
  const first=await post(f,'notes',input);assert.equal(first.status,200);assert.equal(first.body.job.findings[0].visibility,'internal');assert.equal(first.body.job.findings[0].author.id,f.tech.id);
  const retry=await post(f,'notes',input);assert.equal(retry.body.replayed,true);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM employee_findings').get().n,1);
  assert.equal((await post(f,'notes',{...input,body:'Different finding'})).status,409);
  assert.equal((await post(f,'notes',{kind:'measurement',body:'Compression',measurement:{name:'Compression',value:125}})).status,400);
  const measurement=await post(f,'notes',{kind:'measurement',body:'Compression normal',measurement:{name:'Compression',value:125,unit:'psi'},visibility:'customer_draft'});assert.equal(measurement.status,200);assert.equal(measurement.body.job.findings[0].measurement.unit,'psi');
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM notifications').get().n,0);
  assert.throws(()=>f.db.prepare("UPDATE employee_findings SET body='rewritten'").run(),/immutable/);
});

test('parts requests use existing requirement controls without ordering and reject foreign evidence',async t=>{
  const f=fixture(t);let res=await post(f,'parts-requests',{description:'Wear ring',partNumber:'TEST-RING',quantity:1,reason:'Damaged during inspection',urgency:'urgent',photoId:999});assert.equal(res.status,409);
  res=await post(f,'parts-requests',{description:'Wear ring',partNumber:'TEST-RING',quantity:1,reason:'Damaged during inspection',urgency:'urgent'});assert.equal(res.status,200);
  const row=f.db.prepare('SELECT * FROM part_requirements WHERE id=?').get(res.body.partRequirementId);assert.equal(row.status,'needs_source');assert.equal(row.source,'employee');assert.equal(row.qty_ordered,0);assert.equal(row.qty_received,0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM supplier_offers').get().n,0);assert.equal(res.body.job.partsStatus,'waiting');
});

test('work and labor start need current scope and cap; labor actions and manager corrections are audited',async t=>{
  const f=fixture(t);assert.equal((await patch(f,'in_progress')).status,409);assert.equal((await post(f,'labor',{action:'start'})).status,409);
  await f.authorize();const started=await post(f,'labor',{action:'start'});assert.equal(started.status,200,JSON.stringify(started.body));const sessionId=started.body.sessionId;
  assert.equal((await post(f,'labor',{action:'start'})).status,409);f.advance(125000);
  const paused=await post(f,'labor',{action:'pause',sessionId});assert.equal(paused.status,200);assert.equal(paused.body.job.laborSessions[0].seconds,125);
  assert.equal((await post(f,'labor',{action:'correct',sessionId,minutes:3,reason:'Correct rounding'})).status,403);
  const corrected=await post(f,'labor',{action:'correct',sessionId,minutes:3,reason:'Owner verified rounding'},f.owner);assert.equal(corrected.status,200);assert.equal(corrected.body.job.laborSessions[0].seconds,180);
  assert.equal((await post(f,'labor',{action:'finish',sessionId})).status,200);
  f.db.prepare('UPDATE work_orders SET estimate_total=101 WHERE id=1').run();assert.throws(()=>assertEmployeeWorkGate(f.db,1,'in_progress'),/authorization|cap/);
  assert.equal((await post(f,'labor',{action:'start'})).status,409);assert.equal(f.db.prepare("SELECT COUNT(*) n FROM employee_operation_events WHERE action='labor correction'").get().n,1);
});

test('progress conflicts reject stale edits; repair complete, QC, contact, payment and custody remain separate',async t=>{
  const f=fixture(t);await f.authorize();const before=(await f.request('/api/employee/jobs/1')).body.job;
  await post(f,'notes',{body:'A concurrent saved finding'});
  assert.equal((await f.request('/api/employee/jobs/1','PATCH',{version:before.version,progress:'repair_complete'})).status,409);
  assert.equal((await patch(f,'repair_complete')).status,200);
  assert.throws(()=>assertEmployeeReadyGate(f.db,1),/QC/);
  let qc=await post(f,'qc',{checklist:{...checklist,functionTestPassed:false},results:'Function test failed',exception:'Water test failed; needs manager decision'});assert.equal(qc.status,200);const qcId=qc.body.qcId;
  assert.equal((await patch(f,'ready',f.desk)).status,409);
  assert.equal((await post(f,`qc/${qcId}/review`,{decision:'approve',reason:'Manager documented test exception'})).status,403);
  assert.equal((await post(f,`qc/${qcId}/review`,{decision:'approve',reason:'Manager verified a documented acceptable exception'},f.owner)).status,200);
  assert.equal((await patch(f,'ready')).status,403);
  const ready=await patch(f,'ready',f.desk);assert.equal(ready.status,200,JSON.stringify(ready.body));assert.equal(ready.body.job.paymentStatus,'unpaid');assert.equal(ready.body.job.custodyStatus,'in_lot');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM notifications').get().n,0);
  let queues=(await f.request('/api/employee/queues','GET',undefined,f.desk)).body.queues;assert.equal(queues.readyUncontacted.length,1);assert.equal(queues.pickupPending.length,1);
  await post(f,'contact',{method:'phone',note:'Customer reached and discussed pickup'},f.desk);queues=(await f.request('/api/employee/queues','GET',undefined,f.desk)).body.queues;assert.equal(queues.readyUncontacted.length,0);assert.equal(queues.pickupPending.length,1);
  const copy=openDb(f.filename);assert.equal(copy.prepare('SELECT COUNT(*) n FROM employee_qc_checks').get().n,1);assert.equal(scopedEmployeeJob(copy,1,f.tech).qcStatus,'passed');copy.close();
});

test('further repair work invalidates passed QC and immutable evidence survives a new check',async t=>{
  const f=fixture(t);await f.authorize();await patch(f,'repair_complete');assert.equal((await post(f,'qc',{checklist,results:'Function test passed'})).status,200);assert.doesNotThrow(()=>assertEmployeeReadyGate(f.db,1));
  await patch(f,'in_progress');await patch(f,'repair_complete');assert.throws(()=>assertEmployeeReadyGate(f.db,1),/QC/);
  const detail=(await f.request('/api/employee/jobs/1')).body.job;assert.equal(detail.qcStatus,'stale');assert.equal(detail.qcChecks.length,1);
  assert.throws(()=>f.db.prepare('DELETE FROM employee_qc_checks').run(),/retained/);
});


test('legacy updates invalidate employee editors and resumed repair invalidates previous QC',async t=>{
  const f=fixture(t);await f.authorize();const old=(await f.request('/api/employee/jobs/1')).body.job;
  f.db.prepare("UPDATE work_orders SET next_action='Desk changed next action' WHERE id=1").run();
  assert.equal((await f.request('/api/employee/jobs/1','PATCH',{version:old.version,progress:'repair_complete'})).status,409);
  await patch(f,'repair_complete');await post(f,'qc',{checklist,results:'Synthetic final function test passed'});assert.doesNotThrow(()=>assertEmployeeReadyGate(f.db,1));
  f.db.prepare("UPDATE work_orders SET stage='In Progress' WHERE id=1").run();f.db.prepare("UPDATE work_orders SET stage='Quality Check' WHERE id=1").run();
  assert.throws(()=>assertEmployeeReadyGate(f.db,1),/QC/);
});

test('native retained evidence failure cannot fall back through a valid legacy approval bridge or evade cap',async t=>{
  const f=fixture(t);await f.authorize();
  assert.throws(()=>assertEmployeeWorkGate(f.db,1,'in_progress',{authorizationSummary:()=>({documents:[{kind:'repair_estimate',status:'completed'}],repairAuthorized:false})}),/authorization/);
  assert.throws(()=>assertEmployeeWorkGate(f.db,1,'in_progress',{authorizationSummary:()=>({documents:[{kind:'repair_estimate',status:'completed'}],repairAuthorized:true,approvedRepairCapCents:9999})}),/cap/);
});

test('only intentional desk previews enter sandbox outbox; real destinations and implicit sends are rejected',async t=>{
  const f=fixture(t,{communications:true}),requestKey=key(),body={requestKey,channel:'email',body:'Inspection is complete; please review the work estimate.',previewConfirmed:true};
  assert.equal((await post(f,'communications',body)).status,403);
  assert.equal((await post(f,'communications',{...body,previewConfirmed:false},f.desk)).status,400);
  f.db.prepare("UPDATE customers SET email='customer@example.com' WHERE id=1").run();assert.equal((await post(f,'communications',body,f.desk)).status,400);
  f.db.prepare("UPDATE customers SET email='customer@example.invalid' WHERE id=1").run();
  const first=await post(f,'communications',body,f.desk);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.communication.status,'sandbox_recorded');assert.equal(first.body.communication.providerAccepted,false);assert.equal(first.body.job.lastContactedAt,null);
  assert.equal((await post(f,'communications',body,f.desk)).body.replayed,true);const outbox=f.adapters.listOutbox();assert.equal(outbox.length,1);assert.equal(outbox[0].payload.message,body.body);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM notifications').get().n,0);
  const ordinary=fixture(t);assert.equal((await post(ordinary,'communications',{...body,requestKey:key()},ordinary.desk)).status,503);
});



test('retained historical running timer cannot strand a QC-passed job after time controls were removed',async t=>{
 const f=fixture(t);await f.authorize();await patch(f,'repair_complete');assert.equal((await post(f,'qc',{checklist,results:'Synthetic authorized work verified'})).status,200);
 f.db.prepare("INSERT INTO employee_labor_sessions(work_order_id,actor_id,mode,status,started_at,active_since,updated_at) VALUES(1,?,'repair','running',?,?,?)").run(f.tech.id,'2026-11-13T09:00:00Z','2026-11-13T09:00:00Z','2026-11-13T09:00:00Z');
 const retained=f.db.prepare('SELECT * FROM employee_labor_sessions WHERE work_order_id=1').get();assert.doesNotThrow(()=>assertEmployeeReadyGate(f.db,1));assert.deepEqual(f.db.prepare('SELECT * FROM employee_labor_sessions WHERE id=?').get(retained.id),retained);
 f.db.prepare('UPDATE work_orders SET estimate_total=200 WHERE id=1').run();assert.throws(()=>assertEmployeeReadyGate(f.db,1),/authorization|spending cap/i);
});

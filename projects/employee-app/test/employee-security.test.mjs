// Independent cross-module tests. Only new temporary, fictional SQLite data.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openDb} from '../src/db.mjs';
import {extendDatabase} from '../src/pos-extension.mjs';
import {installShopOps} from '../src/shop-ops.mjs';
import {employeeSigningRoutes,employeeAuthorizationSummary} from '../src/employee-signing.mjs';
import {employeeOperationsRoutes,assertEmployeeWorkGate,scopedEmployeeJob} from '../src/employee-operations.mjs';
import {installEmployeeSigning} from '../src/employee-signing.mjs';
import {installEmployeeOperations} from '../src/employee-operations.mjs';
import {installEmployeeIntake} from '../src/employee-intake.mjs';
import {installEmployeeMedia} from '../src/employee-media.mjs';

const key=()=>crypto.randomUUID();

test('additive employee migration on a copied synthetic legacy database preserves identities, money and existing records on rerun',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'employee-copied-migration-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const source=path.join(directory,'synthetic-pre-employee.sqlite'),copy=path.join(directory,'migration-copy.sqlite');
 const old=openDb(source);extendDatabase(old);installShopOps(old);
 old.prepare("INSERT INTO users(username,password_hash,salt,role) VALUES('fictional-migration-owner','fictional','fictional','owner')").run();
 old.prepare("INSERT INTO customers(name,phone) VALUES('Fictional migration customer','+14805550193')").run();
 old.prepare("INSERT INTO vehicles(customer_id,make,model,vin) VALUES(1,'Fictional','Migration machine','SYNTHETIC-MIGRATION-VIN')").run();
 old.prepare("INSERT INTO work_orders(customer_id,vehicle_id,customer_name,estimate_total,paid_total,balance) VALUES(1,1,'Fictional migration customer',125,25,100)").run();
 old.prepare("INSERT INTO pos_payments(work_order_id,method,amount_cents,idempotency_key,verified_by) VALUES(1,'cash',2500,'synthetic-migration-payment-key',1)").run();
 old.prepare("INSERT INTO notes(work_order_id,body,author) VALUES(1,'Existing synthetic technician evidence','fictional-migration-owner')").run();
 const tables=['customers','vehicles','work_orders','pos_payments','notes','users'];
 const before=Object.fromEntries(tables.map(table=>[table,old.prepare(`SELECT * FROM ${table} ORDER BY id`).all()]));
 old.exec('PRAGMA wal_checkpoint(TRUNCATE)');old.close();fs.copyFileSync(source,copy);
 const originalHash=crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
 const db=openDb(copy);
 try{
  for(let pass=0;pass<2;pass++){installEmployeeIntake(db);installEmployeeSigning(db);installEmployeeOperations(db);installEmployeeMedia(db);}
  for(const table of tables){const columns=Object.keys(before[table][0]);const after=db.prepare(`SELECT ${columns.join(',')} FROM ${table} ORDER BY id`).all();assert.deepEqual(after,before[table],table+' changed during additive migration');}
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{db.close();}
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex'),originalHash);
});

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'employee-independent-security-'));
 const db=openDb(path.join(root,'synthetic.sqlite'));extendDatabase(db);installShopOps(db);
 t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
 const add=(username,role)=>{const id=Number(db.prepare('INSERT INTO users(username,password_hash,salt,role,display_name) VALUES(?,?,?,?,?)').run(username,'fictional-only','fictional-only',role,username).lastInsertRowid);return {id,username,role};};
 const desk=add('synthetic-front-desk','service_writer'),tech=add('synthetic-technician','technician'),wrong=add('synthetic-other-technician','technician');
 const customer=Number(db.prepare("INSERT INTO customers(name,phone) VALUES('Synthetic Security Customer','+14805550199')").run().lastInsertRowid);
 const vehicle=Number(db.prepare("INSERT INTO vehicles(customer_id,make,model,vin) VALUES(?,'Fictional','Test machine','FICTIONAL-SECURITY-UNIT')").run(customer).lastInsertRowid);
 const id=Number(db.prepare("INSERT INTO work_orders(customer_id,vehicle_id,customer_name,unit_label,complaint,authorized_work,estimate_total,balance,assigned_user_id) VALUES(?,?,'Synthetic Security Customer','Fictional test machine','Synthetic vibration','Inspect vibration',100,100,?)").run(customer,vehicle,tech.id).lastInsertRowid);
 let actor=desk,clock=Date.now(),handoffs=0;
 const json=(res,status,body)=>Object.assign(res,{status,body});
 const signing=employeeSigningRoutes({db,currentUser:()=>actor,json,readBody:async req=>req.body,uploadDir:path.join(root,'uploads'),now:()=>clock,onHandoff:()=>{handoffs++;}});
 const operations=employeeOperationsRoutes({db,currentUser:()=>actor,json,readBody:async req=>{if(req.wait)await req.wait;return req.body;},now:()=>clock});
 const call=async(route,p,method='GET',body={},token,wait)=>{const res={},url=new URL(p,'http://test.local');const handled=await route({method,body,wait,headers:token?{authorization:'Bearer '+token}:{}},res,url.pathname,url);assert.equal(handled,true);return res;};
 const create=async(kind='repair_estimate')=>{actor=desk;const revision=db.prepare('SELECT revision FROM work_orders WHERE id=?').get(id).revision;const res=await call(signing,'/api/employee/signing/documents','POST',{workOrderId:id,kind,scope:'Inspect vibration',expectedRevision:revision,requestKey:key()});assert.equal(res.status,201,JSON.stringify(res.body));return res.body.document;};
 const capability=async doc=>{actor=desk;const res=await call(signing,`/api/employee/signing/documents/${doc.id}/session`,'POST');assert.equal(res.status,201,JSON.stringify(res.body));return res.body.url.split('#')[1];};
 const accept=async(doc,token,extra={})=>call(signing,'/api/employee/signing/session/complete','POST',{signerName:'Synthetic Customer',signerAuthority:'Machine owner',agree:true,snapshotSha256:doc.snapshotSha256,signature:{method:'typed',text:'Synthetic Customer'},requestKey:key(),...extra},token);
 const signed=async()=>{const doc=await create(),token=await capability(doc);assert.equal((await accept(doc,token)).status,200);return {doc,token};};
 return {db,root,id,vehicle,desk,tech,wrong,signing,operations,call,create,capability,accept,signed,setActor:u=>actor=u,advance:ms=>clock+=ms,get handoffs(){return handoffs;}};
}

test('one current signed scope bridges native authorization into technician work gates; price changes invalidate it',async t=>{
 const f=fixture(t);assert.throws(()=>assertEmployeeWorkGate(f.db,f.id,'in_progress'),/authorization/);
 const {doc,token}=await f.signed();
 assert.equal(f.handoffs,1);assert.equal(employeeAuthorizationSummary(f.db,f.id).repairAuthorized,true);
 assert.equal(employeeAuthorizationSummary(f.db,f.id).approvedRepairCapCents,10000);
 assert.equal(assertEmployeeWorkGate(f.db,f.id,'in_progress'),true);
 assert.equal((await f.accept(doc,token)).status,410);
 f.db.prepare('UPDATE work_orders SET estimate_total=101 WHERE id=?').run(f.id);
 assert.equal(employeeAuthorizationSummary(f.db,f.id).repairAuthorized,false);
 assert.throws(()=>assertEmployeeWorkGate(f.db,f.id,'in_progress'),/authorization/);
 assert.equal(f.db.prepare('SELECT status FROM employee_signing_documents WHERE id=?').get(doc.id).status,'completed');
 assert.equal(f.db.prepare('SELECT signed_record_json FROM employee_signing_documents WHERE id=?').get(doc.id).signed_record_json.includes('Synthetic Customer'),true);
});

test('voiding a native repair approval revokes its retained legacy bridge and immediately blocks work',async t=>{
 const f=fixture(t),{doc}=await f.signed();f.setActor(f.desk);
 const res=await f.call(f.signing,`/api/employee/signing/documents/${doc.id}/void`,'POST',{reason:'Synthetic customer withdrew repair authorization'});
 assert.equal(res.status,200);assert.equal(employeeAuthorizationSummary(f.db,f.id).repairAuthorized,false);
 assert.ok(f.db.prepare('SELECT revoked_at FROM approvals WHERE id=(SELECT approval_id FROM employee_signing_documents WHERE id=?)').get(doc.id).revoked_at);
 assert.throws(()=>assertEmployeeWorkGate(f.db,f.id,'repair_complete'),/authorization/);
});

test('presented snapshot tampering and changed work before acceptance fail without retaining a signature',async t=>{
 const f=fixture(t),doc=await f.create(),token=await f.capability(doc);
 assert.equal((await f.accept(doc,token,{snapshotSha256:'0'.repeat(64)})).status,409);
 f.db.prepare("UPDATE work_orders SET complaint='Changed scope after presentation' WHERE id=?").run(f.id);
 assert.equal((await f.accept(doc,token)).status,409);
 const row=f.db.prepare('SELECT status,signed_record_json FROM employee_signing_documents WHERE id=?').get(doc.id);
 assert.equal(row.status,'pending');assert.equal(row.signed_record_json,'');
});

test('signing capabilities expire after inactivity and refreshing their view does not extend inactivity',async t=>{
 const f=fixture(t),doc=await f.create('diagnostic_authorization'),token=await f.capability(doc);
 f.advance(119000);assert.equal((await f.call(f.signing,'/api/employee/signing/session','GET',{},token)).status,200);
 f.advance(1000);assert.equal((await f.call(f.signing,'/api/employee/signing/session','GET',{},token)).status,410);
 assert.equal((await f.accept(doc,token)).status,410);
});

test('intake acknowledgment cannot be presented before the completed condition check-in',async t=>{
 const f=fixture(t),revision=f.db.prepare('SELECT revision FROM work_orders WHERE id=?').get(f.id).revision;
 const result=await f.call(f.signing,'/api/employee/signing/documents','POST',{workOrderId:f.id,kind:'intake_acknowledgment',scope:'Synthetic condition acknowledgment',expectedRevision:revision,requestKey:key()});
 assert.equal(result.status,409);assert.match(result.body.error,/condition check-in/);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM employee_signing_documents').get().n,0);
});

test('customer session snapshot excludes employee identity and exact private record cannot be read by technicians',async t=>{
 const f=fixture(t),doc=await f.create(),token=await f.capability(doc);
 f.setActor(null);const exposed=await f.call(f.signing,'/api/employee/signing/session','GET',{},token);
 assert.equal(exposed.status,200);assert.equal(Object.hasOwn(exposed.body.document.snapshot,'employee'),false);
 const completed=await f.accept(doc,token);assert.equal(completed.status,200);
 assert.equal(Object.hasOwn(completed.body.record.snapshot,'employee'),false);
 assert.equal(Object.hasOwn(completed.body.record.signature,'employee'),false);
 for(const actor of [null,f.tech,f.wrong]){f.setActor(actor);const res=await f.call(f.signing,`/api/employee/signing/documents/${doc.id}/record`);assert.equal(res.status,actor?403:401);}
 f.setActor(f.wrong);assert.throws(()=>scopedEmployeeJob(f.db,f.id,f.wrong),/assigned/);
});

test('accepted evidence and audit rows cannot silently change through ordinary database writes',async t=>{
 const f=fixture(t),{doc}=await f.signed();
 for(const statement of ["UPDATE employee_signing_documents SET snapshot_json='{}' WHERE id=?","UPDATE employee_signing_documents SET signed_record_json='{}' WHERE id=?",'DELETE FROM employee_signing_documents WHERE id=?'])assert.throws(()=>f.db.prepare(statement).run(doc.id),/immutable|retained/);
 assert.throws(()=>f.db.prepare("UPDATE employee_signing_events SET detail_json='{}' WHERE document_id=?").run(doc.id),/immutable/);
 const row=f.db.prepare('SELECT document_name FROM employee_signing_documents WHERE id=?').get(doc.id);
 const file=path.join(f.root,'uploads',row.document_name);
 assert.equal(fs.existsSync(file),true);
 fs.appendFileSync(file,'\nSynthetic tamper');f.setActor(f.desk);
 assert.equal((await f.call(f.signing,`/api/employee/signing/documents/${doc.id}/document`)).status,409);
 assert.equal(employeeAuthorizationSummary(f.db,f.id).repairAuthorized,false);
 assert.throws(()=>assertEmployeeWorkGate(f.db,f.id,'in_progress'),/authorization/);
});

test('simultaneous technician edits preserve the winning version and reject a stale delayed request',async t=>{
 const f=fixture(t);await f.signed();f.setActor(f.tech);
 const current=scopedEmployeeJob(f.db,f.id,f.tech);let release;
 const wait=new Promise(resolve=>release=resolve);
 const delayed=f.call(f.operations,`/api/employee/jobs/${f.id}`,'PATCH',{version:current.version,progress:'in_progress',nextAction:'Stale action'},null,wait);
 const first=await f.call(f.operations,`/api/employee/jobs/${f.id}`,'PATCH',{version:current.version,progress:'in_progress',nextAction:'Winning action'});
 assert.equal(first.status,200);release();assert.equal((await delayed).status,409);
 assert.equal(scopedEmployeeJob(f.db,f.id,f.tech).nextAction,'Winning action');
});


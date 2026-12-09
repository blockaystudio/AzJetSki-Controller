import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openDb} from '../src/db.mjs';
import {extendDatabase} from '../src/pos-extension.mjs';
import {installShopOps} from '../src/shop-ops.mjs';
import {vehicleCheckinRoutes,checkinChecklist,readVehicleCheckinSnapshot} from '../src/vehicle-checkin.mjs';
import {checkinCompletionReady,checkinDraftValues,checkinShopTime} from '../public/vehicle-checkin.js';
const key=()=>crypto.randomUUID();
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA9sAAAAASUVORK5CYII=';
function fixture(t,{employeeEnabled=true,prepareImage,commitImage}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'employee-checkin-')),filename=path.join(root,'app.sqlite');
  const db=openDb(filename);extendDatabase(db);installShopOps(db);
  const user=role=>{const id=Number(db.prepare('INSERT INTO users(username,password_hash,salt,role) VALUES(?,?,?,?)').run('synthetic-'+role,crypto.randomBytes(32).toString('hex'),crypto.randomBytes(16).toString('hex'),role).lastInsertRowid);return db.prepare('SELECT * FROM users WHERE id=?').get(id);};
  const owner=user('owner'),desk=user('service_writer'),tech=user('technician');let actor=owner;
  db.exec("INSERT INTO customers(id,name,phone,email) VALUES(1,'Synthetic Customer','+16025550101','customer@example.invalid');INSERT INTO vehicles(id,customer_id,make,model,hin) VALUES(1,1,'Synthetic','PWC','SYNTHETIC-HIN');");
  const addJob=()=>Number(db.prepare("INSERT INTO work_orders(customer_id,vehicle_id,ref_number,complaint,assigned_user_id,estimate_total,labor_total,balance) VALUES(1,1,?,'Synthetic service request',?,100,100,100)").run('SYNTHETIC-'+key(),tech.id).lastInsertRowid),job=addJob();
  let commits=0;
  const saveImage=photo=>{commits++;return Number(db.prepare('INSERT INTO media(work_order_id,scope,original_name,stored_name,mime_type,size_bytes,caption,customer_visible,uploaded_by) VALUES(?,?,?,?,?,?,?,?,?)').run(photo.workOrderId,'checkin',photo.filename,key(),photo.mimeType,67,photo.caption,0,photo.userId).lastInsertRowid);};
  const route=vehicleCheckinRoutes({db,currentUser:()=>actor,json:(res,status,value)=>{res.status=status;res.value=value;},readBody:async req=>{if(req.wait)await req.wait;return req.body;},saveImage,prepareImage,commitImage:commitImage?prepared=>commitImage(prepared,saveImage):undefined,employeeEnabled});
  const call=async(p,method='GET',body={},wait)=>{const url=new URL(p,'http://synthetic.invalid'),res={};assert.equal(await route({method,body,wait},res,url.pathname,url),true);return res;};
  const create=async(workOrderId=job)=>{const r=await call('/api/vehicle-checkins','POST',{workOrderId,customerId:1,vehicleId:1,requestKey:key()});assert.ok([200,201].includes(r.status),JSON.stringify(r));return r.value.checkin;};
  const save=async(row,extra={})=>{const r=await call(`/api/vehicle-checkins/${row.id}`,'PATCH',{version:row.version,lotLocation:'Front lot',keysTag:'Synthetic key',conditionNotes:'Synthetic condition notes; items explicitly unknown.',checklist:Object.fromEntries((row.configuration?.checklist||checkinChecklist).map(item=>[item.key,true])),...extra});assert.equal(r.status,200,JSON.stringify(r));return r.value.checkin;};
  const complete=(row,extra={})=>call(`/api/vehicle-checkins/${row.id}/complete`,'POST',{version:row.version,requestKey:key(),...extra});
  const photo=row=>call(`/api/vehicle-checkins/${row.id}/photos`,'POST',{requestKey:key(),filename:'synthetic.png',mimeType:'image/png',dataBase64:png,caption:'Synthetic condition photo'});
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  return {db,root,filename,owner,desk,tech,job,addJob,create,save,complete,photo,call,setActor:value=>actor=value,get commits(){return commits;}};
}

test('employee metadata preserves explicit unknowns, validates relevant observations and keeps technician context private',async t=>{
  const f=fixture(t);let row=await f.create();assert.equal(row.metadata.trailer.status,'unknown');assert.equal(row.metadata.fuel.status,'unknown');
  const invalid=await f.call(`/api/vehicle-checkins/${row.id}`,'PATCH',{version:row.version,metadata:{fuel:{status:'observed'}}});assert.equal(invalid.status,400);
  row=await f.save(row,{metadata:{trailer:{status:'present',details:'Synthetic white trailer'},accessories:'Cover and straps',itemsLeft:'No loose items',representative:{type:'representative',name:'Jordan Example',authority:'Synthetic owner authorized drop-off'},fuel:{status:'observed',observation:'Gauge approximately half'},battery:{status:'not_applicable'}}});
  const partial=await f.call(`/api/vehicle-checkins/${row.id}`,'PATCH',{version:row.version,metadata:{itemsLeft:'Synthetic helmet'}});assert.equal(partial.status,200);assert.equal(partial.value.checkin.metadata.trailer.details,'Synthetic white trailer');assert.equal(partial.value.checkin.metadata.representative.name,'Jordan Example');
  f.setActor(f.tech);const context=await f.call(`/api/vehicle-checkins/context?workOrderId=${f.job}`);assert.equal(context.status,200);assert.equal(context.value.job.estimate_total,undefined);assert.equal(context.value.customer.phone,undefined);assert.equal(context.value.customer.email,undefined);
});

test('owner checklist configuration is versioned and each draft freezes its starting requirements',async t=>{
  const f=fixture(t),first=await f.create();f.setActor(f.desk);assert.equal((await f.call('/api/vehicle-checkins/settings')).status,403);f.setActor(f.owner);
  const initial=await f.call('/api/vehicle-checkins/settings');const items=[...initial.value.configuration.checklist,{key:'safetyLanyard',label:'Record safety lanyard status',required:true},{key:'registrationSeen',label:'Registration reviewed if available',required:false}];
  const change=await f.call('/api/vehicle-checkins/settings','PATCH',{version:1,checklist:items});assert.equal(change.status,200);assert.equal(change.value.configuration.version,2);assert.equal(change.value.configuration.minimumPhotos,2);
  assert.equal((await f.call('/api/vehicle-checkins/settings','PATCH',{version:1,checklist:items})).status,409);
  const old=(await f.call(`/api/vehicle-checkins/${first.id}`)).value.checkin;assert.equal(old.configuration.version,1);assert.equal(old.configuration.checklist.length,4);
  const second=await f.create(f.addJob());assert.equal(second.configuration.version,2);assert.equal(second.configuration.checklist.length,6);
  const context=await f.call(`/api/vehicle-checkins/context?workOrderId=${second.work_order_id}`);assert.equal(context.value.checklist.length,6);
});

test('zero photos require a specific saved reason and explicit employee attestation; snapshot claims no fake photos',async t=>{
  const f=fixture(t);let row=await f.create();assert.throws(()=>readVehicleCheckinSnapshot(f.db,f.job),/Complete/);
  row=await f.save(row);assert.equal((await f.complete(row)).status,400);
  row=await f.save(row,{evidenceSkipReason:'Camera permission denied on this test phone; customer chose written condition record'});
  assert.equal((await f.complete(row)).status,400);const requestKey=key();const done=await f.complete(row,{requestKey,attestSkippedEvidence:true});assert.equal(done.status,200,JSON.stringify(done));
  const snapshot=readVehicleCheckinSnapshot(f.db,f.job);assert.equal(snapshot.photos.length,0);assert.equal(snapshot.photoEvidence.savedCount,0);assert.equal(snapshot.photoEvidence.skipped,true);assert.equal(snapshot.photoEvidence.staffAttested,true);assert.match(snapshot.evidenceSkipReason,/Camera permission/);assert.equal(snapshot.snapshotSha256.length,64);assert.equal(snapshot.employee,undefined);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,0);assert.equal(f.db.prepare('SELECT completed_by FROM vehicle_checkins').get().completed_by,f.owner.id);
  const audit=f.db.prepare("SELECT actor,detail FROM audit_log WHERE action='Vehicle check-in evidence attested'").get();assert.equal(audit.actor,f.owner.username);assert.equal(JSON.parse(audit.detail).photoCount,0);
  assert.equal((await f.complete(row,{requestKey,attestSkippedEvidence:true})).value.replayed,true);
  assert.throws(()=>f.db.prepare("UPDATE vehicle_checkins SET metadata_json='{}' WHERE id=?").run(row.id),/retained/);
});

test('required checklist exceptions and representative identity must be explicit before completion',async t=>{
  const f=fixture(t);let row=await f.create();row=await f.save(row,{metadata:{representative:{type:'representative',name:'J',authority:''}},evidenceSkipReason:'Synthetic device camera unavailable',checklist:{identityConfirmed:true,exteriorReviewed:false,belongingsRecorded:true,keysRecorded:true}});
  assert.equal((await f.complete(row,{attestSkippedEvidence:true})).status,400);
  row=await f.save(row,{metadata:{representative:{type:'representative',name:'Jordan Example',authority:'Owner gave drop-off permission'}},checklist:{identityConfirmed:true,exteriorReviewed:false,belongingsRecorded:true,keysRecorded:true},checklistSkipReasons:{exteriorReviewed:'Unsafe to remove synthetic locked cover during test'}});
  const done=await f.complete(row,{attestSkippedEvidence:true});assert.equal(done.status,200,JSON.stringify(done));
  const snapshot=readVehicleCheckinSnapshot(f.db,f.job),item=snapshot.checklist.items.find(i=>i.key==='exteriorReviewed');assert.equal(item.checked,false);assert.match(item.skipReason,/Unsafe/);assert.equal(snapshot.metadata.representative.authority,'Owner gave drop-off permission');
});

test('two actual saved photos satisfy the baseline without an exception and completed metadata remains durable',async t=>{
  const f=fixture(t);let row=await f.save(await f.create(),{metadata:{trailer:{status:'none'},accessories:'None',itemsLeft:'None'}});
  assert.equal((await f.photo(row)).status,201);assert.equal((await f.photo(row)).status,201);const done=await f.complete(row);assert.equal(done.status,200,JSON.stringify(done));
  const snapshot=readVehicleCheckinSnapshot(f.db,f.job);assert.equal(snapshot.photoEvidence.skipped,false);assert.equal(snapshot.photoEvidence.staffAttested,false);assert.equal(snapshot.photos.length,2);
  const reopened=openDb(f.filename);assert.deepEqual(readVehicleCheckinSnapshot(reopened,f.job),snapshot);reopened.close();
});

test('employee documentation can attach pre-work-order custody without changing the actual arrival time',async t=>{
  const f=fixture(t);f.db.prepare("INSERT INTO unit_custody(vehicle_id,status,checked_in_at,lot_location,keys_tag) VALUES(1,'in_lot','2026-10-01 10:00:00','Front lot','PRE-JOB')").run();
  let row=await f.save(await f.create(),{evidenceSkipReason:'Synthetic pre-job custody scenario has no actual machine photos'});
  assert.equal((await f.complete(row,{attestSkippedEvidence:true})).status,200);const custody=f.db.prepare('SELECT * FROM unit_custody').get();assert.equal(custody.work_order_id,f.job);assert.equal(custody.checked_in_at,'2026-10-01 10:00:00');assert.equal(f.db.prepare('SELECT action FROM custody_events').get().action,'check_in_documented');
});

test('photo decoder completion cannot attach evidence after another request finalizes check-in',async t=>{
  let release;const waiting=new Promise(resolve=>release=resolve);
  const f=fixture(t,{prepareImage:async photo=>{await waiting;return photo;},commitImage:(prepared,save)=>save(prepared)});
  const row=await f.save(await f.create(),{evidenceSkipReason:'Synthetic concurrent finalization uses written evidence exception'});
  const uploading=f.photo(row);await new Promise(resolve=>setImmediate(resolve));assert.equal((await f.complete(row,{attestSkippedEvidence:true})).status,200);release();assert.equal((await uploading).status,409);assert.equal(f.commits,0);
});

test('employee readiness accepts explicit attested exceptions while legacy mode keeps strict photo requirements',()=>{
  const values=checkinDraftValues({lot_location:'Front lot',keys_tag:'TEST',condition_notes:'Synthetic',metadata:{},checklist:{identityConfirmed:true},evidenceSkipReason:'Synthetic device cannot capture photos'});
  assert.equal(checkinCompletionReady(values,0,['identityConfirmed'],{employeeMode:true}),false);
  values.attestSkippedEvidence=true;assert.equal(checkinCompletionReady(values,0,['identityConfirmed'],{employeeMode:true}),true);assert.equal(checkinCompletionReady(values,0,['identityConfirmed']),false);
});


test('check-in display uses Phoenix shop time across UTC day boundaries and leaves server timestamps intact',()=>{
  const serverTimestamp='2026-11-13T06:11:29.379Z';
  assert.match(checkinShopTime(serverTimestamp),/Nov 12, 2026/);assert.match(checkinShopTime(serverTimestamp),/11:11 PM MST/);
  assert.equal(checkinShopTime('2026-11-13 06:11:29.379'),checkinShopTime(serverTimestamp));
  assert.equal(serverTimestamp,'2026-11-13T06:11:29.379Z');assert.equal(checkinShopTime('not-a-date'),'Not recorded');
});


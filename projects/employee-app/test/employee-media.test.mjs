import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Writable} from 'node:stream';
import sharp from 'sharp';
import {openDb} from '../src/db.mjs';
import {extendDatabase} from '../src/pos-extension.mjs';
import {installShopOps} from '../src/shop-ops.mjs';
import {vehicleCheckinRoutes} from '../src/vehicle-checkin.mjs';
import {createEmployeeImageStore,employeeMediaRoutes,processEmployeeImage,employeeMediaLimits,employeeMediaCapabilities} from '../src/employee-media.mjs';

const key=()=>crypto.randomUUID();
const image=async(format='png',options={})=>sharp({create:{width:24,height:12,channels:3,background:'#376fa8',...options}})[format]().toBuffer();
const input=async(extra={})=>({requestKey:key(),filename:'photo.png',mimeType:'image/png',dataBase64:(await image()).toString('base64'),category:'diagnostic',...extra});
function fixture(t,{limits=employeeMediaLimits}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'employee-media-')),dbFile=path.join(dir,'test.sqlite'),uploads=path.join(dir,'uploads');
  let db=openDb(dbFile);extendDatabase(db);installShopOps(db);
  const addUser=(name,role)=>({id:Number(db.prepare('INSERT INTO users(username,password_hash,salt,role) VALUES(?,?,?,?)').run(name,'fictional-hash','fictional-salt',role).lastInsertRowid),username:name,role});
  const owner=addUser('fictional-owner','owner'),tech=addUser('fictional-tech','technician'),other=addUser('fictional-other','technician'),advisor=addUser('fictional-advisor','advisor');
  const customer=Number(db.prepare("INSERT INTO customers(name) VALUES('Fictional Media Customer')").run().lastInsertRowid);
  const vehicle=Number(db.prepare("INSERT INTO vehicles(customer_id,make,model) VALUES(?,'Yamaha','Fictional VX')").run(customer).lastInsertRowid);
  const addJob=(assigned=tech)=>Number(db.prepare("INSERT INTO work_orders(customer_id,vehicle_id,ref_number,assigned_user_id) VALUES(?,?,'FICTIONAL-MEDIA',?)").run(customer,vehicle,assigned.id).lastInsertRowid);
  const job=addJob(),secondJob=addJob(),otherJob=addJob(other);
  let user=owner,store,route;
  const canAccessJob=(actor,id)=>actor.role!=='technician'||db.prepare('SELECT assigned_user_id FROM work_orders WHERE id=?').get(id)?.assigned_user_id===actor.id;
  const json=(res,status,value)=>{res.status=status;res.value=value;};
  const readBody=async req=>{if(req.wait)await req.wait;return req.body;};
  const wire=()=>{store=createEmployeeImageStore({db,uploadDir:uploads,limits});route=employeeMediaRoutes({db,currentUser:()=>user,json,readBody,uploadDir:uploads,canAccessJob,store});};wire();
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const call=async(endpoint,method='GET',body={},res={},wait)=>{const url=new URL(endpoint,'http://media.test');assert.equal(await route({method,body,wait},res,url.pathname,url),true);return res;};
  const upload=async(extra={})=>call(`/api/employee/jobs/${job}/media`,'POST',await input(extra));
  const reopen=()=>{db.close();db=openDb(dbFile);wire();};
  const checkin=overrides=>vehicleCheckinRoutes({db,currentUser:()=>user,json,readBody,canAccessJob,prepareImage:store.prepareImage,commitImage:store.commitImage,...overrides});
  return {get db(){return db;},get store(){return store;},owner,tech,other,advisor,customer,vehicle,job,secondJob,otherJob,uploads,call,upload,reopen,checkin,setUser:value=>user=value};
}
function receiver(){const chunks=[];const res=new Writable({write(chunk,encoding,done){chunks.push(Buffer.from(chunk));done();}});res.writeHead=(status,headers)=>{res.status=status;res.headers=headers;};res.bytes=()=>Buffer.concat(chunks);return res;}

test('real decoder accepts JPEG PNG WebP, rotates display and strips metadata while retaining original',async()=>{
  for(const format of ['jpeg','png','webp']){
    const bytes=await image(format),processed=await processEmployeeImage({filename:`../${format}.exe`,mimeType:`image/${format}`,dataBase64:bytes.toString('base64')});
    assert.deepEqual(processed.original,bytes);assert.equal(processed.originalName,`${format}.exe`);assert.equal(processed.width,24);assert.equal(processed.height,12);
    assert.equal((await sharp(processed.display).metadata()).exif,undefined);
  }
  const jpeg=await sharp({create:{width:18,height:8,channels:3,background:'#00bb88'}}).withMetadata({orientation:6,exif:{IFD0:{Copyright:'Fictional evidence fixture'}}}).jpeg().toBuffer();
  const processed=await processEmployeeImage({filename:'iphone.jpg',mimeType:'image/jpeg',dataBase64:jpeg.toString('base64')});
  assert.equal(processed.width,8);assert.equal(processed.height,18);assert.equal((await sharp(jpeg).metadata()).orientation,6);
  const display=await sharp(processed.display).metadata();assert.equal(display.orientation,undefined);assert.equal(display.exif,undefined);assert.equal(display.xmp,undefined);assert.equal(display.iptc,undefined);
});

test('server rejects executable, mislabeled, truncated, animated, oversized, invalid base64 and excessive dimensions',async()=>{
  const png=await image();
  const rejects=async(value,status,code,limits)=>assert.rejects(processEmployeeImage(value,limits?{limits}:undefined),error=>error.status===status&&(!code||error.code===code));
  await rejects({mimeType:'image/svg+xml',dataBase64:Buffer.from('<svg/>').toString('base64')},415,'unsupported_image_type');
  await rejects({mimeType:'image/png',dataBase64:Buffer.from('#!/bin/sh\necho unsafe').toString('base64')},415,'invalid_image');
  await rejects({mimeType:'image/jpeg',dataBase64:png.toString('base64')},415,'mime_mismatch');
  await rejects({mimeType:'image/png',dataBase64:png.subarray(0,32).toString('base64')},415,'invalid_image');
  await rejects({mimeType:'image/png',dataBase64:'%%%='},400,'invalid_image');
  await rejects({mimeType:'image/png',dataBase64:`data:image/jpeg;base64,${png.toString('base64')}`},415,'mime_mismatch');
  await rejects({mimeType:'image/png',dataBase64:png.toString('base64')},413,'image_too_large',{...employeeMediaLimits,maxBytes:10});
  await rejects({mimeType:'image/png',dataBase64:png.toString('base64')},413,'image_dimensions',{...employeeMediaLimits,maxDimension:10});
  await rejects({mimeType:'image/png',dataBase64:(await image('png',{width:101,height:101})).toString('base64')},413,'image_dimensions',{...employeeMediaLimits,maxPixels:10000});
  const animated=await sharp(Buffer.concat([Buffer.alloc(8*8*3,80),Buffer.alloc(8*8*3,180)]),{raw:{width:8,height:16,channels:3,pageHeight:8}}).webp({loop:0,delay:[100,100]}).toBuffer();
  await rejects({mimeType:'image/webp',dataBase64:animated.toString('base64')},415,'multi_image');
});

test('HEIC decoder capability and explicit conversion fallback are honest',async()=>{
  const fake=Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypheic'),Buffer.alloc(32)]);
  await assert.rejects(processEmployeeImage({mimeType:'image/heic',dataBase64:fake.toString('base64')}),error=>error.status===415&&error.code==='heic_conversion_required'&&/gallery/.test(error.message));
  const caps=employeeMediaCapabilities();assert.ok(['conversion_required','decode_available'].includes(caps.heic));assert.equal(caps.customerVisibilitySendsMessage,false);
});

test('upload is private, durable, byte-retaining, safely named, attributable and idempotent by request and scoped original hash',async t=>{
  const f=fixture(t),body=await input({filename:'../../private/unsafe<script>.png'}),url=`/api/employee/jobs/${f.job}/media`;
  const first=await f.call(url,'POST',body);assert.equal(first.status,201,JSON.stringify(first.value));const m=first.value.media;
  assert.equal(m.visibility,'internal');assert.equal(m.uploadedBy,f.owner.id);assert.equal(m.vehicleId,f.vehicle);assert.equal(m.filename,'unsafe_script_.png');assert.equal(first.value.notificationSent,false);
  const record=f.store.row(m.id);assert.ok(/^[a-f0-9-]+\.webp$/.test(record.stored_name));if(process.platform==='win32')assert.ok(fs.statSync(f.store.originalDir).isDirectory());else assert.equal(fs.statSync(f.store.originalDir).mode&0o777,0o700);
  const original=fs.readFileSync(path.join(f.store.originalDir,record.original_stored_name));assert.deepEqual(original,Buffer.from(body.dataBase64,'base64'));if(process.platform==='win32')assert.ok(fs.statSync(path.join(f.store.originalDir,record.original_stored_name)).isFile());else assert.equal(fs.statSync(path.join(f.store.originalDir,record.original_stored_name)).mode&0o777,0o600);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM notifications').get().n,0);
  const retry=await f.call(url,'POST',body);assert.equal(retry.status,200);assert.equal(retry.value.media.id,m.id);assert.equal(retry.value.replayed,true);
  const duplicate=await f.call(url,'POST',{...body,requestKey:key(),caption:'same original'});assert.equal(duplicate.value.media.id,m.id);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,1);
  assert.equal((await f.call(url,'POST',{...body,caption:'changed retry'})).status,409);
  const otherCategory=await f.call(url,'POST',{...body,requestKey:key(),category:'qc'});assert.equal(otherCategory.status,201);
  f.setUser(f.tech);const otherEmployee=await f.call(url,'POST',{...body,requestKey:key()});assert.equal(otherEmployee.status,201);
  f.reopen();assert.equal((await f.call(url)).value.media.length,3);assert.ok(f.store.row(m.id).original_sha256);
});

test('wrong employees, stale sessions, mismatched vehicle and malformed input are denied',async t=>{
  const f=fixture(t),url=`/api/employee/jobs/${f.job}/media`;
  f.setUser(null);assert.equal((await f.call(url)).status,401);
  f.setUser(f.other);assert.equal((await f.call(url)).status,403);assert.equal((await f.upload()).status,403);
  f.setUser({...f.owner,role:'parts'});assert.equal((await f.call(url)).status,403);
  f.setUser(f.tech);assert.equal((await f.upload({vehicleId:f.vehicle+999})).status,409);
  assert.equal((await f.upload({requestKey:'short'})).status,400);assert.equal((await f.upload({visibility:'public'})).status,400);assert.equal((await f.upload({customerVisible:true})).status,400);
  f.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.tech.id);assert.equal((await f.call(url)).status,403);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,0);
});

test('private original access is limited and display download never returns the original metadata',async t=>{
  const f=fixture(t),saved=await f.upload(),id=saved.value.media.id,original=`/api/employee/media/${id}/original`;
  f.setUser(f.advisor);assert.equal((await f.call(original)).status,403);
  f.setUser(f.other);assert.equal((await f.call(original)).status,403);
  f.setUser(f.tech);const res=receiver(),finished=new Promise(resolve=>res.once('finish',resolve));await f.call(original,'GET',{},res);await finished;
  assert.equal(res.status,200);assert.equal(res.headers['cache-control'],'private,no-store');assert.match(res.headers['content-disposition'],/attachment/);assert.deepEqual(res.bytes(),await image());
  const display=receiver(),done=new Promise(resolve=>display.once('finish',resolve));await f.call(`/api/employee/media/${id}/display`,'GET',{},display);await done;assert.equal(display.headers['content-type'],'image/webp');assert.equal((await sharp(display.bytes()).metadata()).exif,undefined);
});

test('correction retains original evidence, checks version and both assignments, and appends immutable audit',async t=>{
  const f=fixture(t),saved=await f.upload(),m=saved.value.media,id=m.id,endpoint=`/api/employee/media/${id}/corrections`;
  f.setUser(f.tech);assert.equal((await f.call(endpoint,'POST',{requestKey:key(),reason:'Wrong repair selected',version:m.version,workOrderId:f.otherJob})).status,403);
  const body={requestKey:key(),reason:'Wrong repair selected; correcting to assigned repair',version:m.version,workOrderId:f.secondJob,vehicleId:f.vehicle,visibility:'customer',caption:'Reviewed photo draft'};
  const corrected=await f.call(endpoint,'POST',body);assert.equal(corrected.status,200,JSON.stringify(corrected.value));assert.equal(corrected.value.media.workOrderId,f.secondJob);assert.equal(corrected.value.media.visibility,'customer');assert.equal(corrected.value.notificationSent,false);
  const row=f.store.row(id);assert.equal(row.original_work_order_id,f.job);assert.equal(row.original_vehicle_id,f.vehicle);assert.equal(row.original_sha256,m.originalSha256);assert.equal(corrected.value.media.version,2);
  assert.equal((await f.call(endpoint,'POST',body)).value.replayed,true);assert.equal((await f.call(endpoint,'POST',{...body,requestKey:key()})).status,409);
  const audit=f.db.prepare('SELECT * FROM employee_media_corrections WHERE media_id=?').get(id);assert.equal(JSON.parse(audit.before_json).workOrderId,f.job);assert.equal(JSON.parse(audit.after_json).workOrderId,f.secondJob);
  assert.throws(()=>f.db.prepare('DELETE FROM employee_media_corrections WHERE id=?').run(audit.id),/immutable|retained/);
  assert.throws(()=>f.db.prepare("UPDATE employee_media SET original_sha256='changed' WHERE media_id=?").run(id),/immutable/);
  assert.throws(()=>f.db.prepare('DELETE FROM media WHERE id=?').run(id),/FOREIGN KEY/);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM notifications').get().n,0);
});

test('rate, job-count and storage limits fail with explicit retry/review states',async t=>{
  const rate=fixture(t,{limits:{...employeeMediaLimits,perMinute:1}});assert.equal((await rate.upload()).status,201);assert.equal((await rate.upload()).status,429);
  const job=fixture(t,{limits:{...employeeMediaLimits,maxPerJob:1}});assert.equal((await job.upload()).status,201);assert.equal((await job.upload({category:'qc'})).status,413);
  const storage=fixture(t,{limits:{...employeeMediaLimits,maxStorageBytes:1}});assert.equal((await storage.upload()).status,507);assert.equal(storage.db.prepare('SELECT COUNT(*) n FROM media').get().n,0);assert.deepEqual(fs.readdirSync(storage.store.originalDir),[]);
});

test('stored-name traversal and private original symlinks cannot be downloaded',async t=>{
  const f=fixture(t),m=(await f.upload()).value.media;
  f.db.prepare("UPDATE media SET stored_name='../test.sqlite' WHERE id=?").run(m.id);assert.equal((await f.call(`/api/employee/media/${m.id}/display`)).status,404);
  const row=f.store.row(m.id),file=path.join(f.store.originalDir,row.original_stored_name);fs.rmSync(file);fs.symlinkSync(path.join(f.uploads,'..','test.sqlite'),file);
  assert.equal((await f.call(`/api/employee/media/${m.id}/original`)).status,404);
});

test('tampered files and retries after correction cannot silently disclose or replace retained evidence',async t=>{
  const f=fixture(t),body=await input(),saved=await f.call(`/api/employee/jobs/${f.job}/media`,'POST',body),m=saved.value.media;
  const row=f.store.row(m.id),originalFile=path.join(f.store.originalDir,row.original_stored_name),bytes=fs.readFileSync(originalFile);bytes[bytes.length-1]^=1;fs.writeFileSync(originalFile,bytes);
  const broken=await f.call(`/api/employee/media/${m.id}/original`);assert.equal(broken.status,409);assert.equal(broken.value.code,'media_integrity_failure');
  const corrected=await f.call(`/api/employee/media/${m.id}/corrections`,'POST',{requestKey:key(),version:1,workOrderId:f.otherJob,reason:'Correcting attachment to the other technician repair'});assert.equal(corrected.status,200);
  // Owner's original retry cannot expose a photo that has moved to another job.
  const retry=await f.call(`/api/employee/jobs/${f.job}/media`,'POST',body);assert.equal(retry.status,409);assert.equal(retry.value.code,'existing_evidence_binding');
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,1);
});

test('a session revoked while the request body arrives cannot save a photo or correction',async t=>{
  const f=fixture(t),body=await input();let release;const wait=new Promise(resolve=>release=resolve);
  const pending=f.call(`/api/employee/jobs/${f.job}/media`,'POST',body,{},wait);f.setUser(null);release();assert.equal((await pending).status,401);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,0);
  f.setUser(f.owner);const saved=await f.upload(),m=saved.value.media;let releaseCorrection;const correctionWait=new Promise(resolve=>releaseCorrection=resolve);
  const correction=f.call(`/api/employee/media/${m.id}/corrections`,'POST',{requestKey:key(),version:1,reason:'Do not save after session expiration',caption:'Unauthorized change'}, {},correctionWait);f.setUser(null);releaseCorrection();assert.equal((await correction).status,401);assert.equal(f.store.view(m.id).caption,'');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM employee_media_corrections').get().n,0);
});

test('employee disable and repair reassignment during image decoding are checked again before commit',async t=>{
  for(const revoke of ['disabled','reassigned']){
    const f=fixture(t);f.setUser(f.tech);let release,started;const ready=new Promise(resolve=>started=resolve),wait=new Promise(resolve=>release=resolve),prepare=f.store.prepareImage;
    f.store.prepareImage=async value=>{const result=await prepare(value);started();await wait;return result;};
    const pending=f.upload();await ready;
    if(revoke==='disabled')f.db.prepare('UPDATE users SET active=0 WHERE id=?').run(f.tech.id);
    else f.db.prepare('UPDATE work_orders SET assigned_user_id=? WHERE id=?').run(f.other.id,f.job);
    release();assert.equal((await pending).status,403);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,0);assert.deepEqual(fs.readdirSync(f.store.originalDir),[]);
  }
});

test('check-in uses full decoder outside transaction, retains evidence, rejects duplicates and allows only correction annotations',async t=>{
  const f=fixture(t),route=f.checkin(),call=async(endpoint,method='GET',body={})=>{const url=new URL(endpoint,'http://checkin.test'),res={};assert.equal(await route({method,body},res,url.pathname,url),true);return res;};
  const draft=await call('/api/vehicle-checkins','POST',{workOrderId:f.job,customerId:f.customer,vehicleId:f.vehicle,requestKey:key()});assert.equal(draft.status,201);const id=draft.value.checkin.id;
  const photoBody=await input(),photo=await call(`/api/vehicle-checkins/${id}/photos`,'POST',photoBody);assert.equal(photo.status,201,JSON.stringify(photo.value));const mediaId=photo.value.mediaId;
  assert.equal(f.store.row(mediaId).scope,'checkin');assert.equal(f.store.row(mediaId).customer_visible,0);
  const duplicate=await call(`/api/vehicle-checkins/${id}/photos`,'POST',{...photoBody,requestKey:key()});assert.equal(duplicate.status,409);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,1);
  const corrupt=await call(`/api/vehicle-checkins/${id}/photos`,'POST',{...photoBody,requestKey:key(),dataBase64:Buffer.from('not a real image').toString('base64')});assert.equal(corrupt.status,415);
  const correction=`/api/employee/media/${mediaId}/corrections`;
  assert.equal((await f.call(correction,'POST',{requestKey:key(),version:1,reason:'Wrong attachment; preserve evidence',workOrderId:f.secondJob})).status,409);
  assert.equal((await f.call(correction,'POST',{requestKey:key(),version:1,reason:'Reviewed attachment; retain this correction note'})).status,200);
  assert.equal(f.store.row(mediaId).scope,'checkin');assert.equal(f.store.row(mediaId).customer_visible,0);
});

test('a check-in completed during asynchronous decoding cannot receive the pending upload',async t=>{
  const f=fixture(t);let release,started;const ready=new Promise(resolve=>started=resolve),wait=new Promise(resolve=>release=resolve);
  const route=f.checkin({prepareImage:async value=>{started();await wait;return f.store.prepareImage(value);}});
  const call=async(endpoint,body)=>{const url=new URL(endpoint,'http://checkin.test'),res={};await route({method:'POST',body},res,url.pathname,url);return res;};
  const draft=await call('/api/vehicle-checkins',{workOrderId:f.job,customerId:f.customer,vehicleId:f.vehicle,requestKey:key()}),id=draft.value.checkin.id;
  const pending=call(`/api/vehicle-checkins/${id}/photos`,await input());await ready;
  f.db.prepare("UPDATE vehicle_checkins SET status='completed' WHERE id=?").run(id);release();
  const result=await pending;assert.equal(result.status,409);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM media').get().n,0);
});


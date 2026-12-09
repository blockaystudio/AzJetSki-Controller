import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {normalizePhone,likelyDuplicates,escapeHTML,shopTime,draftKey} from '../public/employee-app.js';
import {employeeDeviceSignalAllowed} from '../public/employee-device-guard.js';
import {IntakeSession} from '../public/intake-ui.js';

test('employee phone matching catches formatting duplicates without merging records',()=>{
  assert.equal(normalizePhone('(480) 555-0142'),'+14805550142');
  assert.equal(normalizePhone('1-480-555-0142'),'+14805550142');
  assert.equal(normalizePhone('+44 20 7946 0958'),'+442079460958');
  assert.equal(normalizePhone('555-12'),'');
  const source=[{id:1,name:'Fictional Avery',phone:'480-555-0142'},{id:2,name:'Fictional Avery',phone:'602-555-0104'},{id:3,name:'Someone else',email:'fictional@example.invalid'}];
  assert.deepEqual(likelyDuplicates(source,{phone:'+1 (480) 555-0142'}).map(row=>row.id),[1]);
  assert.deepEqual(likelyDuplicates(source,{name:'fictional avery'}).map(row=>row.id),[1,2]);
  assert.deepEqual(likelyDuplicates(source,{email:'FICTIONAL@example.invalid'}).map(row=>row.id),[3]);
  assert.equal(source.length,3);
});

test('employee rendering escapes private data and draft scope separates employee and job',()=>{
  assert.equal(escapeHTML('<img src=x onerror="attack()">'), '&lt;img src=x onerror=&quot;attack()&quot;&gt;');
  assert.notEqual(draftKey(1,'job-8','job-note'),draftKey(2,'job-8','job-note'));
  assert.notEqual(draftKey(1,'job-8','job-note'),draftKey(1,'job-9','job-note'));
  assert.equal(shopTime('2026-07-01 12:00:00'),'Jul 1, 5:00 AM');
  assert.equal(shopTime('2026-01-01T12:00:00Z'),'Jan 1, 5:00 AM');
  assert.equal(shopTime('2026-01-01'),'Jan 1 (date only)');
});

test('uncertain intake mutation survives refresh and blocks automatic replay',async()=>{
  const saved=[];let calls=0;
  const intake=new IntakeSession({request:async()=>{calls++;throw new TypeError('offline');},persist:state=>saved.push(structuredClone(state))});
  await assert.rejects(intake.createCustomer({requestKey:'fictional-stable-key',name:'Fictional',phone:'+14805550142'}));
  assert.equal(intake.state.uncertain.kind,'customer');
  const restored=new IntakeSession({request:async()=>{calls++;},draft:saved.at(-1)});
  assert.equal(await restored.createCustomer({}),false);
  assert.equal(calls,1);
});

test('service worker never handles APIs, signed documents, staff HTML, media or navigations with query data',async()=>{
  const handlers={},handled=[],cached=[];
  const context={URL,Response,fetch:async request=>{handled.push(request.url);return new Response('public shell');},caches:{open:async()=>({addAll:async paths=>cached.push(...paths)}),keys:async()=>[],match:async()=>null},self:{location:{origin:'https://fictional.invalid'},addEventListener:(type,fn)=>handlers[type]=fn}};
  vm.runInNewContext(fs.readFileSync(new URL('../public/employee-sw.js',import.meta.url),'utf8'),context);
  await new Promise(resolve=>handlers.install({waitUntil:promise=>promise.then(resolve)}));
  assert.ok(cached.every(path=>!path.includes('/api/')&&!path.endsWith('.html')));
  for(const path of ['/api/employee/jobs','/api/media/5','/employee.html','/employee-signing.html','/employee-app.js?customer=42']){
    let intercepted=false;handlers.fetch({request:{method:'GET',url:'https://fictional.invalid'+path},respondWith:()=>{intercepted=true;}});assert.equal(intercepted,false,path);
  }
  let response;handlers.fetch({request:{method:'GET',url:'https://fictional.invalid/employee-app.css'},respondWith:value=>response=value});
  assert.equal((await response).status,200);
  assert.equal(handled.length,1);
});


test('device privacy signals contain only an opaque epoch and approved event kind',()=>{
  assert.equal(employeeDeviceSignalAllowed({version:1,kind:'lock',epoch:'opaque-test-event'}),true);
  assert.equal(employeeDeviceSignalAllowed({version:1,kind:'auth',epoch:'opaque-test-event'}),true);
  assert.equal(employeeDeviceSignalAllowed({version:1,kind:'lock',epoch:'opaque',customerName:'private'}),false);
  assert.equal(employeeDeviceSignalAllowed({version:1,kind:'unknown',epoch:'opaque'}),false);
  assert.equal(employeeDeviceSignalAllowed({version:1,kind:'lock',epoch:''}),false);
});


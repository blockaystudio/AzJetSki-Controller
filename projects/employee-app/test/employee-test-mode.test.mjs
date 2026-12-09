import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setupEmployeeTest,readEmployeeTestRuntime,appRoot} from '../scripts/setup-employee-test.mjs';
import {isolatedEmployeeProcessEnv} from '../scripts/start-employee-test.mjs';
import {validateEmployeeTestEnvironment,assertTestRuntimeRoot,createEmployeeTestAdapters,isSandboxDestination,TEST_RUNTIME_MARKER,EMPLOYEE_PRIVATE_TEST_ORIGIN} from '../src/employee-test-mode.mjs';

let parent,runtime,env,db;
before(async()=>{
  const relative=path.relative(appRoot,os.tmpdir());
  const tempBase=relative===''||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))?path.dirname(appRoot):os.tmpdir();
  parent=fs.mkdtempSync(path.join(tempBase,'employee-isolation-'));
  runtime=await setupEmployeeTest({runtimeRoot:path.join(parent,'private-runtime'),port:18928});
  env=readEmployeeTestRuntime(runtime.runtimeRoot).env;
  db=new DatabaseSync(env.OWNERTRACKER_DB);
});
after(()=>{db?.close();if(parent)fs.rmSync(parent,{recursive:true,force:true});});

test('feature flags are explicitly off by default and test mode cannot imply enablement',()=>{
  assert.deepEqual(validateEmployeeTestEnvironment({}),{enabled:false,testMode:false,banner:null,cookieName:'ot_session'});
  assert.throws(()=>validateEmployeeTestEnvironment({EMPLOYEE_TEST_MODE:'true'}),/EMPLOYEE_APP_ENABLED/);
});
test('bootstrap uses independent persistent records, private credentials and instance cookie',()=>{
  assert.equal(validateEmployeeTestEnvironment(env,{appRoot}).testMode,true);
  const accounts=JSON.parse(fs.readFileSync(runtime.credentialsPath,'utf8')).accounts;
  assert.deepEqual(accounts.map(x=>x.role),['owner','service_writer','technician','technician']);
  assert.equal(new Set(accounts.map(x=>x.password)).size,4);
  assert.ok(accounts.every(x=>x.password.length>=32));
  assert.ok(!fs.readFileSync(runtime.scenarioGuidePath,'utf8').includes(accounts[0].password));
  if(process.platform!=='win32')for(const file of [runtime.credentialsPath,runtime.configPath,runtime.scenarioGuidePath,path.join(runtime.runtimeRoot,TEST_RUNTIME_MARKER),env.OWNERTRACKER_DB])assert.equal(fs.statSync(file).mode&0o077,0);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM work_orders').get().count,12);
  const multiple=db.prepare('SELECT customer_id,COUNT(*) count FROM vehicles GROUP BY customer_id HAVING COUNT(*)=2').all();
  assert.equal(multiple.length,1);
  assert.equal(db.prepare('SELECT COUNT(*) count FROM vendors WHERE enabled=1').get().count,0);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM customers WHERE email NOT LIKE '%.invalid'").get().count,0);
  assert.match(env.OWNERTRACKER_COOKIE_NAME,/^employee_test_[a-f0-9]{12}$/);
});
test('setup refuses existing runtime without changing its database',async()=>{
  const before=fs.readFileSync(env.OWNERTRACKER_DB);
  await assert.rejects(setupEmployeeTest({runtimeRoot:runtime.runtimeRoot}),/never overwrites or resets/);
  assert.deepEqual(fs.readFileSync(env.OWNERTRACKER_DB),before);
});
test('guard rejects provider credentials, external endpoints, imports and live switches before start',()=>{
  for(const [key,value] of Object.entries({SMTP_USER:'live@example.com',SENDGRID_API_KEY:'live-secret',DOCUSIGN_ACCESS_TOKEN:'live',DEJAVOO_HPP_ENDPOINT:'https://payments.example.com',VENDOR_ORDER_WEBHOOK_URL:'https://live.example.com',BACKUP_OFFSITE_URL:'https://live.example.com',GOOGLE_CALENDAR_CLIENT_ID:'live',EPSON_PRINTER_IP:'192.168.1.9',QBPOS_IMPORT_MODE:'insert-only',NOTIFICATIONS_AUTO_SEND:'true',DOCUSIGN_ENABLE_SEND:'true',LIVE_VENDOR_ORDERING:'true'}))assert.throws(()=>validateEmployeeTestEnvironment({...env,[key]:value}),new RegExp(key));
  assert.throws(()=>validateEmployeeTestEnvironment({...env,OWNERTRACKER_SESSION_SECRET:'real-live-secret-not-generated-here'}),/independently generated/);
  assert.throws(()=>validateEmployeeTestEnvironment({...env,OWNERTRACKER_COOKIE_NAME:'ot_session'}),/cookie scope/);
  assert.throws(()=>validateEmployeeTestEnvironment({...env,HOST:'0.0.0.0'}),/loopback/);
  for(const url of ['https://production.example.com','http://192.168.1.20','https://8.8.8.8','https://employee.test/other','https://user:pass@employee.test'])assert.throws(()=>validateEmployeeTestEnvironment({...env,PUBLIC_BASE_URL:url}));
  assert.equal(validateEmployeeTestEnvironment({...env,PUBLIC_BASE_URL:'https://192.168.1.20',TRUST_PROXY:'true'}).testMode,true);
});
test('database, upload, backup and source paths cannot escape the test root',()=>{
  for(const key of ['OWNERTRACKER_DB','OWNERTRACKER_UPLOADS_DIR','OWNERTRACKER_BACKUP_DIR'])assert.throws(()=>validateEmployeeTestEnvironment({...env,[key]:path.join(parent,'elsewhere')}),new RegExp(key));
  assert.throws(()=>assertTestRuntimeRoot(path.resolve(appRoot,'data'),{appRoot}),/separate/);
  assert.throws(()=>assertTestRuntimeRoot('/workspace/ownertracker-review-runtime',{allowMissing:true}),/separate/);
  const root=path.join(parent,'repo');fs.mkdirSync(path.join(root,'.git'),{recursive:true});fs.writeFileSync(path.join(root,'.git','HEAD'),'ref: refs/heads/test\n');
  assert.throws(()=>assertTestRuntimeRoot(path.join(root,'runtime'),{allowMissing:true}),/outside Git/);
  if(process.platform!=='win32') {
    const link=path.join(parent,'symlink-runtime');fs.symlinkSync(runtime.runtimeRoot,link);
    assert.throws(()=>assertTestRuntimeRoot(link),/links/);
  }
});
test('only the explicitly provisioned owner-private Site origin is allowed through the trusted proxy',async()=>{
  assert.throws(()=>validateEmployeeTestEnvironment({...env,PUBLIC_BASE_URL:EMPLOYEE_PRIVATE_TEST_ORIGIN,TRUST_PROXY:'true'}),/explicit runtime provisioning/);
  const hosted=await setupEmployeeTest({runtimeRoot:path.join(parent,'owner-private-site-runtime'),port:18938,publicBaseUrl:EMPLOYEE_PRIVATE_TEST_ORIGIN});
  const hostedEnv=readEmployeeTestRuntime(hosted.runtimeRoot).env;
  assert.equal(hostedEnv.PUBLIC_BASE_URL,EMPLOYEE_PRIVATE_TEST_ORIGIN);
  assert.equal(hostedEnv.TRUST_PROXY,'true');
  assert.equal(hostedEnv.HOST,'127.0.0.1');
  assert.equal(validateEmployeeTestEnvironment(hostedEnv).testMode,true);
  assert.throws(()=>validateEmployeeTestEnvironment({...hostedEnv,TRUST_PROXY:'false'}),/TRUST_PROXY=true/);
  for(const url of ['https://another.coastliquidators.chatgpt.site','https://ownertracker-employee-test.evil.chatgpt.site','https://ownertracker-employee-test.coastliquidators.chatgpt.site.evil.com',EMPLOYEE_PRIVATE_TEST_ORIGIN+':8443',EMPLOYEE_PRIVATE_TEST_ORIGIN+'/other',EMPLOYEE_PRIVATE_TEST_ORIGIN+'?redirect=live'])assert.throws(()=>validateEmployeeTestEnvironment({...hostedEnv,PUBLIC_BASE_URL:url}));
  assert.throws(()=>validateEmployeeTestEnvironment({...hostedEnv,OWNERTRACKER_DB:'/must-not-open-production.sqlite'}),/OWNERTRACKER_DB/);
  assert.throws(()=>validateEmployeeTestEnvironment({...hostedEnv,DOCUSIGN_ACCESS_TOKEN:'live'}),/DOCUSIGN_ACCESS_TOKEN/);
});
test('launcher strips all inherited integrations and does not read .env',()=>{
  const child=isolatedEmployeeProcessEnv({env},{PATH:'/usr/bin',SENDGRID_API_KEY:'live',OWNERTRACKER_DB:'/production.sqlite',NODE_OPTIONS:'--require live.js',AWS_SECRET_ACCESS_KEY:'private'});
  assert.equal(child.SENDGRID_API_KEY,undefined);assert.equal(child.NODE_OPTIONS,undefined);assert.equal(child.AWS_SECRET_ACCESS_KEY,undefined);
  assert.equal(child.OWNERTRACKER_DB,env.OWNERTRACKER_DB);assert.equal(child.OWNERTRACKER_SKIP_DOTENV,'true');
  const original=fs.readFileSync(runtime.configPath);
  try {
    fs.writeFileSync(runtime.configPath,JSON.stringify({version:1,testOnly:true,env:{...env,EMPLOYEE_TEST_MODE:'false',OWNERTRACKER_DB:'/must-not-open-production.sqlite'}}));
    assert.throws(()=>readEmployeeTestRuntime(runtime.runtimeRoot),/both test feature flags/);
  } finally {fs.writeFileSync(runtime.configPath,original);}
});
test('sandbox outbox is inspectable, durable, idempotent and never accepts production destinations',async()=>{
  const adapters=createEmployeeTestAdapters({db,env});
  const input={kind:'email',destination:'person@employee-test.invalid',event:'unit_test',payload:{subject:'Synthetic preview',message:'No email was sent',password:'must-not-be-stored',signature:'must-not-be-stored'},idempotencyKey:'isolation-test-message'};
  const saved=adapters.record(input);assert.equal(saved.providerAccepted,false);assert.equal(saved.status,'sandbox_recorded');
  assert.equal(adapters.record(input).id,saved.id);
  assert.throws(()=>adapters.record({...input,payload:{subject:'Changed'}}),/retry differs/);
  for(const [kind,destination] of [['email','real@example.com'],['sms','+16024829322'],['provider','https://api.docusign.net'],['provider','http://sandbox.invalid'],['email','x@employee-test.invalid\r\nBcc:real@example.com']])assert.throws(()=>adapters.record({...input,kind,destination,idempotencyKey:null}),/Production destinations/);
  const preview=adapters.listOutbox().find(row=>row.id===saved.id);
  assert.equal(preview.payload.message,'No email was sent');assert.equal(preview.payload.password,undefined);assert.equal(preview.payload.signature,undefined);
  assert.equal((await adapters.fetchImpl('https://payments.sandbox.invalid/charge')).status,202);
  await assert.rejects(adapters.fetchImpl('https://api.stripe.com/charge'),/Production destinations/);
  assert.throws(()=>db.prepare('UPDATE employee_test_outbox SET event=? WHERE id=?').run('tampered',saved.id),/immutable/);
});
test('only reserved synthetic destinations are valid',()=>{
  assert.equal(isSandboxDestination('email','test@employee-test.invalid'),true);
  assert.equal(isSandboxDestination('email','test@example.invalid.example.com'),false);
  assert.equal(isSandboxDestination('sms','+16025550110'),true);
  assert.equal(isSandboxDestination('sms','+16025551234'),false);
  assert.equal(isSandboxDestination('provider','https://sandbox.invalid:443'),true);
  assert.equal(isSandboxDestination('provider','https://sandbox.invalid:8443'),false);
});


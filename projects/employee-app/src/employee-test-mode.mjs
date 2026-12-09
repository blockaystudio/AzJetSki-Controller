// An explicit, independently provisioned employee test environment. No live adapters.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const EMPLOYEE_TEST_BANNER = 'TEST APP — NOT LIVE';
// One separately provisioned, owner-private Sites project approved for this test
// release. This is not a general allowance for public hosts or live providers.
export const EMPLOYEE_PRIVATE_TEST_ORIGIN = 'https://ownertracker-employee-test.coastliquidators.chatgpt.site';
export const TEST_RUNTIME_MARKER = '.employee-test-runtime.json';
export const TEST_SECRET_KEYS = Object.freeze([
  'OWNERTRACKER_ADMIN_PASSWORD','OWNERTRACKER_SESSION_SECRET','QBPOS_BRIDGE_TOKEN',
  'DESKTOP_AGENT_TOKEN','OWNERTRACKER_BACKUP_KEY','EMAIL_PREFERENCES_SIGNING_KEY'
]);
export const testSecretDigest = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const enabled = value => value === 'true';
const within = (file,root) => { const rel=path.relative(root,file); return rel==='' || (!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)); };
const privateIpv4 = host => /^(?:10\.(?:\d{1,3}\.){2}\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(host) && host.split('.').every(part=>Number(part)<=255);

export function assertPrivateTestPath(file,{directory=false,allowMissing=false}={}) {
  const absolute=path.resolve(file),parsed=path.parse(absolute);
  let cursor=parsed.root;
  const parts=absolute.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for(let i=0;i<parts.length;i++) {
    cursor=path.join(cursor,parts[i]);
    let stat;
    try{stat=fs.lstatSync(cursor);}catch(error){if(error.code==='ENOENT'&&allowMissing)return absolute;throw Error('Employee test runtime path is missing');}
    if(stat.isSymbolicLink() || (stat.isFile()&&stat.nlink!==1))throw Error('Employee test runtime must not contain links');
    if(i<parts.length-1&&!stat.isDirectory())throw Error('Employee test runtime ancestor is not a directory');
    if(i===parts.length-1 && (directory?!stat.isDirectory():!stat.isFile()))throw Error('Employee test runtime has the wrong path type');
  }
  return absolute;
}

export function assertTestRuntimeRoot(root,{appRoot,allowMissing=false}={}) {
  if(!root || !path.isAbsolute(root))throw Error('EMPLOYEE_TEST_RUNTIME_ROOT must be an absolute private path');
  const absolute=assertPrivateTestPath(root,{directory:true,allowMissing});
  if(absolute===path.parse(absolute).root || (appRoot&&within(absolute,path.resolve(appRoot))) || /(?:^|[\\/])ownertracker-review-runtime(?:[\\/]|$)/i.test(absolute))throw Error('Employee test runtime must be separate from source and other runtimes');
  for(let cursor=absolute;;cursor=path.dirname(cursor)) {
    const git=path.join(cursor,'.git');
    // Managed sandboxes can reserve an empty, read-only .git directory at /tmp
    // or /workspace. A worktree pointer or repository HEAD identifies Git data.
    if(fs.existsSync(git)&&(fs.lstatSync(git).isFile()||fs.existsSync(path.join(git,'HEAD'))))throw Error('Employee test runtime and credentials must be outside Git');
    if(cursor===path.dirname(cursor))break;
  }
  return absolute;
}

const forbiddenIntegrationKey = key => /^(?:SMTP_|SENDGRID_|TWILIO_|DOCUSIGN_|DEJAVOO_|STRIPE_|PAYPAL_|BRAINTREE_|SQUARE_|EPSON_|GOOGLE_|VENDOR_|SUPPLIER_|BACKUP_OFFSITE_|NOTIFY_WEBHOOK_|INVOICE_FROM_|OWNERTRACKER_LEGACY_|AWS_|AZURE_|GCP_)/.test(key);
const falseOnly = new Set(['LIVE_VENDOR_ORDERING','AUTO_SUPPLIER_LOOKUP','NOTIFICATIONS_AUTO_SEND','DOCUSIGN_ENABLE_SEND','DOCUSIGN_POLICY_APPROVED','QBPOS_IMPORT_ENABLED']);

export function validateEmployeeTestEnvironment(env=process.env,{appRoot}={}) {
  const appEnabled=enabled(env.EMPLOYEE_APP_ENABLED),testMode=enabled(env.EMPLOYEE_TEST_MODE);
  if(!testMode)return {enabled:appEnabled,testMode:false,banner:null,cookieName:env.OWNERTRACKER_COOKIE_NAME||'ot_session'};
  if(!appEnabled)throw Error('EMPLOYEE_TEST_MODE requires EMPLOYEE_APP_ENABLED=true');
  const runtimeRoot=assertTestRuntimeRoot(env.EMPLOYEE_TEST_RUNTIME_ROOT,{appRoot});
  const markerPath=assertPrivateTestPath(path.join(runtimeRoot,TEST_RUNTIME_MARKER));
  let marker;
  try{marker=JSON.parse(fs.readFileSync(markerPath,'utf8'));}catch{throw Error('Employee test runtime marker is invalid');}
  if(marker?.purpose!=='ownertracker-employee-synthetic-test' || marker.version!==1 || marker.runtimeRoot!==runtimeRoot || !/^[a-f0-9]{24}$/.test(marker.instanceId||''))throw Error('Employee test runtime marker does not match this isolated environment');
  const paths={OWNERTRACKER_DB:path.join(runtimeRoot,'data','employee-test.sqlite'),OWNERTRACKER_UPLOADS_DIR:path.join(runtimeRoot,'uploads'),OWNERTRACKER_BACKUP_DIR:path.join(runtimeRoot,'backups')};
  for(const [key,expected] of Object.entries(paths)) {
    if(env[key]!==expected)throw Error(key+' must point to this employee test runtime');
    assertPrivateTestPath(expected,{directory:key!=='OWNERTRACKER_DB',allowMissing:key==='OWNERTRACKER_DB'});
  }
  for(const key of TEST_SECRET_KEYS) {
    if(!env[key] || env[key].length<24 || marker.secretDigests?.[key]!==testSecretDigest(env[key]))throw Error(key+' must be independently generated for this test runtime');
  }
  const cookieName='employee_test_'+marker.instanceId.slice(0,12);
  if(env.OWNERTRACKER_COOKIE_NAME!==cookieName)throw Error('Employee test cookie scope does not match this runtime');
  for(const [key,value] of Object.entries(env)) {
    if(!value)continue;
    if(['NODE_OPTIONS','NODE_PATH','LD_PRELOAD','DYLD_INSERT_LIBRARIES'].includes(key))throw Error(key+' must not inject code into the employee test server');
    if(falseOnly.has(key)) {if(value!=='false')throw Error(key+' must be false in the employee test app');continue;}
    if(forbiddenIntegrationKey(key))throw Error(key+' is forbidden in the employee test app; use the sandbox outbox');
  }
  if(env.QBPOS_IMPORT_MODE)throw Error('QBPOS_IMPORT_MODE is disabled in the employee test app');
  if(env.SHOP_LOGO_URL&&!/^\/[a-zA-Z0-9_./-]+$/.test(env.SHOP_LOGO_URL))throw Error('SHOP_LOGO_URL must use a local asset in the employee test app');
  if(env.HOST!=='127.0.0.1' && env.HOST!=='::1')throw Error('Employee test backend must bind to loopback; use the private HTTPS proxy');
  const publicUrl=new URL(env.PUBLIC_BASE_URL);
  const host=publicUrl.hostname;
  const local=['127.0.0.1','localhost','[::1]'].includes(host);
  const privateTestSite=publicUrl.origin===EMPLOYEE_PRIVATE_TEST_ORIGIN;
  if(privateTestSite&&(marker.allowedPublicOrigin!==EMPLOYEE_PRIVATE_TEST_ORIGIN||env.TRUST_PROXY!=='true'))throw Error('The approved private test Site requires explicit runtime provisioning and TRUST_PROXY=true');
  if(publicUrl.username||publicUrl.password||publicUrl.pathname!=='/'||publicUrl.search||publicUrl.hash || !(local||host.endsWith('.test')||privateIpv4(host)||privateTestSite) || !['https:','http:'].includes(publicUrl.protocol))throw Error('Employee test URL must use a private local address or the explicitly provisioned private test Site');
  if(!local&&publicUrl.protocol!=='https:')throw Error('Phone/tablet access requires private HTTPS');
  if(env.TRUST_PROXY==='true'&&publicUrl.protocol!=='https:')throw Error('Trusted proxy requires a private HTTPS test URL');
  return {enabled:true,testMode:true,runtimeRoot,cookieName,banner:EMPLOYEE_TEST_BANNER,instanceId:marker.instanceId,paths};
}

export function isSandboxDestination(kind,destination) {
  if(typeof destination!=='string'||!destination||/[\r\n\0]/.test(destination))return false;
  if(kind==='email')return /^[^@\s<>]+@(?:[a-z0-9-]+\.)*invalid$/i.test(destination);
  if(kind==='sms')return /^\+1[2-9][0-9]{2}55501[0-9]{2}$/.test(destination);
  try {
    const u=new URL(destination);
    return !u.username&&!u.password&&!u.port&&u.protocol==='https:'&&(u.hostname==='sandbox.invalid'||u.hostname.endsWith('.sandbox.invalid'));
  } catch{return false;}
}

export function initializeEmployeeTestSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS employee_test_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,destination TEXT NOT NULL,
    event TEXT NOT NULL,work_order_id INTEGER,payload_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status='sandbox_recorded'),idempotency_key TEXT UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TRIGGER IF NOT EXISTS employee_test_outbox_no_update BEFORE UPDATE ON employee_test_outbox
    BEGIN SELECT RAISE(ABORT,'Sandbox outbox history is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS employee_test_outbox_no_delete BEFORE DELETE ON employee_test_outbox
    BEGIN SELECT RAISE(ABORT,'Sandbox outbox history is immutable'); END;`);
}

export function createEmployeeTestAdapters({db,env=process.env}={}) {
  validateEmployeeTestEnvironment(env);
  if(env.EMPLOYEE_TEST_MODE!=='true')throw Error('Sandbox adapters require explicit employee test mode');
  initializeEmployeeTestSchema(db);
  function record({kind='email',destination,event='preview',workOrderId=null,payload={},idempotencyKey=null}) {
    if(!isSandboxDestination(kind,destination))throw Object.assign(Error('Production destinations are rejected by the employee test sandbox'),{status:400});
    // No signature images, document snapshots, passwords or tokens enter this outbox.
    const safe={};
    for(const key of ['subject','message','category','scope','amountCents','customerId','sourceId'])if(Object.hasOwn(payload,key))safe[key]=typeof payload[key]==='string'?payload[key].slice(0,6000):payload[key];
    const body=JSON.stringify(safe);
    if(body.length>16000)throw Error('Sandbox preview is too large');
    const old=idempotencyKey?db.prepare('SELECT * FROM employee_test_outbox WHERE idempotency_key=?').get(idempotencyKey):null;
    if(old) {
      if(old.kind!==kind||old.destination!==destination||old.event!==event||old.work_order_id!==workOrderId||old.payload_json!==body)throw Object.assign(Error('Sandbox retry differs from the saved preview'),{status:409});
      return {id:old.id,status:'sandbox_recorded',reference:'sandbox:'+old.id,providerAccepted:false,duplicate:true};
    }
    const id=Number(db.prepare('INSERT INTO employee_test_outbox(kind,destination,event,work_order_id,payload_json,status,idempotency_key) VALUES(?,?,?,?,?,\'sandbox_recorded\',?)').run(kind,destination,event,workOrderId,body,idempotencyKey).lastInsertRowid);
    return {id,status:'sandbox_recorded',reference:'sandbox:'+id,providerAccepted:false,notice:'Sandbox only — no message sent, charge made, supplier order placed or provider signature completed'};
  }
  const mailProvider=async message=>record({kind:'email',destination:message.recipient,event:'customer_email',payload:{subject:message.subject,message:message.message,category:message.category,customerId:message.customer_id,sourceId:message.id},idempotencyKey:'mail:'+message.id});
  const notify=(event,wo={},extra={})=>record({kind:'email',destination:wo.email,event,workOrderId:wo.id||null,payload:{subject:event,message:extra.body||extra.authorizedDescription||'',customerId:wo.customer_id},idempotencyKey:extra.eventId?String(extra.eventId):null});
  const fetchImpl=async(url,options={})=>{
    const result=record({kind:'provider',destination:String(url),event:'blocked_live_adapter',payload:{subject:String(options.method||'GET')}});
    return new Response(JSON.stringify({...result,sandbox:true}),{status:202,headers:{'content-type':'application/json'}});
  };
  const listOutbox=({limit=100}={})=>db.prepare('SELECT * FROM employee_test_outbox ORDER BY id DESC LIMIT ?').all(Math.max(1,Math.min(500,Number(limit)||100))).map(row=>({...row,payload:JSON.parse(row.payload_json),payload_json:undefined}));
  return {record,mailProvider,notify,fetchImpl,listOutbox};
}


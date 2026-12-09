import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {openDb,hashPassword} from '../src/db.mjs';
import {extendDatabase} from '../src/pos-extension.mjs';
import {installShopOps} from '../src/shop-ops.mjs';
import {installShopManagement} from '../src/shop-management.mjs';
import {installAccessSecurity} from '../src/access-security.mjs';
import {installVehicleCheckins} from '../src/vehicle-checkin.mjs';
import {assertTestRuntimeRoot,assertPrivateTestPath,validateEmployeeTestEnvironment,createEmployeeTestAdapters,TEST_RUNTIME_MARKER,TEST_SECRET_KEYS,testSecretDigest,EMPLOYEE_PRIVATE_TEST_ORIGIN} from '../src/employee-test-mode.mjs';

export const appRoot=fileURLToPath(new URL('../',import.meta.url));
export const defaultRuntimeRoot=path.resolve(appRoot,'../../../ownertracker-employee-test-runtime');
export function requireEmployeeNodeVersion() {
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(major!==22||minor<16)throw Error('Use Node 22.16 or newer within Node 22, as pinned by package.json');
}
const secret=()=>crypto.randomBytes(32).toString('base64url');
const writePrivate=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});

export async function setupEmployeeTest({runtimeRoot=defaultRuntimeRoot,port=18879,publicBaseUrl}={}) {
  requireEmployeeNodeVersion();
  process.umask(0o077);
  runtimeRoot=assertTestRuntimeRoot(path.resolve(runtimeRoot),{appRoot,allowMissing:true});
  if(fs.existsSync(runtimeRoot))throw Error('Runtime already exists. Setup never overwrites or resets data; choose a new private runtime directory');
  if(!Number.isInteger(Number(port))||Number(port)<1024||Number(port)>65535)throw Error('Test port must be an integer from 1024 to 65535');
  fs.mkdirSync(runtimeRoot,{mode:0o700,recursive:true});
  for(const folder of ['data','uploads','backups','https'])fs.mkdirSync(path.join(runtimeRoot,folder),{mode:0o700});
  const instanceId=crypto.randomBytes(12).toString('hex');
  const accounts=[
    {key:'owner',username:'owner-test',displayName:'Test Owner',role:'owner',password:secret()},
    {key:'frontdesk',username:'frontdesk-test',displayName:'Test Front Desk',role:'service_writer',password:secret()},
    {key:'technician',username:'tech-test',displayName:'Test Technician',role:'technician',password:secret()},
    {key:'otherTechnician',username:'other-tech-test',displayName:'Other Test Technician',role:'technician',password:secret()}
  ];
  const privateTestSite=publicBaseUrl&&new URL(publicBaseUrl).origin===EMPLOYEE_PRIVATE_TEST_ORIGIN;
  const env={
    EMPLOYEE_APP_ENABLED:'true',EMPLOYEE_TEST_MODE:'true',OWNERTRACKER_SKIP_DOTENV:'true',EMPLOYEE_TEST_RUNTIME_ROOT:runtimeRoot,
    HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:publicBaseUrl||`http://127.0.0.1:${port}`,
    OWNERTRACKER_DB:path.join(runtimeRoot,'data','employee-test.sqlite'),OWNERTRACKER_UPLOADS_DIR:path.join(runtimeRoot,'uploads'),
    OWNERTRACKER_BACKUP_DIR:path.join(runtimeRoot,'backups'),OWNERTRACKER_COOKIE_NAME:'employee_test_'+instanceId.slice(0,12),
    OWNERTRACKER_ADMIN_USER:accounts[0].username,OWNERTRACKER_ADMIN_PASSWORD:accounts[0].password,
    OWNERTRACKER_SESSION_SECRET:secret(),QBPOS_BRIDGE_TOKEN:secret(),DESKTOP_AGENT_TOKEN:secret(),
    OWNERTRACKER_BACKUP_KEY:crypto.randomBytes(32).toString('hex'),EMAIL_PREFERENCES_SIGNING_KEY:secret(),
    SHOP_NAME:'AZ Jet Ski & Powersports — SYNTHETIC TEST',SHOP_PHONE:'+16025550100',SHOP_LOGO_URL:'/brand-logo.png',
    NODE_ENV:'production',TZ:'America/Phoenix',REQUIRE_EDIT_REVISION:'true',TRUST_PROXY:privateTestSite?'true':'false',
    LIVE_VENDOR_ORDERING:'false',AUTO_BUILD_PROCUREMENT:'false',AUTO_SUPPLIER_LOOKUP:'false',NOTIFICATIONS_AUTO_SEND:'false',
    DOCUSIGN_ENABLE_SEND:'false',DOCUSIGN_POLICY_APPROVED:'false',AUTO_ENCRYPTED_BACKUP:'false'
  };
  const marker={version:1,purpose:'ownertracker-employee-synthetic-test',instanceId,runtimeRoot,createdAt:new Date().toISOString(),secretDigests:Object.fromEntries(TEST_SECRET_KEYS.map(key=>[key,testSecretDigest(env[key])]))};
  if(privateTestSite)marker.allowedPublicOrigin=EMPLOYEE_PRIVATE_TEST_ORIGIN;
  writePrivate(path.join(runtimeRoot,TEST_RUNTIME_MARKER),marker);
  validateEmployeeTestEnvironment(env,{appRoot});
  const db=openDb(env.OWNERTRACKER_DB);
  let guide;
  try {
    extendDatabase(db);installShopOps(db);installShopManagement(db);installAccessSecurity(db);installVehicleCheckins(db);
    const modules=[];
    for(const [name,installer] of [['employee-signing','installEmployeeSigning'],['employee-operations','installEmployeeOperations']]) {
      const module=await import(new URL('../src/'+name+'.mjs',import.meta.url));
      module[installer](db);modules.push(module);
    }
    db.exec('BEGIN IMMEDIATE');
    const users={};
    for(const account of accounts) {
      const {salt,hash}=hashPassword(account.password);
      const id=Number(db.prepare('INSERT INTO users(username,display_name,password_hash,salt,role,active) VALUES(?,?,?,?,?,1)').run(account.username,account.displayName,hash,salt,account.role).lastInsertRowid);
      users[account.key]={id,username:account.username,role:account.role};
    }
    // Every phone is in NANPA's reserved 555-0100..0199 range and every email is .invalid.
    const addCustomer=(name,index)=>Number(db.prepare('INSERT INTO customers(name,phone,email,notes) VALUES(?,?,?,?)').run(name,`+160255501${String(index).padStart(2,'0')}`,`customer${index}@employee-test.invalid`,'FICTIONAL TEST RECORD — no live customer').lastInsertRowid);
    const returningCustomer=addCustomer('Morgan Example (synthetic)',1);
    const definitions=[
      ['returningFirst',returningCustomer,'PWC','2022','Sea-Doo','GTI','Diagnosing','Intermittent hesitation after twenty minutes of riding.'],
      ['returningSecond',returningCustomer,'UTV','2021','Can-Am','Maverick','Intake','Second machine from the same returning customer.'],
      ['newIntake',null,'Motorcycle','Unknown','Unknown','Unknown','Intake','New customer intake; identifier explicitly unknown.'],
      ['incompleteSignature',null,'Jet Boat','2020','Yamaha','AR190','Awaiting Approval','Customer has not completed the presented authorization.'],
      ['declinedRepair',null,'ATV','2018','Honda','Foreman','Declined','Customer declined proposed repair; retain decision separately from custody.'],
      ['representativeDropoff',null,'Boat','2019','Example','Runabout','Intake','Authorized representative Jordan Example dropped off on behalf of the owner.'],
      ['waitingParts',null,'PWC','2023','Kawasaki','Jet Ski','Parts Ordered','Waiting for synthetic impeller kit; no supplier order will be sent.'],
      ['failedUpload',null,'Dirt Bike','2024','Yamaha','YZ','Diagnosing','Retry a failed unsupported photo after selecting JPEG; no false saved evidence.'],
      ['qcFailure',null,'UTV','2022','Polaris','Ranger','Quality Check','Post-repair test found a synthetic leak; manager review required.'],
      ['readyUnpaid',null,'PWC','2021','Sea-Doo','Spark','Ready','Repair marked ready; $275 test balance blocks release.'],
      ['completedPickup',null,'ATV','2020','Yamaha','Grizzly','Picked Up','Synthetic completed pickup fixture, zero-charge account.'],
      ['otherTechnicianJob',null,'Motorcycle','2023','Honda','Trail','Diagnosing','Private evidence belongs to the other assigned technician.']
    ];
    const jobs={};let index=1;
    for(const [key,existingCustomer,category,year,make,model,stage,complaint] of definitions) {
      index++;
      const customerId=existingCustomer||addCustomer(`Customer ${index} Example (synthetic)`,index);
      const vehicleId=Number(db.prepare('INSERT INTO vehicles(customer_id,category,year,make,model,vin,notes) VALUES(?,?,?,?,?,?,?)').run(customerId,category,year,make,model,key==='newIntake'?'':`SYNTHETIC-${index}-NOT-REAL`,'Fictional machine; missing values are explicitly unknown.').lastInsertRowid);
      const customer=db.prepare('SELECT * FROM customers WHERE id=?').get(customerId);
      const estimate=key==='readyUnpaid'?275:0;
      const assigned=key==='otherTechnicianJob'?users.otherTechnician:users.technician;
      const ref=`TEST-${String(index-1).padStart(3,'0')}`;
      const id=Number(db.prepare(`INSERT INTO work_orders(source,ref_number,customer_id,vehicle_id,customer_name,phone,email,unit_label,year,make,model,serial,complaint,authorized_work,stage,estimate_total,paid_total,balance,assigned_user_id,tech,priority,next_action,date_opened) VALUES('manual',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,date('now'))`).run(ref,customerId,vehicleId,customer.name,customer.phone,customer.email,`${year} ${make} ${model}`,year,make,model,key==='newIntake'?'Unknown':`SYNTHETIC-${index}-NOT-REAL`,complaint,'',stage,estimate,0,estimate,assigned.id,assigned.username,key==='qcFailure'?'high':'normal',key==='incompleteSignature'?'Await customer authorization':key==='failedUpload'?'Select supported JPEG and retry upload':key==='qcFailure'?'Manager review required':'Review test scenario').lastInsertRowid);
      db.prepare('UPDATE work_orders SET service_advisor_id=? WHERE id=?').run(users.frontdesk.id,id);
      if(key==='readyUnpaid')db.prepare('INSERT INTO work_order_lines(work_order_id,line_type,description,qty,rate,amount,taxable) VALUES(?,\'labor\',\'Synthetic completed repair fixture\',1,275,275,0)').run(id);
      if(key!=='newIntake') {
        const pickedUp=key==='completedPickup';
        db.prepare(`INSERT INTO unit_custody(vehicle_id,work_order_id,status,checked_in_at,checked_out_at,lot_location,keys_tag,checked_in_by,checked_out_by) VALUES(?,?,?,datetime('now','-1 day'),?,?,?,?,?)`).run(vehicleId,id,pickedUp?'checked_out':'in_lot',pickedUp?new Date().toISOString():null,'Front lot',`TEST-KEY-${index}`,users.frontdesk.id,pickedUp?users.frontdesk.id:null);
        db.prepare('INSERT INTO custody_events(vehicle_id,work_order_id,action,actor_id,location,keys_tag,notes) VALUES(?,?,?,?,?,?,?)').run(vehicleId,id,'check_in',users.frontdesk.id,'Front lot',`TEST-KEY-${index}`,key==='representativeDropoff'?'TEST representative: Jordan Example, owner-stated permission; verify authority before pickup':'Synthetic fixture check-in');
        if(pickedUp)db.prepare('INSERT INTO custody_events(vehicle_id,work_order_id,action,actor_id,notes) VALUES(?,?,?,?,?)').run(vehicleId,id,'check_out',users.frontdesk.id,'TEST pickup to Customer Example, zero account balance; fixture provenance, no invented signature');
      }
      jobs[key]=db.prepare('SELECT * FROM work_orders WHERE id=?').get(id);
    }
    db.prepare("INSERT INTO part_requirements(work_order_id,source,source_key,item_ref,description,qty_needed,status,notes) VALUES(?,'employee-test','synthetic-impeller','TEST-IMPELLER','Synthetic impeller kit',1,'ordered','Sandbox fixture: no supplier contacted')").run(jobs.waitingParts.id);
    db.prepare("INSERT INTO notes(work_order_id,body,author) VALUES(?,'INTERNAL OTHER TECH: synthetic private evidence for authorization tests',?)").run(jobs.otherTechnicianJob.id,users.otherTechnician.username);
    db.exec("UPDATE vendors SET enabled=0,auto_submit=0,portal_url='https://sandbox.invalid/supplier',integration_mode='employee_test_sandbox'");
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES(?,?,?)').run('employee-test-setup','Synthetic fixtures created',JSON.stringify({instanceId,scenarioCount:Object.keys(jobs).length,liveData:false}));
    db.exec('COMMIT');
    // Intake signature snapshots must see the already retained condition record.
    for(const module of modules)if(module.seedEmployeeOpsScenarios)await module.seedEmployeeOpsScenarios(db,{jobs,users,env});
    for(const module of modules)if(module.seedEmployeeSigningScenarios)await module.seedEmployeeSigningScenarios(db,{jobs,users,uploadDir:env.OWNERTRACKER_UPLOADS_DIR,env});
    const adapters=createEmployeeTestAdapters({db,env});
    adapters.record({kind:'email',destination:'preview@employee-test.invalid',event:'sandbox_setup',payload:{subject:'TEST APP — NOT LIVE',message:'Inspectable sandbox only. No outbound delivery attempted.'},idempotencyKey:'setup:'+instanceId});
    guide={testOnly:true,banner:'TEST APP — NOT LIVE',createdAt:marker.createdAt,jobs:Object.fromEntries(Object.entries(jobs).map(([key,row])=>[key,{id:row.id,ref:row.ref_number,customerId:row.customer_id,vehicleId:row.vehicle_id,stage:row.stage}])),users,limitations:['Fictional fixture states are setup history, not customer signatures or supplier confirmations.','Create and complete a fresh intake in the app to exercise the full accepted workflow.']};
  } catch(error) {if(db.isTransaction)db.exec('ROLLBACK');throw error;} finally {db.close();}
  fs.chmodSync(env.OWNERTRACKER_DB,0o600);
  writePrivate(path.join(runtimeRoot,'runtime.json'),{version:1,testOnly:true,env});
  writePrivate(path.join(runtimeRoot,'credentials.json'),{testOnly:true,accounts});
  writePrivate(path.join(runtimeRoot,'scenario-guide.json'),guide);
  return {runtimeRoot,configPath:path.join(runtimeRoot,'runtime.json'),credentialsPath:path.join(runtimeRoot,'credentials.json'),scenarioGuidePath:path.join(runtimeRoot,'scenario-guide.json'),url:env.PUBLIC_BASE_URL};
}

export function readEmployeeTestRuntime(runtimeRoot=defaultRuntimeRoot) {
  const root=assertTestRuntimeRoot(path.resolve(runtimeRoot),{appRoot});
  const file=assertPrivateTestPath(path.join(root,'runtime.json'));
  const config=JSON.parse(fs.readFileSync(file,'utf8'));
  if(config?.version!==1||config.testOnly!==true||config.env?.EMPLOYEE_TEST_RUNTIME_ROOT!==root||config.env?.EMPLOYEE_TEST_MODE!=='true'||config.env?.EMPLOYEE_APP_ENABLED!=='true')throw Error('Invalid employee test runtime configuration; both test feature flags must remain explicit');
  validateEmployeeTestEnvironment(config.env,{appRoot});
  return config;
}

export function employeeCliArgs(args=process.argv.slice(2)) {
  const result={};
  for(let index=0;index<args.length;index++) {
    const key=args[index],value=args[++index];
    if(!['--runtime-root','--port','--public-base-url'].includes(key)||!value)throw Error('Usage: --runtime-root PRIVATE_NEW_DIRECTORY [--port 18879] [--public-base-url https://employee.test]');
    result[key==='--runtime-root'?'runtimeRoot':key==='--port'?'port':'publicBaseUrl']=value;
  }
  return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const result=await setupEmployeeTest(employeeCliArgs());
    console.log('TEST APP — NOT LIVE. Synthetic runtime created.');
    console.log('Runtime: '+result.runtimeRoot);
    console.log('Private role credentials: '+result.credentialsPath);
    console.log('Synthetic scenario guide: '+result.scenarioGuidePath);
    console.log('Start: node scripts/start-employee-test.mjs --runtime-root '+JSON.stringify(result.runtimeRoot));
  } catch(error){console.error(error.message);process.exitCode=1;}
}


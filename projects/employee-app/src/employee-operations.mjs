// Employee workflow state is attached to authoritative Owner Tracker work orders.
// No purchase, payment, customer export or outbound message is performed here.
import crypto from 'node:crypto';
import {hasCurrentAuthorization,installAuthorizations} from './authorizations.mjs';
import {employeeAuthorizationSummary} from './employee-signing.mjs';
import {assertAssignmentStaff} from './shop-roster.mjs';
import {assertJobStageChange} from './job-policy.mjs';
import {vehicleCheckinRoutes} from './vehicle-checkin.mjs';

const staffRoles=new Set(['owner','manager','service_writer','advisor','technician']);
const deskRoles=new Set(['owner','manager','service_writer','advisor']);
const managerRoles=new Set(['owner','manager']);
const progresses=new Set(['intake','diagnosing','waiting_authorization','waiting_parts','in_progress','paused','repair_complete','ready']);
const stageByProgress={intake:'Intake',diagnosing:'Diagnosing',waiting_authorization:'Awaiting Approval',waiting_parts:'Parts Ordered',in_progress:'In Progress',repair_complete:'Quality Check',ready:'Ready'};
const progressByStage={'Intake':'intake','Diagnosing':'diagnosing','Awaiting Approval':'waiting_authorization','Parts Ordered':'waiting_parts','In Progress':'in_progress','Quality Check':'repair_complete','Ready':'ready','Picked Up':'picked_up','Closed':'closed','Declined':'declined'};
export const employeeQcChecklist=Object.freeze([
  {key:'authorizedWorkVerified',label:'Verify the authorized work is complete.'},
  {key:'fastenersFluidsChecked',label:'Check relevant fasteners, fluids and safety items.'},
  {key:'functionTestPassed',label:'Record a successful applicable function test.'},
  {key:'evidenceRecorded',label:'Record test results and completion evidence.'}
]);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const clean=(value,max=4000)=>String(value??'').trim().slice(0,max);
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const has=(db,table)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const transaction=(db,fn)=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}};
const jobProgress=(wo,s)=>s.progress==='paused'&&wo.stage==='In Progress'?'paused':(progressByStage[wo.stage]||s.progress||'intake');
const order=(db,id)=>{const row=db.prepare('SELECT * FROM work_orders WHERE id=?').get(id);if(!row)fail(404,'Work order not found');return row;};
const state=(db,id)=>db.prepare('SELECT * FROM employee_job_state WHERE work_order_id=?').get(id)||{work_order_id:id,progress:null,version:0,work_revision:0,blocker:'',last_update_at:null,last_contacted_at:null};
const person=(db,id)=>{const row=db.prepare('SELECT id,COALESCE(display_name,username) name FROM users WHERE id=?').get(id);return row?{id:row.id,name:row.name}:null;};
function access(db,id,user){
  if(!user)fail(401,'Login required');
  const current=db.prepare('SELECT id,role,active FROM users WHERE id=?').get(user.id);
  if(!current||current.active!==1||current.role!==user.role)fail(401,'Employee session is no longer active');
  if(!staffRoles.has(user.role))fail(403,'Employee workspace permission required');
  const wo=order(db,id);
  if(user.role==='technician'&&Number(wo.assigned_user_id)!==Number(user.id))fail(403,'This job is not assigned to you');
  return wo;
}
function assertOpen(wo){if(['Closed','Picked Up','Declined'].includes(wo.stage))fail(409,'This job is closed for technician work');}
function approval(db,id,summary=employeeAuthorizationSummary){
  const wo=order(db,id),native=summary(db,id)||{};
  const retained=hasCurrentAuthorization(db,id);
  // A native document with missing/tampered retained evidence must never regain
  // permission through its legacy purchasing bridge. Existing legacy-only jobs
  // retain their established authorization path.
  const nativeRepair=(native.documents||[]).some(doc=>['repair_estimate','supplemental_approval'].includes(doc.kind));
  const authorized=retained&&(nativeRepair||native.diagnosticPolicy?native.repairAuthorized:true);
  const cap=native.approvedRepairCapCents??(authorized?Math.round(wo.estimate_total*100):null);
  return {documents:(native.documents||[]).map(doc=>({id:doc.id,kind:doc.kind,status:doc.status,signerName:doc.signerName||null,signedAt:doc.signedAt||null})),
    approvedServiceTest:authorized&&native.repairAuthorized?(native.documents||[]).find(doc=>['repair_estimate','supplemental_approval'].includes(doc.kind)&&doc.status==='completed'&&!doc.supersededBy&&!doc.voidedAt)?.snapshot?.serviceTest?.choice||null:null,repairAuthorized:!!authorized,diagnosticMode:native.diagnosticPolicy?.mode||null,diagnosticAuthorized:native.diagnosticPolicy?.mode==='specific_work'?false:!!native.diagnosticAuthorized||!!authorized,
    approvedRepairCapCents:cap,pickupAcknowledged:!!native.pickupAcknowledged};
}
function latestQc(db,id){
  const row=db.prepare('SELECT * FROM employee_qc_checks WHERE work_order_id=? ORDER BY id DESC LIMIT 1').get(id);
  if(!row)return null;
  const review=db.prepare('SELECT * FROM employee_qc_reviews WHERE qc_id=? ORDER BY id DESC LIMIT 1').get(row.id);
  return {...row,review,usable:row.work_revision===state(db,id).work_revision&&(review?review.decision==='approve':row.result==='passed')};
}
export function installEmployeeOperations(db){
  installAuthorizations(db);
  db.exec(`CREATE TABLE IF NOT EXISTS employee_job_state(
    work_order_id INTEGER PRIMARY KEY REFERENCES work_orders(id),progress TEXT,version INTEGER NOT NULL DEFAULT 1,
    work_revision INTEGER NOT NULL DEFAULT 0,blocker TEXT NOT NULL DEFAULT '',last_update_at TEXT NOT NULL,last_contacted_at TEXT);
  CREATE TABLE IF NOT EXISTS employee_findings(
    id INTEGER PRIMARY KEY AUTOINCREMENT,work_order_id INTEGER NOT NULL REFERENCES work_orders(id),kind TEXT NOT NULL,
    body TEXT NOT NULL,visibility TEXT NOT NULL CHECK(visibility IN ('internal','customer_draft')),fault_code TEXT NOT NULL DEFAULT '',
    measurement_json TEXT NOT NULL DEFAULT 'null',actor_id INTEGER NOT NULL REFERENCES users(id),created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS employee_parts_requests(
    id INTEGER PRIMARY KEY AUTOINCREMENT,work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
    part_requirement_id INTEGER NOT NULL REFERENCES part_requirements(id),reason TEXT NOT NULL,urgency TEXT NOT NULL,
    photo_id INTEGER REFERENCES media(id),actor_id INTEGER NOT NULL REFERENCES users(id),created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS employee_labor_sessions(
    id INTEGER PRIMARY KEY AUTOINCREMENT,work_order_id INTEGER NOT NULL REFERENCES work_orders(id),actor_id INTEGER NOT NULL REFERENCES users(id),
    mode TEXT NOT NULL CHECK(mode IN ('diagnostic','repair')),status TEXT NOT NULL CHECK(status IN ('running','paused','finished')),
    started_at TEXT NOT NULL,active_since TEXT,ended_at TEXT,seconds INTEGER NOT NULL DEFAULT 0 CHECK(seconds>=0),updated_at TEXT NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS employee_one_running_labor ON employee_labor_sessions(actor_id) WHERE status='running';
  CREATE TABLE IF NOT EXISTS employee_qc_checks(
    id INTEGER PRIMARY KEY AUTOINCREMENT,work_order_id INTEGER NOT NULL REFERENCES work_orders(id),work_revision INTEGER NOT NULL,
    checklist_json TEXT NOT NULL,results TEXT NOT NULL,exception TEXT NOT NULL,result TEXT NOT NULL,
    actor_id INTEGER NOT NULL REFERENCES users(id),created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS employee_qc_reviews(
    id INTEGER PRIMARY KEY AUTOINCREMENT,qc_id INTEGER NOT NULL REFERENCES employee_qc_checks(id),decision TEXT NOT NULL,
    reason TEXT NOT NULL,actor_id INTEGER NOT NULL REFERENCES users(id),created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS employee_operation_events(
    id INTEGER PRIMARY KEY AUTOINCREMENT,work_order_id INTEGER NOT NULL REFERENCES work_orders(id),actor_id INTEGER NOT NULL REFERENCES users(id),
    action TEXT NOT NULL,detail_json TEXT NOT NULL,created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS employee_operation_requests(
    request_key TEXT PRIMARY KEY,work_order_id INTEGER NOT NULL REFERENCES work_orders(id),actor_id INTEGER NOT NULL REFERENCES users(id),
    operation TEXT NOT NULL,payload_sha256 TEXT NOT NULL,result_json TEXT NOT NULL,created_at TEXT NOT NULL);`);
  db.exec(`INSERT INTO employee_job_state(work_order_id,version,last_update_at)
    SELECT id,1,COALESCE(updated_at,created_at,CURRENT_TIMESTAMP) FROM work_orders WHERE id NOT IN (SELECT work_order_id FROM employee_job_state);
    CREATE TRIGGER IF NOT EXISTS employee_state_new_job AFTER INSERT ON work_orders
    BEGIN INSERT OR IGNORE INTO employee_job_state(work_order_id,version,last_update_at) VALUES(NEW.id,1,COALESCE(NEW.updated_at,CURRENT_TIMESTAMP)); END;
    DROP TRIGGER IF EXISTS employee_state_legacy_edit;
    CREATE TRIGGER employee_state_legacy_edit AFTER UPDATE ON work_orders
    BEGIN UPDATE employee_job_state SET version=version+1,last_contacted_at=CASE WHEN NEW.stage='Ready' AND OLD.stage<>'Ready' THEN NULL ELSE last_contacted_at END WHERE work_order_id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS employee_qc_legacy_repair_resumed AFTER UPDATE OF stage ON work_orders
    WHEN NEW.stage='In Progress' AND OLD.stage<>'In Progress'
    BEGIN UPDATE employee_job_state SET work_revision=work_revision+1 WHERE work_order_id=NEW.id; END;`);
  for(const table of ['employee_findings','employee_parts_requests','employee_qc_checks','employee_qc_reviews','employee_operation_events','employee_operation_requests'])db.exec(`
    CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'Employee evidence is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'Employee evidence is retained'); END;`);
}

export function assertEmployeeWorkGate(db,id,nextProgress,{authorizationSummary=employeeAuthorizationSummary}={}){
  const wo=order(db,id);assertOpen(wo);
  if(!['diagnosing','in_progress','repair_complete','ready'].includes(nextProgress))return true;
  const signed=approval(db,id,authorizationSummary);
  if(nextProgress==='diagnosing'){
    if(signed.diagnosticMode==='specific_work')fail(409,'This customer requested specific work without diagnostics. Obtain a separate diagnostic agreement before diagnosing.');
    if(!signed.diagnosticAuthorized&&!signed.repairAuthorized)fail(409,'Waiting for current diagnostic or repair authorization');
  }else{
    const total=Math.round(Number(wo.estimate_total)*100);
    if(!signed.repairAuthorized)fail(409,'Waiting for current signed repair scope and estimate authorization');
    if(!Number.isSafeInteger(total)||total<0||signed.approvedRepairCapCents===null||total>signed.approvedRepairCapCents)fail(409,'Work exceeds the signed spending cap; obtain supplemental approval');
  }
  return true;
}
export function assertEmployeeReadyGate(db,id,{authorizationSummary=employeeAuthorizationSummary}={}){
  assertEmployeeWorkGate(db,id,'ready',{authorizationSummary});
  const wo=order(db,id),s=state(db,id);
  if(!['repair_complete','ready'].includes(s.progress)&&wo.stage!=='Quality Check'&&wo.stage!=='Ready')fail(409,'Mark repair complete before Ready');
  const qc=latestQc(db,id);
  if(!qc?.usable)fail(409,'Ready requires current passed QC or a documented manager-approved QC exception');
  if(db.prepare("SELECT id FROM employee_labor_sessions WHERE work_order_id=? AND status='running'").get(id))fail(409,'Finish or pause active labor before Ready');
  return true;
}

export function scopedEmployeeJob(db,id,user,{authorizationSummary=employeeAuthorizationSummary,detail=true}={}){
  const wo=access(db,id,user),s=state(db,id),signed=approval(db,id,authorizationSummary);
  const custody=has(db,'unit_custody')?db.prepare('SELECT status,work_order_id,lot_location,keys_tag FROM unit_custody WHERE vehicle_id=?').get(wo.vehicle_id):null;
  const parts=db.prepare('SELECT id,item_ref,description,qty_needed,qty_on_hand,qty_received,qty_ordered,status FROM part_requirements WHERE work_order_id=? AND active=1 ORDER BY id').all(id);
  const waiting=parts.some(p=>Number(p.qty_on_hand)+Number(p.qty_received)<Number(p.qty_needed));
  const qc=latestQc(db,id);
  const out={id:wo.id,refNumber:wo.ref_number||String(wo.id),customerName:wo.customer_name||'',customerId:wo.customer_id,vehicleId:wo.vehicle_id,
    machine:wo.unit_label||[wo.year,wo.make,wo.model].filter(Boolean).join(' '),serial:wo.serial||'',complaint:wo.complaint||'',authorizedWork:wo.authorized_work||'',
    priority:wo.priority||'normal',nextAction:wo.next_action||'',location:custody?.lot_location||'',keyTag:custody?.keys_tag||'',
    stage:wo.stage,progress:jobProgress(wo,s),
    version:s.version,workOrderRevision:wo.revision??null,assignment:person(db,wo.assigned_user_id),approval:signed,
    partsStatus:parts.length?(waiting?'waiting':'available'):'none',qcStatus:qc?(qc.usable?'passed':qc.work_revision!==s.work_revision?'stale':qc.review?.decision==='reject'?'failed':qc.result):'due',
    paymentStatus:Number(wo.balance)>0.005?'unpaid':'settled',custodyStatus:custody?.status||'not_checked_in',blocker:s.blocker,
    updatedAt:s.last_update_at||wo.updated_at,lastContactedAt:s.last_contacted_at||null,qcChecklist:employeeQcChecklist};
  if(!detail)return out;
  out.findings=db.prepare('SELECT * FROM employee_findings WHERE work_order_id=? ORDER BY id DESC LIMIT 200').all(id).map(row=>({id:row.id,kind:row.kind,body:row.body,visibility:row.visibility,faultCode:row.fault_code,measurement:JSON.parse(row.measurement_json),author:person(db,row.actor_id),createdAt:row.created_at}));
  out.partsRequests=db.prepare(`SELECT r.id,r.reason,r.urgency,r.photo_id,r.actor_id,r.created_at,p.id part_id,p.item_ref,p.description,p.qty_needed,p.status FROM employee_parts_requests r JOIN part_requirements p ON p.id=r.part_requirement_id WHERE r.work_order_id=? ORDER BY r.id DESC`).all(id).map(row=>({id:row.id,partRequirementId:row.part_id,partNumber:row.item_ref,description:row.description,quantity:row.qty_needed,status:row.status,reason:row.reason,urgency:row.urgency,photoId:row.photo_id,author:person(db,row.actor_id),createdAt:row.created_at}));
  out.parts=parts.map(row=>({id:row.id,partNumber:row.item_ref,description:row.description,quantity:row.qty_needed,received:row.qty_received,onHand:row.qty_on_hand,ordered:row.qty_ordered,status:row.status}));
  const quotedLabor=db.prepare("SELECT SUM(qty) hours,COUNT(*) count FROM work_order_lines WHERE work_order_id=? AND lower(line_type)='labor'").get(id);out.quotedLaborHours=quotedLabor.count?Number(quotedLabor.hours):null;
  out.laborSessions=db.prepare('SELECT * FROM employee_labor_sessions WHERE work_order_id=? ORDER BY id DESC').all(id).map(row=>({id:row.id,mode:row.mode,status:row.status,startedAt:row.started_at,activeSince:row.active_since,endedAt:row.ended_at,seconds:row.seconds,technician:person(db,row.actor_id)}));
  out.qcChecks=db.prepare('SELECT * FROM employee_qc_checks WHERE work_order_id=? ORDER BY id DESC LIMIT 30').all(id).map(row=>({id:row.id,checklist:JSON.parse(row.checklist_json),results:row.results,exception:row.exception,result:row.result,technician:person(db,row.actor_id),createdAt:row.created_at,reviews:db.prepare('SELECT decision,reason,actor_id,created_at FROM employee_qc_reviews WHERE qc_id=? ORDER BY id').all(row.id).map(r=>({decision:r.decision,reason:r.reason,reviewer:person(db,r.actor_id),createdAt:r.created_at}))}));
  out.history=wo.vehicle_id?db.prepare("SELECT id,ref_number,complaint,authorized_work,stage,date_closed FROM work_orders WHERE vehicle_id=? AND customer_id=? AND id<>? AND stage IN ('Closed','Picked Up') ORDER BY id DESC LIMIT 5").all(wo.vehicle_id,wo.customer_id,id).map(row=>({refNumber:row.ref_number,complaint:row.complaint,authorizedWork:row.authorized_work,stage:row.stage,completedAt:row.date_closed})):[];
  out.media=db.prepare('SELECT id,scope,caption,mime_type,created_at,customer_visible FROM media WHERE work_order_id=? ORDER BY id DESC LIMIT 100').all(id).map(row=>({id:row.id,scope:row.scope,caption:row.caption,mimeType:row.mime_type,createdAt:row.created_at,visibility:row.customer_visible?'customer_visible':'internal',url:`/api/media/${row.id}`}));
  return out;
}

export function employeeOperationsRoutes({db,currentUser,json,readBody,authorizationSummary=employeeAuthorizationSummary,now=()=>Date.now(),testCommunications=null,testMode=process.env.EMPLOYEE_TEST_MODE==='true'}){
  installEmployeeOperations(db);
  const timestamp=()=>new Date(now()).toISOString();
  const job=(id,user,detail=true)=>scopedEmployeeJob(db,id,user,{authorizationSummary,detail});
  function touch(id,{progress,blocker,invalidateQc=false,contact=false}={}){
    const s=state(db,id);
    db.prepare(`INSERT INTO employee_job_state(work_order_id,progress,version,work_revision,blocker,last_update_at,last_contacted_at) VALUES(?,?,1,?,?,?,?)
      ON CONFLICT(work_order_id) DO UPDATE SET progress=excluded.progress,version=employee_job_state.version+1,work_revision=excluded.work_revision,blocker=excluded.blocker,last_update_at=excluded.last_update_at,last_contacted_at=excluded.last_contacted_at`)
      .run(id,progress??jobProgress(order(db,id),s),s.work_revision+(invalidateQc?1:0),blocker??s.blocker,timestamp(),contact?timestamp():(progress==='ready'&&s.progress!=='ready'?null:s.last_contacted_at));
  }
  function audit(id,user,action,detail){
    db.prepare('INSERT INTO employee_operation_events(work_order_id,actor_id,action,detail_json,created_at) VALUES(?,?,?,?,?)').run(id,user.id,action,JSON.stringify(detail),timestamp());
    db.prepare('INSERT INTO audit_log(work_order_id,actor,action,detail) VALUES(?,?,?,?)').run(id,user.username,`Employee ${action}`,JSON.stringify(detail));
  }
  function mutate(id,user,operation,input,fn){
    const key=clean(input.requestKey,100);
    if(!/^[A-Za-z0-9_-]{16,100}$/.test(key))fail(400,'A valid retry requestKey is required');
    const fingerprint=sha(JSON.stringify(canonical({operation,input,actor:user.id,id})));
    return transaction(db,()=>{
      access(db,id,user);
      const prior=db.prepare('SELECT * FROM employee_operation_requests WHERE request_key=?').get(key);
      if(prior){if(prior.payload_sha256!==fingerprint)fail(409,'Retry key was already used for different work');return {...JSON.parse(prior.result_json),replayed:true};}
      const result=fn()||{};
      db.prepare('INSERT INTO employee_operation_requests VALUES(?,?,?,?,?,?,?)').run(key,id,user.id,operation,fingerprint,JSON.stringify(result),timestamp());
      return result;
    });
  }
  return async function employeeOperationsRouter(req,res,p){
    if(!p.startsWith('/api/employee/jobs')&&p!=='/api/employee/queues')return false;
    const respond=(status,value)=>{json(res,status,value,{'cache-control':'no-store'});return true;};
    try{
      const user=currentUser(req);if(!user)fail(401,'Login required');
      const active=db.prepare('SELECT active,role FROM users WHERE id=?').get(user.id);
      if(!active||active.active!==1||active.role!==user.role)fail(401,'Employee session is no longer active');
      if(!staffRoles.has(user.role))fail(403,'Employee workspace permission required');
      if((p==='/api/employee/jobs'||p==='/api/employee/queues')&&req.method==='GET'){
        if(p.endsWith('/queues')&&!deskRoles.has(user.role))fail(403,'Desk queue permission required');
        const rows=user.role==='technician'?db.prepare("SELECT id FROM work_orders WHERE assigned_user_id=? AND stage NOT IN ('Closed','Picked Up') ORDER BY updated_at DESC LIMIT 250").all(user.id):db.prepare("SELECT id FROM work_orders WHERE stage NOT IN ('Closed','Picked Up') ORDER BY updated_at DESC LIMIT 500").all();
        const jobs=rows.map(row=>job(row.id,user,false));
        if(p.endsWith('/jobs'))return respond(200,{jobs});
        const staleCutoff=now()-48*3600000;
        return respond(200,{queues:{awaitingSignature:jobs.filter(j=>j.approval.documents.some(d=>['pending','paper_pending','draft'].includes(d.status))),awaitingAuthorization:jobs.filter(j=>j.progress==='waiting_authorization'||(!j.approval.repairAuthorized&&['in_progress','repair_complete'].includes(j.progress))),waitingParts:jobs.filter(j=>j.partsStatus==='waiting'),stale:jobs.filter(j=>Date.parse(String(j.updatedAt).replace(' ','T')+(String(j.updatedAt).includes('Z')?'':'Z'))<staleCutoff),qcDue:jobs.filter(j=>j.progress==='repair_complete'&&j.qcStatus!=='passed'),readyUncontacted:jobs.filter(j=>j.progress==='ready'&&!j.lastContactedAt),pickupPending:jobs.filter(j=>j.progress==='ready'&&j.custodyStatus==='in_lot')}});
      }
      const m=p.match(/^\/api\/employee\/jobs\/(\d+)(?:\/(notes|parts-requests|labor|qc|contact|communications)(?:\/(\d+)\/(review))?)?$/);
      if(!m)return respond(404,{error:'Employee operation not found'});
      const id=Number(m[1]),action=m[2],wo=access(db,id,user);
      if(!action&&req.method==='GET')return respond(200,{job:job(id,user)});
      if(!action&&req.method==='PATCH'){
        const input=await readBody(req,20000);
        transaction(db,()=>{
          const current=access(db,id,user);assertOpen(current);const s=state(db,id);
          if(!Number.isInteger(input.version)||input.version!==s.version)fail(409,'Job changed on another device. Reload before saving');
          const progress=input.progress??jobProgress(current,s);
          if(!progresses.has(progress))fail(400,'Choose a valid repair progress');
          if(progress==='ready'&&!deskRoles.has(user.role))fail(403,'Desk permission required to mark Ready');
          assertEmployeeWorkGate(db,id,progress,{authorizationSummary});
          if(progress==='ready')assertEmployeeReadyGate(db,id,{authorizationSummary});
          let assigned=current.assigned_user_id;
          if(Object.hasOwn(input,'assignedUserId')){if(!deskRoles.has(user.role))fail(403,'Assignment requires desk permission');assigned=assertAssignmentStaff(db,input.assignedUserId);}
          const nextAction=Object.hasOwn(input,'nextAction')?clean(input.nextAction,500):current.next_action;
          const stage=stageByProgress[progress]||current.stage;assertJobStageChange(current,stage);
          db.prepare('UPDATE work_orders SET stage=?,next_action=?,assigned_user_id=?,updated_at=? WHERE id=?').run(stage,nextAction,assigned,timestamp(),id);
          touch(id,{progress,blocker:Object.hasOwn(input,'blocker')?clean(input.blocker,1000):s.blocker,invalidateQc:progress==='in_progress'&&s.progress!=='in_progress'});
          audit(id,user,'progress updated',{from:s.progress||progressByStage[current.stage],progress,assignedUserId:assigned});
        });
        return respond(200,{ok:true,job:job(id,user)});
      }
      if(req.method!=='POST')return respond(405,{error:'Method not allowed'});
      const input=await readBody(req,30000);
      const result=mutate(id,user,action+(m[4]?`-${m[3]}-${m[4]}`:''),input,()=>{
        const current=access(db,id,user);assertOpen(current);
        if(action==='notes'){
          const kind=clean(input.kind||'note',30),body=clean(input.body),visibility=input.visibility??'internal';
          if(!['finding','note','work_performed','blocker','recommendation','fault_code','measurement'].includes(kind)||!body)fail(400,'A valid note kind and body are required');
          if(!['internal','customer_draft'].includes(visibility))fail(400,'Notes may be internal or a customer update draft');
          let measurement=null;
          if(input.measurement!==undefined){const m=input.measurement;const value=Number(m?.value);if(!m||!clean(m.name,100)||(m.value===''||m.value===null||m.value===undefined)||!Number.isFinite(value)||!clean(m.unit,40))fail(400,'Measurements require a name, numeric value and unit');measurement={name:clean(m.name,100),value,unit:clean(m.unit,40)};}
          if(measurement?.name==='Additional labor requested'&&(measurement.unit!=='hours'||measurement.value<=0||measurement.value>1000))fail(400,'Additional labor requests need positive hours up to1000; they do not approve or bill work');
          if(kind==='measurement'&&!measurement)fail(400,'Measurement value and units are required');
          const fault=clean(input.faultCode,100);if(kind==='fault_code'&&!fault)fail(400,'Fault code is required');
          const r=db.prepare('INSERT INTO employee_findings(work_order_id,kind,body,visibility,fault_code,measurement_json,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,kind,body,visibility,fault,JSON.stringify(measurement),user.id,timestamp());
          touch(id,{invalidateQc:kind==='work_performed'||measurement?.name==='Additional labor requested',...(measurement?.name==='Additional labor requested'?{progress:'waiting_authorization',blocker:'Additional labor requested: '+measurement.value+' hours. Review the findings and obtain approval before exceeding quoted scope.'}:{})});audit(id,user,'note added',{findingId:Number(r.lastInsertRowid),kind,visibility});return {findingId:Number(r.lastInsertRowid)};
        }
        if(action==='parts-requests'){
          const description=clean(input.description,500),reason=clean(input.reason,1000),quantity=Number(input.quantity),urgency=input.urgency??'normal';
          if(!description||!reason||!Number.isFinite(quantity)||quantity<=0||quantity>10000||!['normal','urgent'].includes(urgency))fail(400,'Description, reason, positive quantity and urgency are required');
          const photo=input.photoId==null?null:Number(input.photoId);
          if(photo!==null&&!db.prepare('SELECT id FROM media WHERE id=? AND work_order_id=?').get(photo,id))fail(409,'Parts photo must belong to this work order');
          const r=db.prepare(`INSERT INTO part_requirements(work_order_id,source,source_key,item_ref,description,qty_needed,status,notes) VALUES(?,'employee',?,?,?,?,'needs_source',?)`).run(id,`employee:${crypto.randomUUID()}`,clean(input.partNumber,200),description,quantity,reason);
          const request=db.prepare('INSERT INTO employee_parts_requests(work_order_id,part_requirement_id,reason,urgency,photo_id,actor_id,created_at) VALUES(?,?,?,?,?,?,?)').run(id,Number(r.lastInsertRowid),reason,urgency,photo,user.id,timestamp());
          touch(id);audit(id,user,'part requested',{requestId:Number(request.lastInsertRowid),partRequirementId:Number(r.lastInsertRowid),quantity,urgency});return {requestId:Number(request.lastInsertRowid),partRequirementId:Number(r.lastInsertRowid)};
        }
        if(action==='labor'){
          const verb=input.action,mode=input.mode??'repair';if(!['diagnostic','repair'].includes(mode))fail(400,'Choose diagnostic or repair labor');
          let session=input.sessionId?db.prepare('SELECT * FROM employee_labor_sessions WHERE id=? AND work_order_id=?').get(Number(input.sessionId),id):null;
          if(input.sessionId&&!session)fail(404,'Labor session not found');
          if(session&&session.actor_id!==user.id&&!managerRoles.has(user.role))fail(403,'Only your own labor session can be changed');
          const laborGate=()=>assertEmployeeWorkGate(db,id,(session?.mode||mode)==='diagnostic'?'diagnosing':'in_progress',{authorizationSummary});
          if(verb==='start'){
            laborGate();
            if(db.prepare("SELECT id FROM employee_labor_sessions WHERE actor_id=? AND status='running'").get(session?.actor_id||user.id))fail(409,'Pause or finish the running labor session first');
            if(session){if(session.status!=='paused')fail(409,'Only paused labor may resume');db.prepare("UPDATE employee_labor_sessions SET status='running',active_since=?,updated_at=? WHERE id=?").run(timestamp(),timestamp(),session.id);}
            else{const r=db.prepare("INSERT INTO employee_labor_sessions(work_order_id,actor_id,mode,status,started_at,active_since,updated_at) VALUES(?,?,?,'running',?,?,?)").run(id,user.id,mode,timestamp(),timestamp(),timestamp());session={id:Number(r.lastInsertRowid),mode};}
            touch(id,{invalidateQc:true});
          }else if(verb==='pause'||verb==='finish'){
            if(!session)fail(400,'Choose a labor session');if(session.status==='finished')fail(409,'Labor is already finished');
            if(verb==='pause'&&session.status!=='running')fail(409,'Only running labor may pause');
            const seconds=session.seconds+(session.status==='running'?Math.max(0,Math.floor((now()-Date.parse(session.active_since))/1000)):0);
            db.prepare('UPDATE employee_labor_sessions SET status=?,seconds=?,active_since=NULL,ended_at=?,updated_at=? WHERE id=?').run(verb==='finish'?'finished':'paused',seconds,verb==='finish'?timestamp():null,timestamp(),session.id);touch(id);
          }else if(verb==='manual'||verb==='correct'){
            const minutes=Number(input.minutes),reason=clean(input.reason,1000);
            if(!Number.isFinite(minutes)||minutes<0||minutes>1440||reason.length<5)fail(400,'Time entry needs minutes from 0 to 1440 and a correction/entry reason');
            if(verb==='correct'){
              if(!managerRoles.has(user.role))fail(403,'A manager must approve a labor correction');
              if(!session||session.status==='running')fail(409,'Select a paused or finished labor session to correct');
              audit(id,user,'labor correction',{sessionId:session.id,beforeSeconds:session.seconds,afterSeconds:Math.round(minutes*60),reason});
              db.prepare('UPDATE employee_labor_sessions SET seconds=?,updated_at=? WHERE id=?').run(Math.round(minutes*60),timestamp(),session.id);
            }else{
              laborGate();const r=db.prepare("INSERT INTO employee_labor_sessions(work_order_id,actor_id,mode,status,started_at,ended_at,seconds,updated_at) VALUES(?,?,?,'finished',?,?,?,?)").run(id,user.id,mode,timestamp(),timestamp(),Math.round(minutes*60),timestamp());session={id:Number(r.lastInsertRowid),mode};
              touch(id,{invalidateQc:true});
            }
            if(verb==='correct')touch(id);
          }else fail(400,'Choose start, pause, finish, manual or correct labor action');
          audit(id,user,`labor ${verb}`,{sessionId:session.id,reason:clean(input.reason,1000)});return {sessionId:session.id};
        }
        if(action==='qc'&&m[4]==='review'){
          if(!managerRoles.has(user.role))fail(403,'QC exceptions require manager review');
          const row=db.prepare('SELECT * FROM employee_qc_checks WHERE id=? AND work_order_id=?').get(Number(m[3]),id);
          if(!row)fail(404,'QC record not found');
          const reason=clean(input.reason,1000);if(!['approve','reject'].includes(input.decision)||reason.length<5)fail(400,'Choose a decision and provide a review reason');
          if(row.work_revision!==state(db,id).work_revision)fail(409,'This QC was superseded by further work; complete QC again');
          const r=db.prepare('INSERT INTO employee_qc_reviews(qc_id,decision,reason,actor_id,created_at) VALUES(?,?,?,?,?)').run(row.id,input.decision,reason,user.id,timestamp());
          touch(id);audit(id,user,'QC reviewed',{qcId:row.id,decision:input.decision,reason});return {reviewId:Number(r.lastInsertRowid)};
        }
        if(action==='qc'){
          assertEmployeeWorkGate(db,id,'repair_complete',{authorizationSummary});
          if(jobProgress(current,state(db,id))!=='repair_complete')fail(409,'Mark repair complete before recording final QC');
          const method=input.verificationMethod||'not_recorded';if(!['not_recorded','not_performed','tank','lake'].includes(method))fail(400,'Record the actual verification method');
          const checklist=input.checklist,results=(method==='not_recorded'?'':`Verification actually performed: ${method}. This records results, not a fee or billing authorization.\n`)+clean(input.results,4000),exception=clean(input.exception,2000);
          if(!checklist||employeeQcChecklist.some(item=>typeof checklist[item.key]!=='boolean')||!clean(input.results,4000))fail(400,'Complete every QC checklist response and record test results');
          const approvedTest=approval(db,id,authorizationSummary).approvedServiceTest,mismatchedTest=approvedTest&&method!==approvedTest;
          const passed=employeeQcChecklist.every(item=>checklist[item.key])&&!exception&&!mismatchedTest;
          if(!passed&&exception.length<5)fail(400,mismatchedTest?'Record why the actual test differs from the customer-approved test; manager review and invoice reconciliation are required':'Failed or skipped QC needs an exception for manager review');
          const retained=Object.fromEntries(employeeQcChecklist.map(item=>[item.key,checklist[item.key]]));
          const r=db.prepare('INSERT INTO employee_qc_checks(work_order_id,work_revision,checklist_json,results,exception,result,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,state(db,id).work_revision,JSON.stringify(retained),results,exception,passed?'passed':'manager_review',user.id,timestamp());
          touch(id);audit(id,user,'QC recorded',{qcId:Number(r.lastInsertRowid),result:passed?'passed':'manager_review'});return {qcId:Number(r.lastInsertRowid)};
        }
        if(action==='communications'){
          if(!deskRoles.has(user.role))fail(403,'Customer communications require desk permission');
          if(!testMode||!testCommunications?.record)fail(503,'Employee communications are available only through the explicit test sandbox adapter');
          const channel=input.channel,body=clean(input.body,4000);
          if(!['sms','email'].includes(channel)||body.length<3||input.previewConfirmed!==true)fail(400,'Preview the message, select email or SMS, and explicitly confirm the preview');
          if(input.noteId!==undefined&&!db.prepare("SELECT id FROM employee_findings WHERE id=? AND work_order_id=? AND visibility='customer_draft'").get(Number(input.noteId),id))fail(409,'Only a customer update draft on this job may be selected');
          const customer=db.prepare('SELECT email,phone FROM customers WHERE id=?').get(current.customer_id);
          const destination=channel==='email'?(customer?.email||current.email||''):(customer?.phone||current.phone||'');
          const queued=testCommunications.record({kind:channel,destination,event:'employee_customer_update_preview',workOrderId:id,payload:{subject:clean(input.subject||`Work order ${current.ref_number||id} update`,200),message:body,customerId:current.customer_id,sourceId:input.noteId||null},idempotencyKey:`employee-message:${input.requestKey}`});
          audit(id,user,'customer message preview recorded',{outboxId:queued.id,channel,providerAccepted:false});
          return {communication:queued};
        }
        if(action==='contact'){
          if(!deskRoles.has(user.role))fail(403,'Customer contact recording requires desk permission');
          const method=input.method,note=clean(input.note,1000);if(!['phone','in_person','sms','email'].includes(method)||note.length<5)fail(400,'Record the actual contact method and outcome');
          touch(id,{contact:true});audit(id,user,'customer contact recorded',{method,note,delivery:'record_only'});return {};
        }
        fail(404,'Employee operation not found');
      });
      return respond(200,{ok:true,...result,job:job(id,user)});
    }catch(error){return respond(error.status||400,{error:error.status?error.message:'Employee operation could not be saved'});}
  };
}

// Fictional fixture support only. This does not manufacture customer consent or payments.
export async function seedEmployeeOpsScenarios(db,{jobs={},users={},env={}}={}){
  installEmployeeOperations(db);
  const idOf=value=>typeof value==='object'?value?.id:value;
  const actor=idOf(users.technician)||idOf(users.owner);
  if(!actor)return;
  const createdAt=new Date().toISOString();
  for(const [name,progress] of Object.entries({waitingParts:'waiting_parts',qcFailure:'repair_complete',readyUnpaid:'ready'})){
    const id=idOf(jobs[name]);if(!id)continue;
    db.prepare(`INSERT INTO employee_job_state(work_order_id,progress,version,work_revision,blocker,last_update_at) VALUES(?,?,1,1,?,?) ON CONFLICT(work_order_id) DO UPDATE SET progress=excluded.progress,work_revision=MAX(employee_job_state.work_revision,1),blocker=excluded.blocker`).run(id,progress,name==='qcFailure'?'Synthetic QC failure awaiting manager review':'',createdAt);
  }
  const waiting=idOf(jobs.waitingParts);
  if(waiting)db.prepare(`INSERT INTO part_requirements(work_order_id,source,source_key,item_ref,description,qty_needed,status,notes) VALUES(?,'employee','employee-fixture-waiting','SYNTHETIC-PART','Synthetic backordered service part',1,'needs_source','Fictional request for testing; no supplier order exists') ON CONFLICT(work_order_id,source_key) DO NOTHING`).run(waiting);
  const failed=idOf(jobs.qcFailure);
  if(failed&&!db.prepare('SELECT id FROM employee_qc_checks WHERE work_order_id=?').get(failed)){
    const checklist=Object.fromEntries(employeeQcChecklist.map(item=>[item.key,item.key!=='functionTestPassed']));
    db.prepare('INSERT INTO employee_qc_checks(work_order_id,work_revision,checklist_json,results,exception,result,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)').run(failed,1,JSON.stringify(checklist),'Synthetic test: vibration remains during function test','Investigate failed function test before release','manager_review',actor,createdAt);
  }
  const representative=idOf(jobs.representativeDropoff),deskId=idOf(users.frontdesk)||idOf(users.owner);
  if(representative&&deskId){
    const user=db.prepare('SELECT * FROM users WHERE id=?').get(deskId),wo=order(db,representative);
    const route=vehicleCheckinRoutes({db,currentUser:()=>user,json:(res,status,value)=>{res.status=status;res.value=value;},readBody:async req=>req.body,employeeEnabled:true});
    const call=async(p,method,body)=>{const res={};await route({method,body},res,p,new URL(p,'http://synthetic.invalid'));if(res.status>=400)throw Error('Synthetic representative check-in could not be provisioned: '+res.value?.error);return res.value;};
    let row=(await call('/api/vehicle-checkins','POST',{workOrderId:representative,customerId:wo.customer_id,vehicleId:wo.vehicle_id,requestKey:crypto.randomUUID()})).checkin;
    if(row.status!=='completed'){
      const reason='Synthetic fixture; no real machine evidence or physical inspection exists';
      row=(await call(`/api/vehicle-checkins/${row.id}`,'PATCH',{version:row.version,lotLocation:'Front lot',keysTag:'SYNTHETIC-KEY',conditionNotes:'Synthetic representative drop-off scenario; no real machine was inspected.',metadata:{representative:{type:'representative',name:'Jordan Example',authority:'Synthetic owner-stated drop-off permission'},trailer:{status:'present',details:'Synthetic trailer scenario'}},checklist:Object.fromEntries(row.configuration.checklist.map(item=>[item.key,false])),checklistSkipReasons:Object.fromEntries(row.configuration.checklist.map(item=>[item.key,reason])),evidenceSkipReason:reason})).checkin;
      await call(`/api/vehicle-checkins/${row.id}/complete`,'POST',{version:row.version,requestKey:crypto.randomUUID(),attestSkippedEvidence:true});
    }
  }
}



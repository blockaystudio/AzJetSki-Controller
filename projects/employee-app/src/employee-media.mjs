import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const employeeMediaCategories=Object.freeze(['intake_vin','intake_hours','intake_damage','diagnostic','failed_part','repair_progress','completed_work','qc']);
export const employeeMediaLimits=Object.freeze({maxBytes:12_000_000,maxPixels:40_000_000,maxDimension:12_000,displayDimension:2048,maxPerJob:200,maxStorageBytes:2_000_000_000,perMinute:30});
const roles=new Set(['owner','manager','advisor','service_writer','technician']);
const fail=(status,message,code)=>{throw Object.assign(new Error(message),{status,code});};
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const clean=(value,max)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
const filename=value=>clean(String(value||'photo').replaceAll('\\','/').split('/').at(-1),160).replace(/[^\p{L}\p{N} ._()-]/gu,'_').replace(/^\.+/,'')||'photo';
const key=value=>{if(typeof value!=='string'||!/^[-_A-Za-z0-9]{16,100}$/.test(value))fail(400,'A valid retry key is required','invalid_request_key');return value;};
const positive=value=>{const n=Number(value);if(!Number.isSafeInteger(n)||n<1)fail(400,'A saved repair is required');return n;};
const category=value=>{const v=value||'diagnostic';if(!employeeMediaCategories.includes(v))fail(400,'Choose a supported photo category');return v;};
const visibility=value=>{const v=value??'internal';if(!['internal','customer'].includes(v))fail(400,'Visibility must be internal or customer');return v;};
const transaction=(db,action)=>{db.exec('BEGIN IMMEDIATE');try{const result=action();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}};
const heicFallback=()=>fail(415,'This server cannot decode this HEIC/HEIF photo. Choose a JPEG from the gallery, use the phone’s Most Compatible camera setting, or convert it to JPEG before retrying. The original has not been saved.','heic_conversion_required');

export function employeeMediaCapabilities(){
  const heic=sharp.format.heif?.input?.fileSuffix?.some(ext=>['.heic','.heif'].includes(ext))===true;
  return {formats:['image/jpeg','image/png','image/webp'],heic:heic?'decode_available':'conversion_required',limits:employeeMediaLimits,originals:'owner_manager_or_assigned_technician',customerVisibilitySendsMessage:false};
}

function imageBytes(dataBase64,mimeType,maxBytes){
  if(typeof dataBase64!=='string'||dataBase64.length>Math.ceil(maxBytes/3)*4+150)fail(413,'Photo exceeds the 12 MB upload limit','image_too_large');
  let encoded=dataBase64;
  if(encoded.startsWith('data:')){const match=encoded.match(/^data:([^;,]+);base64,([\s\S]*)$/);if(!match||match[1].toLowerCase()!==mimeType)fail(415,'Photo data type does not match its declared image type','mime_mismatch');encoded=match[2];}
  if(!encoded.length||encoded.length%4!==0||! /^[A-Za-z0-9+/]*={0,2}$/.test(encoded))fail(400,'Photo data is incomplete or invalid base64','invalid_image');
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded)fail(400,'Photo data is incomplete or invalid base64','invalid_image');
  if(!bytes.length)fail(400,'Photo data is empty','invalid_image');
  if(bytes.length>maxBytes)fail(413,'Photo exceeds the 12 MB upload limit','image_too_large');
  return bytes;
}

// A full decode is required: a plausible header alone is never accepted.
export async function processEmployeeImage(input,{limits=employeeMediaLimits}={}){
  const mimeType=String(input.mimeType||'').toLowerCase();
  if(!['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(mimeType))fail(415,'Choose a JPEG, PNG, or WebP photo. HEIC requires a compatible decoder or conversion.','unsupported_image_type');
  const original=imageBytes(input.dataBase64,mimeType,limits.maxBytes),isHeic=['image/heic','image/heif'].includes(mimeType);
  const expected={'image/jpeg':'jpeg','image/png':'png','image/webp':'webp','image/heic':'heif','image/heif':'heif'}[mimeType];
  let metadata,display;
  try{
    const image=sharp(original,{failOn:'warning',limitInputPixels:limits.maxPixels,sequentialRead:true});
    metadata=await image.metadata();
    if(metadata.format!==expected)fail(415,'Photo contents do not match the declared image type','mime_mismatch');
    if(isHeic&&metadata.compression==='av1')fail(415,'AVIF is not an accepted HEIC photo','unsupported_image_type');
    if(!metadata.width||!metadata.height||metadata.width>limits.maxDimension||metadata.height>limits.maxDimension||metadata.width*metadata.height>limits.maxPixels)fail(413,'Photo dimensions exceed the 40 megapixel / 12,000 pixel limit','image_dimensions');
    if((metadata.pages||1)!==1)fail(415,'Animated and multi-image files are not accepted. Choose one still photo.','multi_image');
    // Sharp strips EXIF/XMP/IPTC (including GPS) unless keepMetadata is requested.
    const pipeline=image.rotate().resize({width:limits.displayDimension,height:limits.displayDimension,fit:'inside',withoutEnlargement:true});
    display=await (expected==='jpeg'?pipeline.jpeg({quality:84,mozjpeg:true}):pipeline.webp({quality:84,effort:4})).toBuffer({resolveWithObject:true});
  }catch(error){
    if(error.status)throw error;
    if(isHeic)heicFallback();
    if(/pixel limit|image exceeds/i.test(error.message))fail(413,'Photo dimensions exceed the 40 megapixel limit','image_dimensions');
    fail(415,'Photo could not be decoded completely. Choose an undamaged JPEG, PNG, or WebP photo.','invalid_image');
  }
  return {original,display:display.data,originalName:filename(input.filename),originalMimeType:mimeType,originalSha256:digest(original),originalWidth:metadata.width,originalHeight:metadata.height,
    width:display.info.width,height:display.info.height,mimeType:display.info.format==='jpeg'?'image/jpeg':'image/webp',displaySha256:digest(display.data)};
}

export function installEmployeeMedia(db){
  db.exec(`CREATE TABLE IF NOT EXISTS employee_media (
    media_id INTEGER PRIMARY KEY REFERENCES media(id) ON DELETE RESTRICT,
    evidence_id TEXT NOT NULL UNIQUE,original_work_order_id INTEGER NOT NULL REFERENCES work_orders(id),
    original_vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),uploaded_by INTEGER NOT NULL REFERENCES users(id),
    original_stored_name TEXT NOT NULL UNIQUE,original_mime_type TEXT NOT NULL,original_size_bytes INTEGER NOT NULL,
    original_sha256 TEXT NOT NULL,original_width INTEGER NOT NULL,original_height INTEGER NOT NULL,
    display_sha256 TEXT NOT NULL,display_width INTEGER NOT NULL,display_height INTEGER NOT NULL,
    original_category TEXT NOT NULL,original_visibility TEXT NOT NULL,category TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(original_work_order_id,uploaded_by,original_sha256,original_category,original_visibility)
  );
  CREATE TABLE IF NOT EXISTS employee_media_requests (
    user_id INTEGER NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,payload_sha256 TEXT NOT NULL,
    media_id INTEGER NOT NULL REFERENCES media(id),created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,request_key)
  );
  CREATE TABLE IF NOT EXISTS employee_media_corrections (
    id INTEGER PRIMARY KEY,media_id INTEGER NOT NULL REFERENCES media(id),user_id INTEGER NOT NULL REFERENCES users(id),
    request_key TEXT NOT NULL,payload_sha256 TEXT NOT NULL,reason TEXT NOT NULL,before_json TEXT NOT NULL,after_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,request_key)
  );
  CREATE TABLE IF NOT EXISTS employee_media_rate (user_id INTEGER PRIMARY KEY REFERENCES users(id),window_start INTEGER NOT NULL,count INTEGER NOT NULL);
  CREATE TRIGGER IF NOT EXISTS employee_media_evidence_immutable BEFORE UPDATE ON employee_media
    WHEN OLD.evidence_id!=NEW.evidence_id OR OLD.original_work_order_id!=NEW.original_work_order_id OR OLD.original_vehicle_id!=NEW.original_vehicle_id
      OR OLD.uploaded_by!=NEW.uploaded_by OR OLD.original_stored_name!=NEW.original_stored_name OR OLD.original_mime_type!=NEW.original_mime_type
      OR OLD.original_size_bytes!=NEW.original_size_bytes OR OLD.original_sha256!=NEW.original_sha256 OR OLD.original_width!=NEW.original_width
      OR OLD.original_height!=NEW.original_height OR OLD.display_sha256!=NEW.display_sha256 OR OLD.display_width!=NEW.display_width
      OR OLD.display_height!=NEW.display_height OR OLD.original_category!=NEW.original_category OR OLD.original_visibility!=NEW.original_visibility OR OLD.created_at!=NEW.created_at
    BEGIN SELECT RAISE(ABORT,'Original media evidence is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS employee_media_retained BEFORE DELETE ON employee_media BEGIN SELECT RAISE(ABORT,'Original media evidence is retained'); END;
  CREATE TRIGGER IF NOT EXISTS employee_media_corrections_immutable BEFORE UPDATE ON employee_media_corrections BEGIN SELECT RAISE(ABORT,'Media correction audit is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS employee_media_corrections_retained BEFORE DELETE ON employee_media_corrections BEGIN SELECT RAISE(ABORT,'Media correction audit is retained'); END;
  CREATE TRIGGER IF NOT EXISTS employee_media_requests_immutable BEFORE UPDATE ON employee_media_requests BEGIN SELECT RAISE(ABORT,'Media retry record is immutable'); END;
  CREATE TRIGGER IF NOT EXISTS employee_media_requests_retained BEFORE DELETE ON employee_media_requests BEGIN SELECT RAISE(ABORT,'Media retry record is retained'); END;`);
}

function assertEmployee(db,user){
  if(!user)fail(401,'Unauthorized');
  const saved=db.prepare('SELECT id,role,active FROM users WHERE id=?').get(user.id);
  if(!saved?.active||!roles.has(saved.role)||saved.role!==user.role)fail(403,'Employee access is unavailable');
}
function jobFor(db,workOrderId,user,canAccessJob){
  const job=db.prepare('SELECT * FROM work_orders WHERE id=?').get(positive(workOrderId));
  if(!job)fail(404,'Repair not found');
  if((user.role==='technician'&&Number(job.assigned_user_id)!==Number(user.id))||(canAccessJob&&!canAccessJob(user,job.id)))fail(403,'Not assigned to this repair');
  const vehicle=db.prepare('SELECT id,customer_id FROM vehicles WHERE id=?').get(job.vehicle_id||null);
  if(!vehicle||Number(vehicle.customer_id)!==Number(job.customer_id))fail(409,'Repair must be linked to the correct saved customer and vehicle before uploading');
  return job;
}
function safeFile(root,name){
  if(typeof name!=='string'||! /^[a-f0-9-]{36}\.(?:jpg|png|webp|heic|heif)$/.test(name))fail(404,'Image not found');
  const file=path.join(root,name);
  try{const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||!fs.realpathSync(file).startsWith(root+path.sep))fail(404,'Image not found');}catch(error){if(error.status)throw error;fail(404,'Image not found');}
  return file;
}
function retainedBytes(root){return fs.readdirSync(root,{withFileTypes:true}).reduce((sum,entry)=>{const file=path.join(root,entry.name);return sum+(entry.isFile()?fs.lstatSync(file).size:entry.isDirectory()?retainedBytes(file):0);},0);}
function writeEvidence(file,bytes){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
export function createEmployeeImageStore({db,uploadDir,limits=employeeMediaLimits}){
  installEmployeeMedia(db);
  fs.mkdirSync(uploadDir,{recursive:true,mode:0o700});
  const root=fs.realpathSync(uploadDir),originalDir=path.join(root,'.employee-originals');
  if(fs.existsSync(originalDir)&&fs.lstatSync(originalDir).isSymbolicLink())throw new Error('Private originals directory must not be a symbolic link');
  fs.mkdirSync(originalDir,{recursive:true,mode:0o700});fs.chmodSync(originalDir,0o700);
  const active=new Map();let totalActive=0;
  const prepareImage=async input=>{
    const userId=positive(input.userId),now=Math.floor(Date.now()/60000),rate=db.prepare('SELECT * FROM employee_media_rate WHERE user_id=?').get(userId);
    if(rate?.window_start===now&&rate.count>=limits.perMinute)fail(429,'Photo upload limit reached. Wait a minute and retry.','upload_rate_limit');
    if((active.get(userId)||0)>=2||totalActive>=4)fail(429,'Other photos are processing. Retry this photo shortly.','upload_busy');
    db.prepare(`INSERT INTO employee_media_rate(user_id,window_start,count) VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET window_start=excluded.window_start,count=CASE WHEN employee_media_rate.window_start=excluded.window_start THEN employee_media_rate.count+1 ELSE 1 END`).run(userId,now);
    active.set(userId,(active.get(userId)||0)+1);totalActive++;
    try{return {...await processEmployeeImage(input,{limits}),context:{...input,dataBase64:undefined}};}finally{active.set(userId,active.get(userId)-1);totalActive--;}
  };
  // Synchronous commit fits the existing check-in's SQLite transaction. Decode
  // first, then recheck record ownership/version before entering that transaction.
  const commitImage=prepared=>{
    if(!db.isTransaction)return transaction(db,()=>commitImage(prepared));
    const input=prepared.context,workOrderId=positive(input.workOrderId),userId=positive(input.userId),cat=category(input.category||(input.scope==='checkin'?'intake_damage':'diagnostic'));
    const vis=input.scope==='checkin'?'internal':visibility(input.visibility??(input.customerVisible===true?'customer':'internal'));
    const user=db.prepare('SELECT id,username,role,active FROM users WHERE id=?').get(userId);assertEmployee(db,user);
    const job=jobFor(db,workOrderId,user);
    if(input.vehicleId!=null&&Number(input.vehicleId)!==Number(job.vehicle_id))fail(409,'Photo vehicle does not match this repair');
    const scope=input.scope==='checkin'?'checkin':cat,caption=clean(input.caption,500),requestKey=input.requestKey?key(input.requestKey):null;
    const payloadHash=digest(JSON.stringify({workOrderId,vehicleId:job.vehicle_id,userId,cat,vis,scope,caption,filename:prepared.originalName,sha256:prepared.originalSha256}));
    if(requestKey){const prior=db.prepare('SELECT r.*,m.work_order_id FROM employee_media_requests r JOIN media m ON m.id=r.media_id WHERE r.user_id=? AND r.request_key=?').get(userId,requestKey);if(prior){if(prior.payload_sha256!==payloadHash)fail(409,'Photo retry key was already used for different content','retry_conflict');if(prior.work_order_id!==workOrderId)fail(409,'This photo attachment was corrected. Reload the saved photo list before retrying.','existing_evidence_binding');return prior.media_id;}}
    const duplicate=db.prepare(`SELECT e.media_id,m.work_order_id,m.scope FROM employee_media e JOIN media m ON m.id=e.media_id WHERE e.original_work_order_id=? AND e.uploaded_by=? AND e.original_sha256=? AND e.original_category=? AND e.original_visibility=?`).get(workOrderId,userId,prepared.originalSha256,cat,vis);
    if(duplicate&&(duplicate.work_order_id!==workOrderId||duplicate.scope!==scope))fail(409,'This original photo is already retained with a different evidence attachment. Review its correction history before uploading again.','existing_evidence_binding');
    let id=duplicate?.media_id;
    if(!id){
      const count=db.prepare('SELECT COUNT(*) n FROM media WHERE work_order_id=?').get(workOrderId).n;
      if(count>=limits.maxPerJob)fail(413,'This repair reached its photo limit. Ask a manager to review retained evidence.','job_media_limit');
      // Include legacy files and interrupted-upload orphans in the capacity cap.
      const used=retainedBytes(root);
      if(used+prepared.original.length+prepared.display.length>limits.maxStorageBytes)fail(507,'Photo storage is full. Ask a manager to add storage before retrying.','media_storage_full');
      const evidenceId=crypto.randomUUID(),ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif'}[prepared.originalMimeType];
      const originalStored=`${evidenceId}.${ext}`,displayStored=`${crypto.randomUUID()}.${prepared.mimeType==='image/jpeg'?'jpg':'webp'}`;
      const originalFile=path.join(originalDir,originalStored),displayFile=path.join(root,displayStored);
      try{
        writeEvidence(originalFile,prepared.original);writeEvidence(displayFile,prepared.display);
        id=Number(db.prepare(`INSERT INTO media(work_order_id,scope,original_name,stored_name,mime_type,size_bytes,caption,customer_visible,uploaded_by) VALUES(?,?,?,?,?,?,?,?,?)`).run(workOrderId,scope,prepared.originalName,displayStored,prepared.mimeType,prepared.display.length,caption,vis==='customer'?1:0,userId).lastInsertRowid);
        db.prepare(`INSERT INTO employee_media(media_id,evidence_id,original_work_order_id,original_vehicle_id,uploaded_by,original_stored_name,original_mime_type,original_size_bytes,original_sha256,original_width,original_height,display_sha256,display_width,display_height,original_category,original_visibility,category) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id,evidenceId,workOrderId,job.vehicle_id,userId,originalStored,prepared.originalMimeType,prepared.original.length,prepared.originalSha256,prepared.originalWidth,prepared.originalHeight,prepared.displaySha256,prepared.width,prepared.height,cat,vis,cat);
        db.prepare('INSERT INTO audit_log(work_order_id,actor,action,detail) VALUES(?,?,?,?)').run(workOrderId,user.username,'Employee photo saved',JSON.stringify({mediaId:id,evidenceId,vehicleId:job.vehicle_id,category:cat,visibility:vis,originalSha256:prepared.originalSha256,notificationSent:false}));
      }catch(error){fs.rmSync(originalFile,{force:true});fs.rmSync(displayFile,{force:true});if(error.code==='ENOSPC')fail(507,'Photo storage is full. Ask a manager to add storage before retrying.','media_storage_full');throw error;}
    }
    if(requestKey)db.prepare('INSERT INTO employee_media_requests(user_id,request_key,payload_sha256,media_id) VALUES(?,?,?,?)').run(userId,requestKey,payloadHash,id);
    return id;
  };
  const row=id=>db.prepare('SELECT m.*,e.evidence_id,e.original_work_order_id,e.original_vehicle_id,e.original_stored_name,e.original_mime_type,e.original_size_bytes,e.original_sha256,e.display_sha256,e.display_width,e.display_height,e.category,e.version FROM media m JOIN employee_media e ON e.media_id=m.id WHERE m.id=?').get(id);
  const view=id=>{const m=row(id);if(!m)return null;return {id:m.id,workOrderId:m.work_order_id,vehicleId:db.prepare('SELECT vehicle_id FROM work_orders WHERE id=?').get(m.work_order_id)?.vehicle_id,uploadedBy:m.uploaded_by,createdAt:m.created_at,filename:m.original_name,caption:m.caption,category:m.category,visibility:m.customer_visible?'customer':'internal',version:m.version,width:m.display_width,height:m.display_height,mimeType:m.mime_type,sizeBytes:m.size_bytes,originalSha256:m.original_sha256,url:`/api/media/${m.id}`,originalUrl:`/api/employee/media/${m.id}/original`};};
  const serve=(res,m,original=false)=>{
    const file=safeFile(original?originalDir:root,original?m.original_stored_name:m.stored_name),fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW),stat=fs.fstatSync(fd);
    if(stat.size!==(original?m.original_size_bytes:m.size_bytes)||digest(fs.readFileSync(fd))!==(original?m.original_sha256:m.display_sha256)){fs.closeSync(fd);fail(409,'Photo integrity check failed. Ask a manager to recover it from the verified backup.','media_integrity_failure');}
    res.writeHead(200,{'content-type':original?m.original_mime_type:m.mime_type,'content-length':stat.size,'cache-control':'private,no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",...(original?{'content-disposition':`attachment; filename="${filename(m.original_name).replace(/[^A-Za-z0-9._()-]/g,'_')}"`}:{})});
    fs.createReadStream(file,{fd,autoClose:true,start:0}).pipe(res);
  };
  return {prepareImage,commitImage,row,view,serve,root,originalDir};
}

export function employeeMediaRoutes({db,currentUser,json,readBody,uploadDir,canAccessJob,store=createEmployeeImageStore({db,uploadDir})}){
  return async(req,res,p,url)=>{
    const list=p.match(/^\/api\/employee\/jobs\/(\d+)\/media$/),get=p.match(/^\/api\/employee\/media\/(\d+)\/(display|original)$/),correction=p.match(/^\/api\/employee\/media\/(\d+)\/corrections$/);
    if(!list&&!get&&!correction)return false;
    const respond=(status,value)=>{json(res,status,value,{'cache-control':'no-store'});return true;};
    try{
      const user=currentUser(req);assertEmployee(db,user);
      if(list){
        const job=jobFor(db,Number(list[1]),user,canAccessJob);
        if(req.method==='GET')return respond(200,{media:db.prepare('SELECT m.id FROM media m JOIN employee_media e ON e.media_id=m.id WHERE m.work_order_id=? ORDER BY m.id DESC').all(job.id).map(({id})=>store.view(id)),capabilities:employeeMediaCapabilities()});
        if(req.method!=='POST')return respond(405,{error:'Method not allowed'});
        const body=await readBody(req,17_000_000);key(body.requestKey);
        const cat=category(body.category),vis=visibility(body.visibility);
        if(Object.hasOwn(body,'customerVisible')||body.notifyCustomer)fail(400,'Use visibility only. Photo visibility never sends a customer message.');
        if(body.vehicleId!=null&&Number(body.vehicleId)!==Number(job.vehicle_id))fail(409,'Photo vehicle does not match this repair');
        const prepared=await store.prepareImage({...body,workOrderId:job.id,userId:user.id,category:cat,visibility:vis,scope:cat});
        const acceptedUser=currentUser(req);assertEmployee(db,acceptedUser);if(Number(acceptedUser.id)!==Number(user.id))fail(401,'Employee session changed. Sign in and retry the photo.');jobFor(db,job.id,user,canAccessJob);
        const before=db.prepare('SELECT COUNT(*) n FROM employee_media').get().n;
        const id=transaction(db,()=>store.commitImage(prepared));
        return respond(before===db.prepare('SELECT COUNT(*) n FROM employee_media').get().n?200:201,{ok:true,media:store.view(id),replayed:before===db.prepare('SELECT COUNT(*) n FROM employee_media').get().n,notificationSent:false});
      }
      const id=Number((get||correction)[1]);let m=store.row(id);
      if(!m)fail(404,'Photo not found');
      jobFor(db,m.work_order_id,user,canAccessJob);
      if(get){if(req.method!=='GET')return respond(405,{error:'Method not allowed'});if(get[2]==='original'&&!['owner','manager','technician'].includes(user.role))fail(403,'Original evidence is restricted to a manager or assigned technician');store.serve(res,m,get[2]==='original');return true;}
      if(req.method!=='POST')return respond(405,{error:'Method not allowed'});
      const body=await readBody(req,12_000),requestKey=key(body.requestKey),reason=clean(body.reason,1000);
      m=store.row(id);const acceptedUser=currentUser(req);assertEmployee(db,acceptedUser);if(Number(acceptedUser.id)!==Number(user.id))fail(401,'Employee session changed. Sign in and retry the correction.');jobFor(db,m.work_order_id,user,canAccessJob);
      if(reason.length<5)fail(400,'Explain the attachment correction in at least five characters');
      const payloadHash=digest(JSON.stringify(body)),prior=db.prepare('SELECT * FROM employee_media_corrections WHERE user_id=? AND request_key=?').get(user.id,requestKey);
      if(prior){if(prior.media_id!==id||prior.payload_sha256!==payloadHash)fail(409,'Correction retry key was used for different content');return respond(200,{ok:true,media:store.view(id),replayed:true});}
      if(body.version!==m.version)fail(409,'Photo changed on another device. Reload it before correcting the attachment');
      const target=jobFor(db,body.workOrderId??m.work_order_id,user,canAccessJob),cat=category(body.category??m.category),vis=visibility(body.visibility??(m.customer_visible?'customer':'internal')),caption=body.caption==null?m.caption:clean(body.caption,500);
      if(body.vehicleId!=null&&Number(body.vehicleId)!==Number(target.vehicle_id))fail(409,'Photo vehicle does not match the target repair');
      const retained=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='vehicle_checkin_photos'").get()&&db.prepare('SELECT 1 FROM vehicle_checkin_photos WHERE media_id=?').get(id);
      if(retained&&(target.id!==m.work_order_id||cat!==m.category||vis!=='internal'||caption!==m.caption))fail(409,'Check-in evidence is immutable. Add a reason-only correction note; retain the original attachment.');
      const before=store.view(id);
      transaction(db,()=>{
        // No awaits after the version/assignment checks: SQLite changes and audit
        // become visible together, with the original evidence binding retained.
        if(!retained)db.prepare('UPDATE media SET work_order_id=?,update_id=NULL,approval_id=NULL,scope=?,caption=?,customer_visible=? WHERE id=?').run(target.id,cat,caption,vis==='customer'?1:0,id);
        db.prepare('UPDATE employee_media SET category=?,version=version+1 WHERE media_id=? AND version=?').run(cat,id,m.version);
        const after=store.view(id);
        db.prepare('INSERT INTO employee_media_corrections(media_id,user_id,request_key,payload_sha256,reason,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(id,user.id,requestKey,payloadHash,reason,JSON.stringify(before),JSON.stringify(after));
        db.prepare('INSERT INTO audit_log(work_order_id,actor,action,detail) VALUES(?,?,?,?)').run(m.work_order_id,user.username,'Photo attachment correction retained',JSON.stringify({mediaId:id,targetWorkOrderId:target.id,reason,originalSha256:m.original_sha256,notificationSent:false}));
      });
      return respond(200,{ok:true,media:store.view(id),notificationSent:false});
    }catch(error){return respond(error.status||500,{error:error.status?error.message:'Photo could not be saved. Retry after checking the saved photo list.',...(error.code?{code:error.code}:{})});}
  };
}


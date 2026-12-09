import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const kinds=['vin','hours','walkaround'];
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const maxBytes=25_000_000;

// Bounded ISO-BMFF container validation; never executes uploaded content.
// This validates structure/track metadata, not a full codec decode or malware scan.
export function inspectArrivalVideo(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<64||bytes.length>maxBytes)fail(413,'Choose a nonempty MP4/MOV video under 25 MB');
 let count=0;
 function boxes(start,end){const out=[];let offset=start;while(offset<end){if(++count>20000||offset+8>end)fail(415,'Incomplete video container');let size=bytes.readUInt32BE(offset),header=8;const type=bytes.toString('ascii',offset+4,offset+8);if(size===1){if(offset+16>end)fail(415,'Incomplete video box');const big=bytes.readBigUInt64BE(offset+8);if(big>BigInt(maxBytes))fail(415,'Invalid video box');size=Number(big);header=16;}if(size===0)size=end-offset;if(size<header||offset+size>end)fail(415,'Invalid video box length');out.push({type,start:offset+header,end:offset+size});offset+=size;}return out;}
 const top=boxes(0,bytes.length),ftyp=top[0],moov=top.find(x=>x.type==='moov'),mdat=top.filter(x=>x.type==='mdat');
 if(ftyp.type!=='ftyp'||ftyp.end-ftyp.start<8||!moov||!mdat.some(x=>x.end-x.start>8))fail(415,'Choose a complete MP4 or MOV video, not an executable or renamed file');
 const brands=bytes.toString('ascii',ftyp.start,ftyp.end);if(!/(isom|iso[2-9]|mp4[12]|avc1|M4V |qt  )/.test(brands))fail(415,'Unsupported video container. Export a standard MP4 or MOV.');
 const movie=boxes(moov.start,moov.end),mvhd=movie.find(x=>x.type==='mvhd');if(!mvhd)fail(415,'Video duration is missing');
 const version=bytes[mvhd.start],scaleAt=mvhd.start+(version===1?20:12),durationAt=scaleAt+4;
 if(![0,1].includes(version)||durationAt+(version===1?8:4)>mvhd.end)fail(415,'Invalid video duration');
 const scale=bytes.readUInt32BE(scaleAt),duration=version===1?Number(bytes.readBigUInt64BE(durationAt)):bytes.readUInt32BE(durationAt);let seconds=duration/scale;
 if(movie.some(x=>x.type==='rmra'))fail(415,'Externally referenced QuickTime movies are not accepted');
 let dimensions=null;const videoTracks=new Map();
 for(const trak of movie.filter(x=>x.type==='trak')){
  const track=boxes(trak.start,trak.end),mdia=track.find(x=>x.type==='mdia'),tkhd=track.find(x=>x.type==='tkhd');if(!mdia||!tkhd)continue;
  const media=boxes(mdia.start,mdia.end);
  const resources=media.find(x=>x.type==='minf');if(resources){const resourceInfo=boxes(resources.start,resources.end),dinf=resourceInfo.find(x=>x.type==='dinf');if(dinf){const dref=boxes(dinf.start,dinf.end).find(x=>x.type==='dref');if(!dref||dref.end-dref.start<8)fail(415,'Invalid video references');for(const reference of boxes(dref.start+8,dref.end))if(reference.type!=='url '||reference.end-reference.start<4||(bytes.readUInt32BE(reference.start)&1)!==1)fail(415,'Externally linked video/audio tracks are not accepted');}}
  const hdlr=media.find(x=>x.type==='hdlr');if(!hdlr||hdlr.end-hdlr.start<12||bytes.toString('ascii',hdlr.start+8,hdlr.start+12)!=='vide')continue;
  if(tkhd.end-tkhd.start<8)fail(415,'Invalid video dimensions');
  const width=bytes.readUInt32BE(tkhd.end-8)/65536,height=bytes.readUInt32BE(tkhd.end-4)/65536;
  if(width<1||height<1||width>4096||height>4096)fail(415,'Use a video of at most 4096 pixels in either dimension');
  const minf=media.find(x=>x.type==='minf');if(!minf)fail(415,'Video track is incomplete');const info=boxes(minf.start,minf.end),stbl=info.find(x=>x.type==='stbl');if(!stbl)fail(415,'Video samples are missing');const stsd=boxes(stbl.start,stbl.end).find(x=>x.type==='stsd');
  if(!stsd||stsd.end-stsd.start<16||bytes.readUInt32BE(stsd.start+4)!==1)fail(415,'Unsupported video sample description');const samples=boxes(stsd.start+8,stsd.end);
  if(samples.length!==1||!['avc1','avc3','hvc1','hev1','mp4v'].includes(samples[0].type))fail(415,'Use H.264 or HEVC MP4/MOV. Browser playback depends on device codec support.');
  const dinf=info.find(x=>x.type==='dinf');if(dinf){const dref=boxes(dinf.start,dinf.end).find(x=>x.type==='dref');if(!dref||dref.end-dref.start<8)fail(415,'Invalid video references');for(const reference of boxes(dref.start+8,dref.end)){if(reference.type!=='url '||reference.end-reference.start<4||(bytes.readUInt32BE(reference.start)&1)!==1)fail(415,'Externally linked videos are not accepted');}}
  const mdhd=media.find(x=>x.type==='mdhd'),trackOffset=tkhd.start+(bytes[tkhd.start]===1?20:12);if(!mdhd||trackOffset+4>tkhd.end)fail(415,'Track timing is missing');const trackScaleOffset=mdhd.start+(bytes[mdhd.start]===1?20:12);if(trackScaleOffset+4>mdhd.end)fail(415,'Invalid track timing');const trackScale=bytes.readUInt32BE(trackScaleOffset);if(!trackScale)fail(415,'Invalid video timescale');videoTracks.set(bytes.readUInt32BE(trackOffset),trackScale);dimensions={width,height,codec:samples[0].type};
 }
 if(!dimensions)fail(415,'No supported video track found');
 if(!Number.isFinite(seconds)||seconds<=0||duration===0xffffffff){
  const defaults=new Map(),totals=new Map(),mvex=movie.find(x=>x.type==='mvex');
  if(mvex)for(const trex of boxes(mvex.start,mvex.end).filter(x=>x.type==='trex')){if(trex.end-trex.start<24)fail(415,'Invalid fragment defaults');defaults.set(bytes.readUInt32BE(trex.start+4),bytes.readUInt32BE(trex.start+12));}
  for(const fragment of top.filter(x=>x.type==='moof'))for(const traf of boxes(fragment.start,fragment.end).filter(x=>x.type==='traf')){
   const children=boxes(traf.start,traf.end),tfhd=children.find(x=>x.type==='tfhd');if(!tfhd||tfhd.end-tfhd.start<8)fail(415,'Invalid fragment header');const flags=bytes.readUInt32BE(tfhd.start)&0xffffff,trackId=bytes.readUInt32BE(tfhd.start+4);if(!videoTracks.has(trackId))continue;let cursor=tfhd.start+8;if(flags&1)cursor+=8;if(flags&2)cursor+=4;let defaultDuration=defaults.get(trackId)||0;if(flags&8){if(cursor+4>tfhd.end)fail(415,'Invalid default duration');defaultDuration=bytes.readUInt32BE(cursor);}
   for(const trun of children.filter(x=>x.type==='trun')){if(trun.end-trun.start<8)fail(415,'Invalid video fragment');const f=bytes.readUInt32BE(trun.start)&0xffffff,samples=bytes.readUInt32BE(trun.start+4);if(samples>20000)fail(415,'Too many video samples');let at=trun.start+8;if(f&1)at+=4;if(f&4)at+=4;let ticks=0;for(let i=0;i<samples;i++){let value=defaultDuration;if(f&0x100){if(at+4>trun.end)fail(415,'Incomplete sample duration');value=bytes.readUInt32BE(at);at+=4;}if(!value)fail(415,'Video sample duration is missing');ticks+=value;if(f&0x200)at+=4;if(f&0x400)at+=4;if(f&0x800)at+=4;if(at>trun.end)fail(415,'Incomplete video samples');}totals.set(trackId,(totals.get(trackId)||0)+ticks);}
  }
  seconds=Math.max(0,...[...totals].map(([id,ticks])=>ticks/videoTracks.get(id)));
 }
 if(!Number.isFinite(seconds)||seconds<=0||seconds>60)fail(415,'Record a complete short video of 60 seconds or less, under 25 MB');
 return {...dimensions,seconds,mimeType:brands.includes('qt  ')?'video/quicktime':'video/mp4'};
}

export function installArrivalEvidence(db){db.exec(`CREATE TABLE IF NOT EXISTS employee_arrival_evidence(id INTEGER PRIMARY KEY,checkin_id INTEGER NOT NULL REFERENCES vehicle_checkins(id),work_order_id INTEGER NOT NULL REFERENCES work_orders(id),vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),kind TEXT NOT NULL CHECK(kind IN ('vin','hours','walkaround')),media_id INTEGER REFERENCES media(id),stored_name TEXT NOT NULL DEFAULT '',mime_type TEXT NOT NULL DEFAULT '',size_bytes INTEGER NOT NULL DEFAULT 0,sha256 TEXT NOT NULL DEFAULT '',details_json TEXT NOT NULL DEFAULT '{}',skip_reason TEXT NOT NULL DEFAULT '',created_by INTEGER NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,payload_sha256 TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(created_by,request_key));
CREATE TRIGGER IF NOT EXISTS employee_arrival_evidence_immutable BEFORE UPDATE ON employee_arrival_evidence BEGIN SELECT RAISE(ABORT,'Arrival evidence retained'); END;
CREATE TRIGGER IF NOT EXISTS employee_arrival_evidence_retained BEFORE DELETE ON employee_arrival_evidence BEGIN SELECT RAISE(ABORT,'Arrival evidence retained'); END;
CREATE TRIGGER IF NOT EXISTS employee_arrival_evidence_closed BEFORE INSERT ON employee_arrival_evidence WHEN (SELECT status FROM vehicle_checkins WHERE id=NEW.checkin_id)!='draft' BEGIN SELECT RAISE(ABORT,'Completed arrival evidence retained'); END;`);}
export function arrivalEvidenceSnapshot(db,checkinId){if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='employee_arrival_evidence' AND type='table'").get())return [];const rows=db.prepare('SELECT * FROM employee_arrival_evidence WHERE checkin_id=? ORDER BY id DESC').all(checkinId);return kinds.map(kind=>rows.find(row=>row.kind===kind)).filter(Boolean).map(row=>({id:row.id,kind:row.kind,mediaId:row.media_id,sha256:row.sha256,skipReason:row.skip_reason,createdBy:row.created_by,createdAt:row.created_at,sizeBytes:row.size_bytes,mimeType:row.mime_type,details:JSON.parse(row.details_json)}));}

export function employeeArrivalRoutes({db,currentUser,json,readBody,uploadDir,store}){
 installArrivalEvidence(db);const root=path.resolve(uploadDir,'.employee-arrival-videos');fs.mkdirSync(root,{recursive:true,mode:0o700});if(fs.lstatSync(root).isSymbolicLink())throw Error('Arrival video storage must not be a symlink');
 const rates=new Map();
 function access(req,checkinId,{writing=false}={}){
  const user=currentUser(req);if(!user)fail(401,'Employee login required');const active=db.prepare('SELECT role,active FROM users WHERE id=?').get(user.id);if(!active||active.active!==1||active.role!==user.role)fail(401,'Employee session ended');if(!['owner','manager','advisor','service_writer','technician'].includes(user.role))fail(403,'Employee evidence access required');
  const row=db.prepare('SELECT c.*,w.assigned_user_id,w.vehicle_id AS current_vehicle_id,w.customer_id AS current_customer_id,w.stage AS job_stage FROM vehicle_checkins c JOIN work_orders w ON w.id=c.work_order_id WHERE c.id=?').get(checkinId);if(!row)fail(404,'Check-in not found');if(user.role==='technician'&&Number(row.assigned_user_id)!==Number(user.id))fail(403,'Not assigned to this repair');if(row.current_vehicle_id!==row.vehicle_id||row.current_customer_id!==row.customer_id)fail(409,'Check-in ownership changed');if(writing&&['Closed','Picked Up','Declined'].includes(row.job_stage))fail(409,'This repair is closed for evidence changes');if(writing&&row.status!=='draft')fail(409,'Completed evidence is immutable; retain the original check-in');return {user,row};
 }
 return async(req,res,p)=>{
  const match=/^\/api\/employee\/arrival-evidence\/(checkins|files)\/(\d+)$/.exec(p);if(!match)return false;
  const send=(status,body)=>{json(res,status,body,{'cache-control':'no-store'});return true;};
  try{
   if(match[1]==='files'){
    const item=db.prepare('SELECT * FROM employee_arrival_evidence WHERE id=?').get(Number(match[2]));if(!item||!item.stored_name)fail(404,'Video not found');access(req,item.checkin_id);if(!['GET','HEAD'].includes(req.method))return send(405,{error:'Method not allowed'});
    if(path.basename(item.stored_name)!==item.stored_name)fail(409,'Invalid evidence path');const file=path.join(root,item.stored_name);if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink())fail(409,'Retained video missing');const bytes=fs.readFileSync(file);if(hash(bytes)!==item.sha256)fail(409,'Retained video integrity failed');
    const headers={'content-type':item.mime_type,'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox",'accept-ranges':'bytes','content-disposition':'inline; filename="arrival-'+item.id+'.'+(item.mime_type==='video/quicktime'?'mov':'mp4')+'"'};
    const range=req.headers.range;if(range){const r=/^bytes=(\d+)-(\d*)$/.exec(range);if(!r)return send(416,{error:'Unsupported range'});const start=Number(r[1]),end=r[2]?Math.min(Number(r[2]),bytes.length-1):bytes.length-1;if(start>end||start>=bytes.length)return send(416,{error:'Invalid range'});res.writeHead(206,{...headers,'content-range':`bytes ${start}-${end}/${bytes.length}`,'content-length':end-start+1});res.end(req.method==='HEAD'?undefined:bytes.subarray(start,end+1));return true;}
    res.writeHead(200,{...headers,'content-length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes);return true;
   }
   const checkinId=Number(match[2]),{user,row}=access(req,checkinId,{writing:req.method==='POST'});
   if(req.method==='GET')return send(200,{checkinId,status:row.status,required:kinds,evidence:arrivalEvidenceSnapshot(db,checkinId),limits:{videoBytes:maxBytes,videoSeconds:60},validation:'MP4/MOV container and track metadata; full codec decode not performed'});
   if(req.method!=='POST')return send(405,{error:'Method not allowed'});
   const window=Math.floor(Date.now()/60000),rate=rates.get(user.id);if(rate?.window===window&&rate.count>=20)fail(429,'Wait a minute before retrying evidence uploads');rates.set(user.id,{window,count:rate?.window===window?rate.count+1:1});
   const body=await readBody(req,34_000_000);if(!kinds.includes(body.kind)||!/^[-_A-Za-z0-9]{16,100}$/.test(body.requestKey||''))fail(400,'Choose an evidence type and stable retry key');
   const fingerprint=hash(JSON.stringify({checkinId,...body})),prior=db.prepare('SELECT * FROM employee_arrival_evidence WHERE created_by=? AND request_key=?').get(user.id,body.requestKey);
   if(prior){if(prior.payload_sha256!==fingerprint)fail(409,'Retry belongs to different evidence');return send(200,{id:prior.id,replayed:true});}
   let prepared=null,video=null,details={},mime='',skip=String(body.skipReason||'').trim().slice(0,2000);
   if(skip){if(skip.length<10||body.attest!==true)fail(400,'Record a specific reason of at least 10 characters and attest to missing evidence');}
   else if(body.kind==='walkaround'){
    const encoded=body.dataBase64;if(typeof encoded!=='string'||encoded.length>33_333_336||! /^[A-Za-z0-9+/]*={0,2}$/.test(encoded))fail(413,'Video exceeds 25 MB or is incomplete');video=Buffer.from(encoded,'base64');if(video.toString('base64')!==encoded)fail(400,'Video data is incomplete');details=inspectArrivalVideo(video);mime=details.mimeType;if(body.mimeType&&body.mimeType!==mime)fail(415,'Video content does not match its declared type');
   }else{
    if(body.kind==='hours'){const reading=Number(body.hoursReading);if(body.hoursReading==null||body.hoursReading===''||!Number.isFinite(reading)||reading<0||reading>10000000)fail(400,'Record the hours shown by the meter, or document why it cannot be read');details={hoursReading:reading,unit:'hours'};}
    prepared=await store.prepareImage({...body,workOrderId:row.work_order_id,vehicleId:row.vehicle_id,userId:user.id,category:body.kind==='vin'?'intake_vin':'intake_hours',visibility:'internal',scope:'checkin',caption:body.kind==='vin'?'VIN identity photo':'Hours meter photo'});
   }
   const accepted=access(req,checkinId,{writing:true});if(accepted.user.id!==user.id)fail(401,'Employee session changed');
   let stored='';
   db.exec('BEGIN IMMEDIATE');try{
    let mediaId=null,sha='',size=0;
    if(prepared){mediaId=store.commitImage(prepared);db.prepare('INSERT OR IGNORE INTO vehicle_checkin_photos(checkin_id,media_id,request_key,payload_sha256) VALUES(?,?,?,?)').run(checkinId,mediaId,body.requestKey,fingerprint);sha=prepared.originalSha256;size=prepared.original.length;mime=prepared.originalMimeType||body.mimeType;}
    if(video){if(db.prepare('SELECT COALESCE(SUM(size_bytes),0) n FROM employee_arrival_evidence').get().n+video.length>2_000_000_000)fail(507,'Video storage limit reached; preserve the original and ask the owner to review storage');stored=crypto.randomUUID()+'.'+(mime==='video/quicktime'?'mov':'mp4');fs.writeFileSync(path.join(root,stored),video,{flag:'wx',mode:0o600});sha=hash(video);size=video.length;}
    const result=db.prepare('INSERT INTO employee_arrival_evidence(checkin_id,work_order_id,vehicle_id,kind,media_id,stored_name,mime_type,size_bytes,sha256,details_json,skip_reason,created_by,request_key,payload_sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(checkinId,row.work_order_id,row.vehicle_id,body.kind,mediaId,stored,mime,size,sha,JSON.stringify(details),skip,user.id,body.requestKey,fingerprint);
    db.prepare('INSERT INTO audit_log(work_order_id,actor,action,detail) VALUES(?,?,?,?)').run(row.work_order_id,user.username,'Arrival evidence retained',JSON.stringify({evidenceId:Number(result.lastInsertRowid),kind:body.kind,sha256:sha,skipped:!!skip,notificationSent:false}));db.exec('COMMIT');return send(201,{id:Number(result.lastInsertRowid),saved:true,notificationSent:false});
   }catch(error){db.exec('ROLLBACK');if(stored)fs.rmSync(path.join(root,stored),{force:true});throw error;}
  }catch(error){return send(error.status||400,{error:error.status?error.message:'Evidence could not be saved. Preserve the original and retry.'});}
 };
}

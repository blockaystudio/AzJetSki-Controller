import {attachCameraCapture} from './camera-capture.js';
import {login,safe} from './mobile-base.js';
import {dailyNavigation} from './shared-ui.js';

export const checkinDraftValues = row => ({lotLocation:row?.lot_location||'',keysTag:row?.keys_tag||'',conditionNotes:row?.condition_notes||'',checklist:{...row?.checklist},...(row?.metadata?{metadata:structuredClone(row.metadata),evidenceSkipReason:row.evidenceSkipReason||'',checklistSkipReasons:{...row.checklistSkipReasons},attestSkippedEvidence:false}:{})});
export const checkinCompletionReady = (values,photoCount,checklistKeys,{employeeMode=false}={}) => {
  const missing=checklistKeys.filter(key=>values.checklist[key]!==true),photosMissing=photoCount<2;
  const exceptionReady=employeeMode&&values.attestSkippedEvidence===true;
  return ['Dirt lot','Front lot'].includes(values.lotLocation)&&!!values.keysTag.trim()&&!!values.conditionNotes.trim()
    &&(!photosMissing||(exceptionReady&&String(values.evidenceSkipReason||'').trim().length>=10))
    &&missing.every(key=>exceptionReady&&String(values.checklistSkipReasons?.[key]||'').trim().length>=5);
};

async function request(path,method='GET',body) {
  const response=await fetch(path,{method,credentials:'same-origin',headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(data.error||`HTTP ${response.status}`),{status:response.status});
  return data;
}
export const checkinShopTime=value=>{
  if(!value)return 'Not recorded';
  const raw=String(value),date=new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(raw)?raw:raw.replace(' ','T')+'Z');
  return Number.isNaN(date.valueOf())?'Not recorded':new Intl.DateTimeFormat('en-US',{timeZone:'America/Phoenix',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(date);
};
const uuid=()=>crypto.randomUUID();
const unitName=vehicle=>[vehicle.year,vehicle.make,vehicle.model].filter(Boolean).join(' ')||'Vehicle';
const jobUrl=(id,employeeMode=false)=>employeeMode?`/employee.html?job=${id}`:`/?view=workorders&workOrderId=${id}&tab=overview`;

async function photoQueue() {
  const database=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('ownertracker-checkin-photos',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('photos',{keyPath:'requestKey'});
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(new Error('Photo storage is unavailable on this phone'));
  });
  const operation=(mode,action)=>new Promise((resolve,reject)=>{
    const tx=database.transaction('photos',mode),result=action(tx.objectStore('photos'));
    tx.oncomplete=()=>resolve(result.result);tx.onerror=()=>reject(new Error('Photo could not be retained on this phone'));tx.onabort=tx.onerror;
  });
  return {put:photo=>operation('readwrite',store=>store.put(photo)),remove:key=>operation('readwrite',store=>store.delete(key)),list:async scope=>(await operation('readonly',store=>store.getAll())).filter(photo=>photo.scope===scope)};
}
async function preparePhoto(file,{retainOriginal=false}={}) {
  if(retainOriginal){
    if(file.size>12_000_000)throw new Error('Choose a photo smaller than 12 MB');
    const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('The original photo could not be read. Select it again from the gallery.'));reader.readAsDataURL(file);});
    const extension=file.name.split('.').pop().toLowerCase(),mimeType=file.type||({heic:'image/heic',heif:'image/heif',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'}[extension]||'application/octet-stream');
    return {filename:file.name,mimeType,dataBase64:data.split(',')[1]};
  }
  if(file.size>30_000_000)throw new Error('Choose a photo smaller than 30 MB');
  const url=URL.createObjectURL(file),image=new Image();
  try {
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('This image format cannot be opened. Take a photo with the camera or choose JPEG, PNG or WebP.'));image.src=url;});
    const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return {filename:file.name.replace(/\.[^.]+$/,'')+'.jpg',mimeType:'image/jpeg',dataBase64:canvas.toDataURL('image/jpeg',.84).split(',')[1]};
  } finally {URL.revokeObjectURL(url);}
}

async function mount(user) {
  const root=document.querySelector('#mobile-app'),params=new URLSearchParams(location.search),workOrderId=Number(params.get('workOrderId'));
  let employeePage=false,testBanner=false;
  const shell=body=>{root.innerHTML=`<main class="checkin-shell"><header class="topbar"><strong>Owner Tracker</strong><span class="user-chip" aria-label="Active employee">Signed in as ${safe(user.displayName||user.username)}</span></header>${testBanner?'<p class="notice" role="status"><strong>TEST APP — NOT LIVE</strong></p>':''}${employeePage?'<nav class="daily-nav"><a href="/employee.html">Employee workspace</a></nav>':dailyNavigation(user.role)}${body}</main>`;};
  if(!Number.isSafeInteger(workOrderId)||workOrderId<1){shell('<h1>Vehicle check-in</h1><p>Open a saved repair to start its vehicle check-in.</p><a class="btn primary" href="/?view=workorders">Choose a repair</a>');return;}
  let context=await request(`/api/vehicle-checkins/context?workOrderId=${workOrderId}`);
  const employeeMode=context.employeeMode===true;employeePage=employeeMode;testBanner=context.testMode===true;
  const checklistField=key=>employeeMode?`checklist_${key}`:key;
  const scope=`${user.id}:${workOrderId}`,storageKey=`ownertracker.checkin.${scope}`;
  let local=null;try{local=JSON.parse(localStorage.getItem(storageKey)||'null');}catch{}
  let storageAvailable=true;
  let checkin=context.checkin;
  const createKey=local?.createKey||uuid();
  const persist=data=>{try{localStorage.setItem(storageKey,JSON.stringify(data));return true;}catch{storageAvailable=false;return false;}};
  if(!checkin){persist({...local,createKey});checkin=(await request('/api/vehicle-checkins','POST',{workOrderId,customerId:context.customer.id,vehicleId:context.vehicle.id,requestKey:createKey})).checkin;}
  let values=checkinDraftValues(checkin),restorable=local?.recoveryValues||null,queue=null,pending=[],busy=false,dirty=false,conflict=false,saveTimer=null,saveChain=Promise.resolve(),completeKey=local?.completeKey||null;
  if(checkin.status==='draft'&&local?.values){
    if(local.baseVersion===checkin.version){values=local.values;dirty=JSON.stringify(values)!==JSON.stringify(checkinDraftValues(checkin));}
    else if(!restorable&&JSON.stringify(local.values)!==JSON.stringify(checkinDraftValues(checkin)))restorable=local.values;
  }
  try{queue=await photoQueue();pending=await queue.list(scope);}catch(error){storageAvailable=false;}
  const persistDraft=()=>persist({createKey,values,baseVersion:checkin.version,completeKey,recoveryValues:restorable});
  const notice=(message,isError=false)=>{const element=document.querySelector('#checkinStatus');if(!element)return;element.textContent=message;element.setAttribute('role',isError?'alert':'status');};
  const photos=()=>{
    const saved=checkin.photos.map(photo=>`<figure><img src="${safe(photo.url)}" alt="${safe(photo.caption||'Before-service condition photo')}"><figcaption>${safe(photo.caption||photo.original_name)}<span class="photo-state">Saved to repair</span></figcaption></figure>`).join('');
    const waiting=pending.map(photo=>`<figure><img src="data:${safe(photo.mimeType)};base64,${photo.dataBase64}" alt="${safe(photo.caption||'Before-service photo waiting to upload')}"><figcaption>${safe(photo.caption||photo.filename)}<span class="photo-state">Retained on this phone · waiting to upload</span><button class="btn" type="button" data-discard-photo="${safe(photo.requestKey)}">Remove pending photo</button></figcaption></figure>`).join('');
    document.querySelector('#checkinPhotos').innerHTML=saved+waiting;
    document.querySelectorAll('[data-discard-photo]').forEach(button=>button.onclick=()=>run(async()=>{const key=button.dataset.discardPhoto;await queue.remove(key);pending=pending.filter(photo=>photo.requestKey!==key);photos();notice('Pending photo removed from this phone. Saved server evidence is retained.');}));
    document.querySelector('#photoCount').textContent=`${checkin.photos.length} saved · ${pending.length} waiting. ${employeeMode?'Two saved photos or an attested evidence exception are required.':'At least 2 saved photos required.'}`;
  };
  const capture=()=>{
    const form=document.querySelector('#checkinForm');if(!form)return;
    values={lotLocation:form.elements.lotLocation.value,keysTag:form.elements.keysTag.value,conditionNotes:form.elements.conditionNotes.value,checklist:Object.fromEntries(context.checklist.map(({key})=>[key,form.elements[checklistField(key)].checked])),...(employeeMode?{
      metadata:{trailer:{status:form.elements.trailerStatus.value,details:form.elements.trailerDetails.value},accessories:form.elements.accessories.value,itemsLeft:form.elements.itemsLeft.value,representative:{type:form.elements.representativeType.value,name:form.elements.representativeName.value,authority:form.elements.representativeAuthority.value},fuel:{status:form.elements.fuelStatus.value,observation:form.elements.fuelObservation.value},battery:{status:form.elements.batteryStatus.value,observation:form.elements.batteryObservation.value}},
      evidenceSkipReason:form.elements.evidenceSkipReason.value,attestSkippedEvidence:form.elements.attestSkippedEvidence.checked,
      checklistSkipReasons:Object.fromEntries(context.checklist.map(({key})=>[key,form.elements[`skip_${key}`]?.value||'']))}:{} )};
  };
  const paintValues=()=>{
    const form=document.querySelector('#checkinForm');if(!form)return;
    form.elements.lotLocation.value=values.lotLocation;form.elements.keysTag.value=values.keysTag;form.elements.conditionNotes.value=values.conditionNotes;
    for(const {key} of context.checklist){form.elements[checklistField(key)].checked=values.checklist[key]===true;if(employeeMode&&form.elements[`skip_${key}`])form.elements[`skip_${key}`].value=values.checklistSkipReasons?.[key]||'';}
    if(employeeMode){const m=values.metadata||{};for(const [name,value] of Object.entries({trailerStatus:m.trailer?.status||'unknown',trailerDetails:m.trailer?.details||'',accessories:m.accessories||'',itemsLeft:m.itemsLeft||'',representativeType:m.representative?.type||'unknown',representativeName:m.representative?.name||'',representativeAuthority:m.representative?.authority||'',fuelStatus:m.fuel?.status||'unknown',fuelObservation:m.fuel?.observation||'',batteryStatus:m.battery?.status||'unknown',batteryObservation:m.battery?.observation||'',evidenceSkipReason:values.evidenceSkipReason||''}))form.elements[name].value=value;form.elements.attestSkippedEvidence.checked=values.attestSkippedEvidence===true;}
  };
  const mergePhotos=next=>[...new Map([...checkin.photos,...next.photos].map(photo=>[photo.id,photo])).values()];
  const savedCheckin=next=>{checkin={...next,photos:mergePhotos(next)};persistDraft();};
  const save=()=>{
    clearTimeout(saveTimer);
    saveChain=saveChain.catch(()=>{}).then(async()=>{
      if(conflict)throw new Error('Check-in changed on another device. Review the saved draft before continuing');
      if(!dirty||checkin.status!=='draft')return;
      const snapshot=JSON.parse(JSON.stringify(values));
      try{
        const result=await request(`/api/vehicle-checkins/${checkin.id}`,'PATCH',{...snapshot,version:checkin.version});
        savedCheckin(result.checkin);dirty=JSON.stringify(snapshot)!==JSON.stringify(values);persistDraft();
        notice(dirty?'New edits are retained on this phone.':'Draft saved to this repair. Another staff member can continue it.');
      }catch(error){if(error.status===409){conflict=true;document.querySelector('#reloadDraft').hidden=false;}notice(`${error.message}. ${storageAvailable?'Your edits are retained on this phone.':'Keep this page open to preserve your edits.'}`,true);throw error;}
    });
    return saveChain;
  };
  const upload=async()=>{
    await saveChain;
    if(!queue||!pending.length)return;
    for(const photo of [...pending]) {
      const {scope:unused,...body}=photo;
      const result=await request(`/api/vehicle-checkins/${checkin.id}/photos`,'POST',body);
      // Photo attachment is independent of text editing. Keep our text version
      // so another device's edits still cause an explicit draft conflict.
      checkin={...checkin,photos:mergePhotos(result.checkin)};persistDraft();await queue.remove(photo.requestKey);pending=pending.filter(item=>item.requestKey!==photo.requestKey);photos();
    }
  };
  const run=async action=>{
    if(busy)return;busy=true;
    clearTimeout(saveTimer);
    const controls=[...document.querySelectorAll('#checkinForm input,#checkinForm select,#checkinForm textarea,#checkinForm button,[data-mutation]')].map(element=>({element,disabled:element.disabled}));
    for(const {element} of controls)element.disabled=true;
    try{await action();}catch(error){notice(error.message,true);}finally{busy=false;for(const {element,disabled} of controls)if(element.isConnected)element.disabled=disabled;}
  };
  const identity=()=>{const retained=checkin.status==='completed',customerName=retained?(context.job.customer_name||context.customer.name):context.customer.name,unit=retained?(context.job.unit_label||[context.job.year,context.job.make,context.job.model].filter(Boolean).join(' ')||unitName(context.vehicle)):unitName(context.vehicle),vin=retained?(context.job.serial||context.vehicle.vin||context.vehicle.hin):(context.vehicle.vin||context.vehicle.hin);return `<section class="card"><h2>1. Confirm customer, unit and repair</h2><dl class="checkin-identity"><dt>Customer</dt><dd>${safe(customerName)}</dd><dt>Unit</dt><dd>${safe(unit)}</dd><dt>VIN</dt><dd>${safe(vin||'No VIN saved — confirm the exact unit with staff')}</dd><dt>Repair</dt><dd>${safe(context.job.ref_number||context.job.id)} · ${safe(context.job.complaint||'')}</dd></dl></section>`;};
  const observationOptions='<option value="unknown">Unknown / not checked</option><option value="observed">Observed — describe below</option><option value="not_applicable">Not applicable</option>';
  const metadataFields=()=>employeeMode?`<details open><summary>Required drop-off, trailer, accessories and observations</summary><p class="muted">Complete every field. Use None or an explicit Unknown / Not applicable explanation instead of blanks; never guess.</p><label class="field">Drop-off person<select name="representativeType"><option value="unknown">Unknown / not yet recorded</option><option value="owner">Owner</option><option value="representative">Authorized representative</option></select></label><label class="field">Drop-off person's name<input name="representativeName" required maxlength="200" autocomplete="off"></label><label class="field">Owner / representative stated authority<input name="representativeAuthority" required maxlength="500" placeholder="Owner's stated permission to drop off this unit"></label><label class="field">Trailer<select name="trailerStatus"><option value="unknown">Unknown / not checked</option><option value="present">Present</option><option value="none">No trailer</option></select></label><label class="field">Trailer details<input name="trailerDetails" required maxlength="1000" placeholder="Description, visible condition, tag if relevant"></label><label class="field">Accessories<input name="accessories" required maxlength="2000" placeholder="Cover, straps, lanyard or explicit none"></label><label class="field">Items left with machine<input name="itemsLeft" required maxlength="2000" placeholder="Personal items / loose parts / explicit none"></label><label class="field">Fuel observation<select name="fuelStatus">${observationOptions}</select></label><label class="field">Fuel notes<input name="fuelObservation" required maxlength="1000"></label><label class="field">Battery observation<select name="batteryStatus">${observationOptions}</select></label><label class="field">Battery notes<input name="batteryObservation" required maxlength="1000"></label></details>`:'';
  const metadataSummary=()=>{if(!employeeMode)return '';const m=checkin.metadata||{},e=checkin.completionSnapshot?.photoEvidence;return `<dl class="checkin-identity"><dt>Drop-off person</dt><dd>${safe(m.representative?.type||'unknown')} · ${safe(m.representative?.name||'Name not recorded')} ${safe(m.representative?.authority||'')}</dd><dt>Trailer</dt><dd>${safe(m.trailer?.status||'unknown')} ${safe(m.trailer?.details||'')}</dd><dt>Accessories</dt><dd>${safe(m.accessories||'Not recorded')}</dd><dt>Items left</dt><dd>${safe(m.itemsLeft||'Not recorded')}</dd><dt>Fuel</dt><dd>${safe(m.fuel?.status||'unknown')} ${safe(m.fuel?.observation||'')}</dd><dt>Battery</dt><dd>${safe(m.battery?.status||'unknown')} ${safe(m.battery?.observation||'')}</dd></dl>${e?.skipped?`<p class="notice">Condition photo exception: ${safe(e.skipReason)}. ${Number(e.savedCount)} photos saved; missing photos were not claimed.</p>`:''}${checkin.completionSnapshot?.checklist.items.filter(i=>i.required&&!i.checked).map(i=>`<p class="notice">Checklist exception — ${safe(i.label)}: ${safe(i.skipReason)}</p>`).join('')||''}`;};
  const checklistMarkup=()=>context.checklist.map(({key,label,required})=>`<label class="check-row"><input type="checkbox" name="${safe(checklistField(key))}"> <span>${safe(label)}${employeeMode&&required===false?' (optional)':''}</span></label>${employeeMode&&required!==false?`<details><summary>Unable to verify this item</summary><label class="field">Specific reason this required check could not be completed<input name="skip_${safe(key)}" maxlength="1000"></label></details>`:''}`).join('');
  const evidenceFields=()=>employeeMode?`<details><summary>Unable to capture all required evidence</summary><label class="field">Specific reason fewer than two condition photos can be saved<textarea name="evidenceSkipReason" maxlength="2000" placeholder="Record camera denial, unsafe access or another actual reason; missing evidence remains visible."></textarea></label></details><label class="check-row"><input type="checkbox" name="attestSkippedEvidence"><span>I attest that any missing photos or required checks are recorded with their actual reasons. No missing evidence is being claimed as captured or verified.</span></label>`:'';
  const settingsMarkup=()=>employeeMode&&['owner','manager'].includes(user.role)?`<details class="card"><summary>Owner / manager checklist settings</summary><p class="muted">Changes apply to new check-in drafts. Existing drafts and completed records keep their checklist version. The two-photo requirement remains; staff may record an explicit evidence exception.</p><label class="field">One item per line: key | required or optional | label<textarea id="checklistConfiguration" rows="7"></textarea></label><button class="btn" type="button" id="saveChecklistConfiguration">Save checklist for new drafts</button><p id="checklistConfigurationStatus" role="status"></p></details>`:'';
  const completeView=()=>{
    shell(`<h1>${checkin.diagnosticPolicy?'Condition record saved — signature required':'Vehicle check-in complete'}</h1><p class="checkin-complete">Arrival recorded at ${safe(checkin.lot_location)}. Before-service notes, checklist and photos are retained with this repair.</p>${identity()}<section class="card"><h2>Retained check-in</h2>${employeeMode?`<p><a class="btn" href="/arrival-evidence.html?checkin=${checkin.id}">Review VIN, hours and walk-around video</a></p>`:''}<p>Completed <time datetime="${safe(checkin.completed_at)}" title="Server timestamp: ${safe(checkin.completed_at)}">${safe(checkinShopTime(checkin.completed_at))}</time> · Key / lanyard: ${safe(checkin.keys_tag)}</p><p style="white-space:pre-wrap">${safe(checkin.condition_notes)}</p>${metadataSummary()}<ul>${context.checklist.map(({key,label})=>`<li>${safe(label)}${employeeMode&&!checkin.checklist[key]?' — recorded exception':''}</li>`).join('')}</ul><div id="checkinPhotos" class="checkin-photos"></div><p id="photoCount" class="muted"></p></section><div class="checkin-actions"><a class="btn primary" href="${jobUrl(workOrderId,employeeMode)}">${checkin.diagnosticPolicy?'Next: customer signatures':'Open repair'}</a><a class="btn" href="/shop-ops.html?tab=lot">Lot &amp; pickup</a></div>`);
    photos();
  };
  if(checkin.status==='completed'){try{localStorage.removeItem(storageKey);}catch{};completeView();return;}
  shell(`<h1>Vehicle check-in</h1><p class="muted">Use this phone to document arrival before service. Save a draft at any point; complete after the walk-around and photos.</p><ol class="progress-steps"><li>Confirm identity</li><li>Record condition</li><li>Take photos</li><li>Complete</li></ol><p id="checkinStatus" class="checkin-status" role="status"></p><div class="checkin-actions"><a class="btn" href="${jobUrl(workOrderId,employeeMode)}">Back to repair</a><button class="btn" id="reloadDraft" ${restorable?'':'hidden'}>Review saved draft</button></div>${restorable?'<section class="card" id="localRecovery"><h2>Edits from this phone</h2><p>The saved draft changed since this phone last edited it. Review the current saved values below before restoring local edits.</p><button class="btn" id="restoreLocal">Restore this phone’s edits for review</button> <button class="btn" id="keepSaved">Keep the displayed draft</button></section>':''}${identity()}${employeeMode?'<p class="notice">A connection to the shop server is required to finalize check-in and uploads. Device drafts and queued photos remain pending until the server confirms them.</p>':''}${settingsMarkup()}<form id="checkinForm"><section class="card"><h2>2. Parking, keys and condition</h2>${context.custody?.status==='in_lot'?'<p class="notice">This unit is already on site. Completing this record documents its existing arrival and retains the original arrival time.</p>':''}<label class="field">Parking location<select name="lotLocation" required><option value="">Choose a lot</option>${context.parkingLocations.map(location=>`<option>${safe(location)}</option>`).join('')}</select></label><label class="field">Key / lanyard tag, or “No keys”<input name="keysTag" maxlength="80" required placeholder="K-23 / No keys"></label><label class="field">Before-service condition and belongings<textarea name="conditionNotes" maxlength="4000" required placeholder="Record scratches, damage, fuel / battery condition if checked, accessories and loose belongings. If none: No visible damage seen; no belongings left."></textarea></label>${metadataFields()}<fieldset><legend>Walk-around checklist</legend>${checklistMarkup()}</fieldset></section><section class="card"><h2>3. Vehicle evidence</h2>${employeeMode?`<p><a class="btn primary" href="/arrival-evidence.html?checkin=${checkin.id}">Record walk-around video, VIN &amp; hours</a></p><p>Save the VIN photo, the hours-meter photo with its reading, and a short walk-around video. If an item cannot be captured, document its actual reason in the guided procedure. Return here and reload the saved draft before completing.</p>`:''}<p class="muted">Take at least 2 photos: front and rear / opposite side. Add close-ups of existing damage and accessories. Photos stay internal to the repair.${employeeMode?' If required evidence cannot be captured, record a specific reason and attest below.':''}</p><label class="field">Photo caption<input id="photoCaption" maxlength="500" placeholder="Front / rear / existing damage"></label><label class="field">Take or choose photos<input id="checkinCamera" type="file" accept="image/*" capture="environment" multiple ${queue?'':'disabled'}></label><p id="photoCount" class="muted"></p><div id="checkinPhotos" class="checkin-photos"></div><button class="btn" id="retryPhotos" type="button" data-mutation>Upload waiting photos</button>${evidenceFields()}</section><section class="card"><h2>4. Save or complete arrival</h2><p class="muted">A saved draft does not check the unit into the lot. Complete check-in records custody after the required checks and two photos${employeeMode?' or explicit, attested evidence exceptions are saved':' are saved'}.</p><div class="checkin-actions"><button class="btn" id="saveDraft" type="button" data-mutation>Save draft</button><button class="btn primary" type="submit" data-mutation>Complete check-in</button></div></section></form>`);
  paintValues();photos();if(employeeMode)attachCameraCapture(document.querySelector('#checkinCamera'));
  if(employeeMode&&document.querySelector('#checklistConfiguration')){
    let settings=await request('/api/vehicle-checkins/settings');
    const editor=document.querySelector('#checklistConfiguration'),status=document.querySelector('#checklistConfigurationStatus');
    const show=()=>{editor.value=settings.configuration.checklist.map(item=>`${item.key} | ${item.required?'required':'optional'} | ${item.label}`).join('\n');};show();
    document.querySelector('#saveChecklistConfiguration').onclick=async()=>{try{const checklist=editor.value.split('\n').filter(line=>line.trim()).map(line=>{const [key,requirement,...label]=line.split('|').map(piece=>piece.trim());if(!['required','optional'].includes(requirement))throw new Error('Use required or optional in the middle column');return {key,label:label.join(' | '),required:requirement==='required'};});settings=await request('/api/vehicle-checkins/settings','PATCH',{version:settings.configuration.version,checklist});show();status.textContent='Checklist saved for new drafts. This draft keeps its existing checklist.';}catch(error){status.textContent=error.message;}};
  }
  if(!storageAvailable)notice('Persistent phone storage is unavailable. Save your draft to the server before leaving; use a browser with phone storage available to capture photos.',true);
  else if(pending.length)notice('Photos from this phone are waiting to upload. Use Upload waiting photos to retry safely.');
  else if(dirty)notice('Unsaved edits restored from this phone. Save draft to retain them with the repair.');
  document.querySelector('#checkinForm').addEventListener('input',event=>{
    if(!event.target.name)return;capture();dirty=true;persistDraft();clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(()=>{}),900);
  });
  document.querySelector('#saveDraft').onclick=()=>run(async()=>{capture();await save();await upload();notice('Draft and photos saved to this repair.');});
  document.querySelector('#retryPhotos').onclick=()=>run(async()=>{await upload();notice('All waiting photos are saved to this repair.');});
  document.querySelector('#reloadDraft').onclick=()=>run(async()=>{
    capture();restorable ||= JSON.parse(JSON.stringify(values));
    const result=await request(`/api/vehicle-checkins/${checkin.id}`);checkin=result.checkin;conflict=false;
    if(checkin.status==='completed'){completeView();return;}
    values=checkinDraftValues(checkin);dirty=false;paintValues();photos();
    let panel=document.querySelector('#localRecovery');
    if(!panel){panel=document.createElement('section');panel.className='card';panel.id='localRecovery';document.querySelector('#checkinForm').before(panel);}
    panel.innerHTML='<h2>Saved draft loaded</h2><p>Review the saved values. Your earlier edits remain available on this phone until you save a draft.</p><button class="btn" id="restoreLocal">Restore this phone’s edits for review</button> <button class="btn" id="keepSaved">Keep the displayed draft</button>';persistDraft();bindRestore();notice('Saved draft loaded. Review before saving or completing.');
  });
  const bindRestore=()=>{const button=document.querySelector('#restoreLocal');if(button)button.onclick=()=>{if(!restorable)return;values=restorable;restorable=null;dirty=true;conflict=false;paintValues();persistDraft();document.querySelector('#localRecovery').remove();notice('Phone edits restored for review. Save draft when ready.');};const keep=document.querySelector('#keepSaved');if(keep)keep.onclick=()=>{restorable=null;conflict=false;persistDraft();document.querySelector('#localRecovery').remove();notice('Displayed draft kept. Continue the checklist when ready.');};};bindRestore();
  document.querySelector('#checkinCamera').onchange=event=>run(async()=>{
    const files=[...event.target.files];event.target.value='';
    if(checkin.photos.length+pending.length+files.length>20)throw new Error('A check-in can hold up to 20 photos');
    for(const file of files){
      const photo={...await preparePhoto(file,{retainOriginal:employeeMode}),requestKey:uuid(),caption:document.querySelector('#photoCaption').value.trim(),scope};
      await queue.put(photo);pending.push(photo);photos();notice('Photo retained on this phone. Uploading…');
    }
    await upload();notice('Before-service photos saved to this repair.');
  });
  document.querySelector('#checkinForm').onsubmit=event=>{event.preventDefault();run(async()=>{
    if(conflict||restorable&&document.querySelector('#localRecovery'))throw new Error('Review the current saved draft and local edits before completing');
    capture();await save();await upload();
    if(!checkinCompletionReady(values,checkin.photos.length,context.checklist.filter(item=>!employeeMode||item.required!==false).map(item=>item.key),{employeeMode}))throw new Error(employeeMode?'Choose a lot, record keys and condition, and save required checks/photos or explicit attested exceptions.':'Choose a lot, record keys and condition, check every item and save at least 2 before-service photos');
    completeKey ||= uuid();persistDraft();
    const result=await request(`/api/vehicle-checkins/${checkin.id}/complete`,'POST',{version:checkin.version,requestKey:completeKey,...(employeeMode?{attestSkippedEvidence:values.attestSkippedEvidence===true}:{})});
    checkin=result.checkin;dirty=false;try{localStorage.removeItem(storageKey);}catch{};completeView();
  });};
  window.addEventListener('beforeunload',event=>{if((dirty&&!storageAvailable)||busy){event.preventDefault();event.returnValue='';}});
}
if(typeof document!=='undefined')login('Vehicle check-in',user=>mount(user).catch(error=>{document.querySelector('#mobile-app').innerHTML=`<main class="checkin-shell"><h1>Vehicle check-in</h1><p role="alert">${safe(error.message)}</p><a class="btn" href="/?view=workorders">Open repairs</a> <button class="btn" onclick="location.reload()">Retry</button></main>`;})).catch(error=>{document.querySelector('#mobile-app').textContent=error.message;});

if(typeof window!=='undefined'){window.addEventListener('pagehide',()=>{document.querySelector('#mobile-app')?.replaceChildren();});window.addEventListener('pageshow',event=>{if(event.persisted&&!document.documentElement.hasAttribute('data-employee-access-state'))location.reload();});}


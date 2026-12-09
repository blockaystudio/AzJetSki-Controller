import {attachCameraCapture} from './camera-capture.js';
import './employee-device-guard.js';
const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const id=Number(new URLSearchParams(location.search).get('checkin'));
const labels={vin:'1. VIN identity photo',hours:'2. Hours-meter photo and reading',walkaround:'3. Walk-around video'};
const remainingSteps={vin:'Take the VIN photo.',hours:'Take the hours-meter photo and enter the reading.',walkaround:'Record the walk-around video.'};
let user,checkin,db,closed=false;const pending=new Map();
const status=(s,bad=false)=>{const el=document.querySelector('#arrival-status');if(el){el.textContent=s;el.style.color=bad?'#ff9d9d':'';}};
async function api(p,method='GET',body){const res=await fetch(p,{method,credentials:'same-origin',headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await res.json().catch(()=>({}));if(!res.ok)throw Error(data.error||`Request failed (${res.status})`);return data;}
function localKey(kind){return `${user.id}:${id}:${kind}`;}
function queue(mode,action){return new Promise((resolve,reject)=>{const tx=db.transaction('evidence',mode);let request;try{request=action(tx.objectStore('evidence'));}catch(error){reject(error);return;}tx.oncomplete=()=>resolve(request?.result);tx.onerror=()=>reject(Error('Device storage failed. Keep the original and retry; no server save was confirmed.'));tx.onabort=tx.onerror;});}
function savedEvidence(kind, record) {
 if (!record) return '<p>Required evidence not saved yet.</p>';
 if (record.skipReason) return `<p class="employee-notice warn">Missing-evidence exception recorded: ${safe(record.skipReason)}</p>`;
 const file = '/api/employee/arrival-evidence/files/' + Number(record.id);
 const media = record.mediaId
  ? `<img class="evidence-media" src="/api/media/${Number(record.mediaId)}" alt="${safe(labels[kind])}">`
  : `<video class="evidence-media" controls preload="metadata" playsinline src="${file}"></video><a class="evidence-original" href="${file}" target="_blank" rel="noopener">Open saved original video</a>`;
 return `<p class="evidence-accepted">Saved by server${record.details?.hoursReading !== undefined ? ' · ' + safe(record.details.hoursReading) + ' hours' : ''}</p>
  <details class="evidence-review"><summary>Review saved ${kind === 'walkaround' ? 'video' : 'photo'}</summary>
   ${media}<p>Accepted ${safe(record.createdAt)} UTC · SHA-256 ${safe(record.sha256.slice(0,16))}…</p>
  </details>`;
}

async function refresh() {
 const result = await api(`/api/employee/arrival-evidence/checkins/${id}`);
 const host = document.querySelector('#arrival-evidence');
 if (!host) return;
 closed = result.status !== 'draft';
 for (const kind of Object.keys(labels)) {
  const record = result.evidence.find(item => item.kind === kind);
  host.querySelector(`[data-saved="${kind}"]`).innerHTML = savedEvidence(kind, record);
  const form = host.querySelector(`[data-form="${kind}"]`);
  for (const input of form.elements) input.disabled = closed;
  host.querySelector(`[data-pending="${kind}"]`).textContent = pending.has(kind)
   ? 'Queued privately on this device — NOT accepted by server. Save/retry below.' : '';
 }
 const required = result.required;
 const missing = required.filter(kind => !result.evidence.some(record => record.kind === kind));
 host.querySelector('[data-evidence-ready]').hidden = closed || pending.size > 0 || missing.length > 0;
 if (closed) {
  status('This completed check-in is read-only. Review the saved items below.');
 } else if (pending.size) {
  status('Evidence is queued on this device. Select Save / retry on each queued item to save it to the server.');
 } else if (missing.length) {
  status(`${required.length - missing.length} of ${required.length} items recorded. ${missing.map(kind => remainingSteps[kind]).join(' ')} If an item is unavailable, record an exception.`);
 } else {
  status('All required evidence or exceptions are recorded. Return to condition check-in to review the saved draft and complete it.');
 }
}
async function submit(kind,form,skip=false){
 if(closed)throw Error('This condition check-in is completed and cannot be changed.');let item=pending.get(kind);
 if(skip){const reason=form.elements.skipReason.value.trim();if(reason.length<10||!form.elements.attest.checked)throw Error('Describe the actual reason in at least 10 characters and attest to the exception.');if(item&&!confirm('Record an exception instead of this queued file? The original on your phone will not be deleted.'))return;item={kind,requestKey:crypto.randomUUID(),skipReason:reason,attest:true};}
 if(!item)throw Error('Take/select the evidence first.');
 if(kind==='hours'&&!skip){const reading=form.elements.hoursReading.value;if(reading===''||!Number.isFinite(Number(reading))||Number(reading)<0)throw Error('Enter the meter reading shown in the photo, or record an exception.');item={...item,hoursReading:reading};pending.set(kind,item);await queue('readwrite',s=>s.put(item,localKey(kind)));}
 status('Uploading. Evidence is not saved until the server confirms acceptance…');
 const result=await api(`/api/employee/arrival-evidence/checkins/${id}`,'POST',item);if(!result.id)throw Error('The server did not confirm an evidence record. Keep the queued original and retry.');await queue('readwrite',s=>s.delete(localKey(kind)));pending.delete(kind);await refresh();
}
function evidenceStep(kind, label) {
 const video = kind === 'walkaround';
 const mediaType = video ? 'video' : 'photo';
 const instructions = {
  vin: 'Match the machine to this work order. Photograph the entire VIN plate clearly before touching or starting the vehicle.',
  hours: 'Photograph the hours display and enter the reading exactly as shown. Record an exception if the meter is absent or will not power on.',
  walkaround: 'Film the front, sides, rear and pump or propeller. Include existing damage, trailer, accessories and items left with the vehicle. Keep people, payment cards and other vehicles out of the frame.'
 };
 return `<section class="employee-card evidence-step">
  <h2>${safe(label)}</h2>
  <p>${instructions[kind]}</p>
  <div data-saved="${kind}"></div>
  <form data-form="${kind}">
   <div class="evidence-picker">
    <label for="file-${kind}">Choose ${mediaType} from device</label>
    <input id="file-${kind}" name="file" type="file" accept="${video ? 'video/mp4,video/quicktime,.mp4,.mov' : 'image/jpeg,image/png,image/webp,image/heic,image/heif'}" capture="environment">
   </div>
   ${kind === 'hours' ? '<label class="evidence-field">Hours shown in photo<input name="hoursReading" type="number" min="0" max="10000000" step="0.1"></label>' : ''}
   ${video ? '<p class="evidence-hint">Aim for 10–20 seconds at 720p. MP4 or MOV, up to 60 seconds and 25 MB. H.264 offers the widest playback support.</p>' : ''}
   <p data-pending="${kind}" role="status"></p>
   <button class="btn primary" type="submit">Save / retry ${mediaType}</button>
   <details class="evidence-exception"><summary>Unable to capture this item</summary>
    <label class="evidence-field">Actual reason<textarea name="skipReason" minlength="10" maxlength="2000"></textarea></label>
    <label class="evidence-check"><input name="attest" type="checkbox">I confirm that the evidence was not captured and that the reason is accurate.</label>
    <button class="btn" type="button" data-skip="${kind}">Record missing-evidence exception</button>
   </details>
  </form>
 </section>`;
}

async function start(){
 if(!Number.isSafeInteger(id)||id<1)throw Error('Open this procedure from a saved vehicle check-in.');
 user=(await api('/api/me')).user;if(!user){document.querySelector('#arrival-evidence').innerHTML='<a class="btn primary" href="/employee.html">Employee password sign-in</a>';throw Error('Sign in as the employee first.');}
 checkin=(await api(`/api/vehicle-checkins/${id}`)).checkin;
 db=await new Promise((resolve,reject)=>{const open=indexedDB.open('az-arrival-evidence-v1',1);open.onupgradeneeded=()=>open.result.createObjectStore('evidence');open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(Error('Private device queue unavailable. Keep the original evidence and enable browser storage before retrying.'));});
 const host = document.querySelector('#arrival-evidence');
 if (!host) return;
 host.innerHTML = `<div class="evidence-context">
  <p>Work order <strong>${Number(checkin.work_order_id)}</strong> · Vehicle ${Number(checkin.vehicle_id)} · Employee ${safe(user.displayName||user.username)}</p>
  <a class="btn" data-shop-parent href="/vehicle-checkin.html?workOrderId=${Number(checkin.work_order_id)}">Return to condition check-in</a>
 </div>
 ${Object.entries(labels).map(([kind,label]) => evidenceStep(kind,label)).join('')}
 <p data-evidence-ready hidden><a class="btn primary" href="/vehicle-checkin.html?workOrderId=${Number(checkin.work_order_id)}">Continue to condition check-in</a></p>`;
 window.dispatchEvent(new Event('shop-route-change'));
 for(const kind of Object.keys(labels)){
  const item=await queue('readonly',s=>s.get(localKey(kind)));if(item)pending.set(kind,item);
  const form=document.querySelector(`[data-form="${kind}"]`);if(kind==='hours'&&item?.hoursReading)form.elements.hoursReading.value=item.hoursReading;
  const run=async action=>{for(const button of form.querySelectorAll('button'))button.disabled=true;try{await action();}catch(error){status(error.message+' Queued work remains on this device; keep the original.',true);}finally{for(const button of form.querySelectorAll('button'))button.disabled=closed;}};
  form.onsubmit=e=>{e.preventDefault();run(()=>submit(kind,form));};form.querySelector('[data-skip]').onclick=()=>run(()=>submit(kind,form,true));
  form.elements.file.onchange=()=>run(async()=>{const file=form.elements.file.files[0];if(!file)return;if(file.size>(kind==='walkaround'?25000000:12000000))throw Error('File exceeds the limit. Keep the original and select a shorter/smaller supported file.');if(pending.has(kind)&&!confirm('Replace the queued item? The original on your device will not be deleted.'))return;const dataBase64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('File could not be read'));reader.readAsDataURL(file);});const item={kind,requestKey:crypto.randomUUID(),filename:file.name,mimeType:file.type,dataBase64,...(kind==='hours'?{hoursReading:form.elements.hoursReading.value}:{})};pending.set(kind,item);await queue('readwrite',s=>s.put(item,localKey(kind)));await refresh();});
 }
 for(const kind of Object.keys(labels))attachCameraCapture(document.querySelector(`[data-form="${kind}"]`).elements.file,{videoMode:kind==='walkaround'});
 await refresh();
}
start().catch(error=>status(error.message,true));

window.addEventListener('beforeunload',event=>{if(pending.size>0){event.preventDefault();event.returnValue='';}});

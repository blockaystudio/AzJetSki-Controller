import {attachCameraCapture} from './camera-capture.js';
import './employee-device-guard.js';
const jobId=Number(new URLSearchParams(location.search).get('job'));
const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let user,job,db,pending=[],busy=false;
const status=(text,bad=false)=>{const el=document.querySelector('#completion-status');if(el){el.textContent=text;el.style.color=bad?'#ff9d9d':'';}};
async function api(url,method='GET',body){const response=await fetch(url,{method,credentials:'same-origin',headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const result=await response.json().catch(()=>({}));if(!response.ok)throw Error(result.error||`Request failed (${response.status})`);return result;}
const prefix=()=>`${user.id}:${jobId}:`;
const transact=(mode,fn)=>new Promise((resolve,reject)=>{const tx=db.transaction('items',mode);let request;try{request=fn(tx.objectStore('items'));}catch(error){reject(error);return;}tx.oncomplete=()=>resolve(request?.result);tx.onerror=tx.onabort=()=>reject(Error('Device storage failed. Keep the original and do not close this page until the queued work is resolved.'));});
function paint() {
 const host = document.querySelector('#completion-queue');
 if (!host) return;
 host.innerHTML = pending.length
  ? '<ul>' + pending.map(item => `<li><strong>${safe(item.filename)}</strong> · ${safe(item.category === 'qc' ? 'Quality control' : 'Completed work')} · queued, NOT server-saved${item.error ? ' · ' + safe(item.error) : ''}</li>`).join('') + '</ul>'
  : '<p>No queued uploads on this device.</p>';
 document.querySelector('#completion-upload').disabled = busy || !pending.length;
}

async function saved() {
 const [photos, videos] = await Promise.all([
  api(`/api/employee/jobs/${jobId}/media`),
  api(`/api/employee/job-videos/jobs/${jobId}`)
 ]);
 const savedPhotos = photos.media.filter(item => ['qc','completed_work'].includes(item.category));
 const host = document.querySelector('#completion-saved');
 if (!host) return;
 const figures = [
  ...savedPhotos.map(item => `<figure>
   <img class="evidence-media" src="${safe(item.url)}" alt="${safe(item.caption || 'Completed job photo')}">
   <figcaption>${safe(item.caption || 'Completed job')} · Saved photo</figcaption>
  </figure>`),
  ...videos.videos.map(item => `<figure>
   <video class="evidence-media" controls playsinline preload="metadata" src="${safe(item.url)}"></video>
   <figcaption>${safe(item.caption || (item.category === 'qc' ? 'Quality control' : 'Completed work'))} · Saved video · ${safe(item.created_at)} UTC</figcaption>
   <a class="evidence-original" href="${safe(item.url)}" target="_blank" rel="noopener">Open retained original</a>
  </figure>`)
 ];
 host.innerHTML = `<h2>Server-saved evidence</h2>${figures.length
  ? '<div class="evidence-gallery">' + figures.join('') + '</div>'
  : '<p>No completed-job photos or videos have been saved yet.</p>'}`;
}
async function addFiles(input,isVideo){const files=[...input.files];input.value='';const category=document.querySelector('#completion-category').value,caption=document.querySelector('#completion-caption').value;for(const file of files){if(file.size>(isVideo?25000000:12000000))throw Error(`${file.name}: exceeds ${isVideo?'25':'12'} MB. Keep the original and choose a shorter/smaller file.`);const dataBase64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('File could not be read'));reader.readAsDataURL(file);});const item={requestKey:crypto.randomUUID(),filename:file.name,mimeType:file.type,dataBase64,category,caption,isVideo,vehicleId:job.vehicleId};pending.push(item);paint();await transact('readwrite',store=>store.put(item,prefix()+item.requestKey));}status('Evidence queued privately on this device. Click Save / retry to upload.');}
async function upload(){for(const item of [...pending]){try{item.error='Uploading, not yet confirmed';paint();const {isVideo,error,...body}=item;const result=await api(isVideo?`/api/employee/job-videos/jobs/${jobId}`:`/api/employee/jobs/${jobId}/media`,'POST',{...body,...(!isVideo?{visibility:'internal'}:{})});if(!(isVideo?result.id:result.media?.id))throw Error('Server acceptance was not confirmed');await transact('readwrite',store=>store.delete(prefix()+item.requestKey));pending=pending.filter(row=>row.requestKey!==item.requestKey);paint();}catch(error){item.error=error.message;await transact('readwrite',store=>store.put(item,prefix()+item.requestKey));paint();throw error;}}await saved();status('All queued evidence was accepted by the server. QC still requires its checklist and test result.');}
async function start(){
 if(!Number.isSafeInteger(jobId)||jobId<1)throw Error('Open evidence from a saved job’s Quality control section.');user=(await api('/api/me')).user;if(!user)throw Error('Employee password sign-in is required.');job=(await api(`/api/employee/jobs/${jobId}`)).job;
 db=await new Promise((resolve,reject)=>{const request=indexedDB.open('az-completion-evidence-v1',1);request.onupgradeneeded=()=>request.result.createObjectStore('items');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(Error('Private upload queue is unavailable. Keep originals and enable device storage.'));});pending=await transact('readonly',store=>store.getAll(IDBKeyRange.bound(prefix(),prefix()+'\uffff')));
 const host = document.querySelector('#completion-evidence');
 if (!host) return;
 host.innerHTML = `<div class="evidence-context">
  <p><strong>${safe(job.machine)}</strong> · WO ${safe(job.refNumber || jobId)} · Employee ${safe(user.displayName||user.username)}</p>
  <a class="btn" data-shop-parent href="/employee.html?job=${jobId}#job-qc">Return to job and QC</a>
 </div>
 <section class="employee-card">
  <fieldset class="evidence-controls" id="completion-controls" aria-label="Prepare photos or video">
  <h2>Describe the work</h2>
  <div class="evidence-fields">
   <label class="evidence-field">Evidence category
    <select id="completion-category"><option value="qc">Quality control</option><option value="completed_work">Completed work</option></select>
   </label>
   <label class="evidence-field">Caption / work demonstrated<input id="completion-caption" maxlength="500"></label>
  </div>
  <h2>Capture photos or video</h2>
  <p>Document completed repairs, installed parts or a safe test. Keep people, payment cards and unrelated customer information out of the frame.</p>
  <div class="evidence-capture-grid">
   <section class="evidence-capture">
    <h3>Photos</h3>
    <p class="evidence-hint">Up to 12 MB per photo.</p>
    <div class="evidence-picker"><label for="completion-photos">Choose completed-job photos</label>
     <input id="completion-photos" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" capture="environment" multiple>
    </div>
   </section>
   <section class="evidence-capture">
    <h3>Video</h3>
    <p class="evidence-hint">MP4 or MOV, up to 25 MB and 60 seconds. H.264 offers the widest playback support.</p>
    <div class="evidence-picker"><label for="completion-video">Choose a completed-job video</label>
     <input id="completion-video" type="file" accept="video/mp4,video/quicktime,.mp4,.mov" capture="environment">
    </div>
   </section>
  </div>
  </fieldset>
 </section>
 <section class="employee-card"><h2>Save queued evidence</h2>
  <div id="completion-queue" role="status"></div>
  <button class="btn primary" id="completion-upload" type="button" disabled>Save / retry queued evidence</button>
  <p class="evidence-hint">Uploads stay internal. Complete the QC checklist and record its result separately.</p>
 </section>
 <section class="employee-card" id="completion-saved"></section>`;
 window.dispatchEvent(new Event('shop-route-change'));
 const captureControls = host.querySelector('#completion-controls');
 const run = async fn => {
  if (busy) return;
  busy = true;
  captureControls.disabled = true;
  host.querySelector('#completion-upload').disabled = true;
  try { await fn(); }
  catch (error) { status(error.message + ' Keep the original and review the queue before retrying.',true); }
  finally { busy = false; captureControls.disabled = false; paint(); }
 };
 document.querySelector('#completion-photos').onchange=event=>run(()=>addFiles(event.target,false));document.querySelector('#completion-video').onchange=event=>run(()=>addFiles(event.target,true));document.querySelector('#completion-upload').onclick=()=>run(upload);attachCameraCapture(document.querySelector('#completion-photos'));attachCameraCapture(document.querySelector('#completion-video'),{videoMode:true});paint();await saved();status('Review queued and saved evidence separately. No upload is final before server acceptance.');
}
start().catch(error => {
 status(error.message,true);
 const host = document.querySelector('#completion-evidence');
 if (host && !host.children.length) {
  host.innerHTML = user || !Number.isSafeInteger(jobId) || jobId < 1
   ? '<a class="btn" href="/employee.html?view=jobs">Return to My Jobs</a>'
   : '<a class="btn primary" href="/employee.html">Employee password sign-in</a>';
 }
});

window.addEventListener('beforeunload',event=>{if(pending.length>0){event.preventDefault();event.returnValue='';}});

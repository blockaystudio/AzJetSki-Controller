import {serviceTestOptions} from './service-test-options.js';
import {createRequestAttempts} from './invoice-ui.js';
import {vehicleCategoryField} from './vehicle-fields.js';
import {mountJobWorkspace,mountRepairPickup,jobUrl,normalizeJobTab,createUnsavedGuard} from './job-workspace.js';
import {mountAccountWorkspace} from './account-workspace.js';
import {dailyNavigation,notificationOutcome,supplierOutcome} from './shared-ui.js';
import {makePurchaseTarget,mountPurchaseApproval} from './purchase-target.js';
import {rememberEditRevisions,prepareRevisionRequest,captureEditRevision,editConflictMessage} from './edit-revisions-ui.js';
import {mountAuthorizations} from './authorizations-ui.js';
import {mountSecurityPanel,mountCustomerAccessPanel} from './access-ui.js';
import {ledgerSummary} from './finance-ui.js';
const el=s=>document.querySelector(s), money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n||0));
let me=null,stages=[],perms=new Set(),current='dashboard';
let recordGuard=null,jobWorkspace=null,accountWorkspace=null,activeJobId=null,pickupWorkspace=null,navigationEpoch=0,routeIndex=Number(history.state?.otRoute??0),restoringHistory=false;
const financialAccess=()=>['owner','manager','service_writer','advisor'].includes(me?.user?.role);
// Free-text searches may contain contact details. Keep them in this document
// only; history stores an entry index and a non-identifying return label.
const listSearches=new Map();
const defaultView=()=>me.user.role==='technician'?'mywork':me.user.role==='parts'?'procurement':'dashboard';
const classicPath=()=>me?.employeeApp?'/index.html':'/';
const classicJobUrl=(id,tab)=>classicPath()+jobUrl(id,tab).slice(1);
function repairIntakeUrl(customerId){
  const params=new URLSearchParams();
  if(me?.employeeApp)params.set('view','intake');
  if(customerId)params.set('customerId',customerId);
  return (me?.employeeApp?'/employee.html':'/intake.html')+(params.size?'?'+params:'');
}
const positiveId=value=>/^[1-9]\d*$/.test(value||'')&&Number.isSafeInteger(Number(value))?Number(value):null;
function clearJobWorkspace(){
  recordGuard?.destroy();recordGuard=null;
  jobWorkspace?.destroy();accountWorkspace?.destroy();
  jobWorkspace=null;accountWorkspace=null;pickupWorkspace=null;activeJobId=null;
}
function canLeaveJob(){return (!recordGuard||recordGuard.canLeave())&&(!jobWorkspace||jobWorkspace.guard.canLeave());}
function savedForm(form){recordGuard?.markSaved(form);jobWorkspace?.guard.markSaved(form);}
function protectRecord(){
  recordGuard=createUnsavedGuard(el('#view'),{leaveMessage:'You have unsaved changes on this page. Discard them and leave?'});
}
function setRoute(url,{replace=false,parent=null}={}){
  if(location.pathname+location.search===url)return;
  if(!replace){routeIndex++;listSearches.delete(routeIndex);}
  const state=replace?{...history.state}:{};
  history[replace?'replaceState':'pushState']({...state,otRoute:routeIndex,otParent:parent},'',url);
  window.dispatchEvent(new Event('shop-route-change'));
}
function returnPoint(){
  const p=new URLSearchParams(location.search);
  const label=activeJobId?'work order':current==='customers'&&p.has('customerId')?'customer profile':
    ({dashboard:'Today',workorders:'work orders',mywork:'my jobs',customers:'customers',vehicles:'vehicles',procurement:'supplier carts'})[current]||'shop desk';
  return {index:routeIndex,label};
}
function returnLabel(fallback){
  return history.state?.otParent?.label||fallback;
}
function returnToList(fallback){
  const parent=history.state?.otParent;
  if(Number.isInteger(parent?.index)&&parent.index>=0&&parent.index<routeIndex){
    history.go(parent.index-routeIndex);
    return;
  }
  openLocation(new URL(fallback,location.origin).searchParams,{replace:true});
}
function jobTab(tab){return jobWorkspace?.selectTab(tab,{focus:true});}
function allowedViews(){
  return new Set(['workorders','mywork',...(me.user.role!=='technician'?['dashboard']:[]),
    ...(financialAccess()?['customers','vehicles','newwo','payments','hardware','billing','shopops']:[]),
    ...(can('parts')?['procurement','shopops']:[]),...(can('users')?['employees','launch','reports','management','accounting']:[]),
    ...(me.user.role==='owner'?['security']:[])]);
}
function openLocation(p,options={}){
  const id=positiveId(p.get('workOrderId'));
  if(id)return detail(id,{...options,tab:p.get('tab')});
  const name=p.get('view')||defaultView();
  if(!allowedViews().has(name))return go(defaultView(),{...options,replace:true,history:true});
  const customerId=positiveId(p.get('customerId')),vehicleId=positiveId(p.get('vehicleId'));
  if(name==='customers'&&customerId)return customerDetail(customerId,options);
  if(name==='vehicles'&&(vehicleId||p.get('new')==='1'))return vehicleEditor(vehicleId,customerId,options);
  const cartId=positiveId(p.get('cartId'));
  if(name==='procurement'&&cartId)return reviewCart(cartId,options);
  return go(name,{...options,stage:p.get('stage')||''});
}
document.addEventListener('employee-device-locked',()=>{
  navigationEpoch++;clearJobWorkspace();listSearches.clear();me=null;
});
window.addEventListener('beforeunload',event=>{
  if(jobWorkspace?.guard.dirty().length||recordGuard?.dirty().length){event.preventDefault();event.returnValue='';}
});
window.addEventListener('popstate',async event=>{
  if(!me?.user||!el('#view'))return;
  if(restoringHistory){restoringHistory=false;return;}
  const target=Number(event.state?.otRoute??0),p=new URLSearchParams(location.search);
  const sameJob=jobWorkspace&&activeJobId===positiveId(p.get('workOrderId'));
  const accepted=sameJob?jobWorkspace.selectTab(p.get('tab'),{history:false}):canLeaveJob();
  if(!accepted){restoringHistory=true;history.go(routeIndex-target);return;}
  routeIndex=target;
  if(!sameJob)await openLocation(p,{history:false,skipGuard:true});
});
document.addEventListener('click',event=>{
  const link=event.target.closest?.('a[href]');
  if(!link||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||link.hasAttribute('download')||(link.target&&link.target!=='_self'))return;
  const url=new URL(link.href,location.href);
  if(!me?.user||url.origin!==location.origin||!['/','/index.html'].includes(url.pathname)||url.hash)return;
  event.preventDefault();openLocation(url.searchParams);
});
const api=async(url,opt={},context={})=>{const request=prepareRevisionRequest(url,opt,context);const r=await fetch(url,{...request,headers:{'content-type':'application/json',...request.headers}});const j=await r.json().catch(()=>({}));if(!r.ok){const error=new Error(editConflictMessage(r,j)||j.error||`HTTP ${r.status}`);error.status=r.status;error.currentRevision=j.currentRevision;throw error;}return rememberEditRevisions(j)};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const can=p=>perms.has(p);
function renderLogin(){el('#app').innerHTML=`<div class="login"><form class="login-card" id="login"><img src="/brand-logo.png" class="login-logo" alt="AZ Jet Ski + Powersports"><h1>Owner Tracker <span>V11</span></h1><p class="muted">Owner, manager, service writer, technician and parts access.</p>${me?.reviewMode?'<p class="success">Private sample review. Use your privately supplied employee credentials.</p>':''}<label>Employee username<input name="username" autocomplete="username" required></label><label>${me?.employeeApp?'Password':'Password or employee PIN'}<input name="password" type="password" autocomplete="current-password" required></label><button class="btn primary">Sign in</button></form></div>`;el('#login').onsubmit=async e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.target));try{await api('/api/login',{method:'POST',body:JSON.stringify(f)});location.reload()}catch(x){alert(x.message)}}}
function shell(){el('#app').innerHTML=`<div class="app"><header class="topbar"><div class="brand"><img class="header-logo" src="/brand-logo.png" alt="AZ Jet Ski + Powersports">Owner <span>Tracker</span></div><div class="top-actions"><span class="user-chip">${esc(me.user.displayName)} · ${esc(me.user.role.replaceAll('_',' '))}</span><button class="btn" id="logout">Sign out</button></div></header><main class="container"><div id="dailyNavigation">${dailyNavigation(me.user.role,current)}</div><div id="view"></div></main></div>`;el('#logout').onclick=async()=>{if(!canLeaveJob())return;clearJobWorkspace();await api('/api/logout',{method:'POST',body:'{}'});location.reload()}}
function navActive(){const nav=el('#dailyNavigation');if(nav)nav.innerHTML=dailyNavigation(me.user.role,current==='procurement'?'parts':current==='vehicles'?'customers':current)}
function workordersUrl(stage=''){
  return classicPath()+'?view=workorders'+(stage?'&stage='+encodeURIComponent(stage):'');
}
async function renderRoute(name,url,load,options={}){
  if(!options.skipGuard&&!canLeaveJob())return;
  const parent=options.rememberParent?returnPoint():null;
  clearJobWorkspace();
  const epoch=++navigationEpoch;
  if(options.history!==false)setRoute(url,{replace:options.replace,parent});
  current=name;navActive();el('#view').innerHTML='<p role="status">Loading…</p>';
  try{await load(epoch);}
  catch(error){
    if(epoch!==navigationEpoch)return;
    el('#view').innerHTML='<section class="card"><h1>Unable to open this page</h1><p role="alert"></p><button class="btn" id="deskRetry">Retry</button></section>';
    el('#view [role=alert]').textContent=error.message;
    el('#deskRetry').onclick=()=>openLocation(new URLSearchParams(location.search),{history:false});
  }
}
function go(name,options={}){
  const pages={newwo:repairIntakeUrl(),launch:'/launch.html',reports:'/shop-reports.html',accounting:'/accounting.html',management:'/shop-management.html',billing:'/billing.html',shopops:'/shop-ops.html'};
  if(pages[name]){if(canLeaveJob()){clearJobWorkspace();location.href=pages[name];}return;}
  const views={dashboard,mywork:myWork,workorders:epoch=>workorders(epoch,options.stage),procurement,employees,customers:posCustomers,vehicles:posVehicles,
    payments:posPayments,hardware:posHardware,security:async()=>{
      el('#view').innerHTML='<section class="card" id="securityPanel"><h1>Security &amp; Recovery</h1></section>';
      await mountSecurityPanel(el('#securityPanel'));
    }};
  const url=name==='workorders'?workordersUrl(options.stage):'/?view='+encodeURIComponent(name);
  return renderRoute(name,url,views[name],options);
}
function table(rows){return `<div class="line-table"><table><thead><tr><th>WO</th><th>Customer / Unit</th><th>Stage</th><th>Assigned</th><th>Next action</th><th>Total</th></tr></thead><tbody>${rows.map(w=>`<tr class="click" data-id="${w.id}"><td><a class="job-link" href="${classicJobUrl(w.id)}">WO ${esc(w.ref_number||w.id)}</a></td><td>${esc(w.customer_name||'')}<div class="muted">${esc(w.unit_label||[w.year,w.make,w.model].filter(Boolean).join(' '))}</div></td><td><span class="badge">${esc(w.stage)}</span></td><td>${esc(w.assigned_name||w.tech||'Unassigned')}</td><td>${esc(w.next_action||'—')}</td><td>${money(w.estimate_total)}</td></tr>`).join('')||'<tr><td colspan="6" class="empty">No work orders</td></tr>'}</tbody></table></div>`}
function bindRows(){document.querySelectorAll('tr[data-id]').forEach(r=>r.onclick=e=>{if(e.target.closest('a'))return;detail(r.dataset.id)})}
async function dashboard(epoch=navigationEpoch){const retailAccess=['owner','manager','service_writer','advisor'].includes(me.user.role),[d,retail,queues]=await Promise.all([api('/api/dashboard'),retailAccess?api('/api/shop/retail-orders'):null,retailAccess?api('/api/shop/queues'):null]),s=d.summary,activeRetail=(retail?.orders||[]).filter(r=>!['picked_up','cancelled'].includes(r.status));if(epoch!==navigationEpoch)return;el('#view').innerHTML=`<div class="page-title"><div><h1>Today</h1><p class="muted">Repairs, counter sales, and the next action for your shop.</p></div></div>${['owner','manager','service_writer','advisor'].includes(me.user.role)?'<div class="daily-actions"><a class="btn primary daily-action" href="'+repairIntakeUrl()+'">New Repair / Check In<small>Customer, unit, and service request</small></a><a class="btn primary daily-action" href="/shop-ops.html?tab=retail&new=1">New Counter Sale<small>Stock parts or a customer special order</small></a></div>':''}<div class="grid metrics"><a class="metric metric-link" href="${classicPath()}?view=workorders"><div class="muted">Open Jobs</div><div class="value">${s.open_jobs}</div></a><div class="metric"><div class="muted">Repair Pipeline</div><div class="value">${money(s.pipeline)}</div></div><a class="metric metric-link" href="/shop-ops.html?tab=overview"><div class="muted">Unpaid</div><div class="value">${money(s.unpaid)}</div></a><a class="metric metric-link" href="${classicPath()}?view=workorders&stage=Awaiting%20Approval"><div class="muted">Awaiting Approval</div><div class="value">${s.approvals||0}</div></a><a class="metric metric-link alert" href="/?view=procurement"><div class="muted">Parts Missing</div><div class="value">${s.parts_missing||0}</div></a><a class="metric metric-link" href="/?view=procurement"><div class="muted">Orders Ready</div><div class="value">${s.orders_ready||0}</div></a></div>${retailAccess?`<section class="card section" id="todayCounterSales"><div class="section-head"><h2>Counter Sales & Special Orders</h2><a href="/shop-ops.html?tab=retail">Open counter sales →</a></div><div class="counter-metrics"><a class="metric metric-link" href="/shop-ops.html?tab=retail&queue=active"><span class="muted">Active Sales / Orders</span><div class="value">${activeRetail.length}</div></a><a class="metric metric-link" href="/shop-ops.html?tab=retail&queue=ready"><span class="muted">Paid · Ready for Pickup</span><div class="value">${queues.retailReadyForPickup.length}</div></a><a class="metric metric-link" href="/shop-ops.html?tab=retail&queue=pending"><span class="muted">Pickup · Payment / Refund Due</span><div class="value">${queues.retailPaymentPending.length}</div></a></div>${activeRetail.slice(0,5).map(r=>`<a class="directory-row" href="/shop-ops.html?tab=retail&retailId=${r.id}"><div><strong>${esc(r.customer_name)}</strong><div class="muted">${esc(r.invoice_number)} · ${r.lines.length} item(s)</div></div><span>${esc(r.status.replaceAll('_',' '))}</span><strong>${money(r.total_cents/100)}</strong></a>`).join('')||'<p class="empty">No active counter sales or special orders.</p>'}</section>`:''}<div class="grid two"><div class="card"><h2>Repair Pipeline</h2><div class="pipeline">${d.pipeline.map(x=>`<a class="pipe-row" href="${classicPath()}?view=workorders&stage=${encodeURIComponent(x.stage)}"><span>${esc(x.stage)}</span><strong>${x.count}</strong><span>${money(x.total)}</span></a>`).join('')}</div><p><a href="/shop-ops.html?tab=overview">Open repair and counter pickup queues →</a></p></div><div class="card"><h2>Recently Active Repairs</h2>${table(d.recent)}</div></div>`;bindRows()}
async function myWork(epoch=navigationEpoch){const d=await api('/api/my-work');if(epoch!==navigationEpoch)return;el('#view').innerHTML=`<div class="page-title"><div><h1>My Jobs</h1><p class="muted">Mobile-first queue for the shop floor.</p></div></div><div class="job-cards">${d.workOrders.map(w=>`<button class="job-card" data-card="${w.id}"><div><strong>WO ${esc(w.ref_number||w.id)}</strong> <span class="priority ${esc(w.priority||'normal')}">${esc(w.priority||'normal')}</span></div><h3>${esc(w.unit_label||[w.year,w.make,w.model].filter(Boolean).join(' ')||w.customer_name)}</h3><div class="muted">${esc(w.customer_name||'')} • ${esc(w.stage)}</div><div class="next-action">${esc(w.next_action||'Open job')}</div></button>`).join('')||'<div class="empty">No jobs assigned.</div>'}</div>`;document.querySelectorAll('[data-card]').forEach(x=>x.onclick=()=>detail(x.dataset.card))}
// Replacing a list filter must not add browser history entries for keystrokes.
function bindSearch(input,onChange,render,stage=null){
  const epoch=navigationEpoch;
  let timer,requestNumber=0;
  function filter(){
    const latest=++requestNumber,query=input.value,selectedStage=stage?.value||'';
    listSearches.set(routeIndex,query);
    if(stage)setRoute(workordersUrl(selectedStage),{replace:true});
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      if(epoch!==navigationEpoch)return;
      try{
        const data=await onChange(query,selectedStage);
        if(epoch===navigationEpoch&&latest===requestNumber)render(data);
      }catch(error){
        if(epoch===navigationEpoch&&latest===requestNumber)el('#filterFeedback').textContent=error.message;
      }
    },200);
  }
  input.oninput=filter;if(stage)stage.onchange=filter;
}
async function workorders(epoch,stage=''){
  const query=listSearches.get(routeIndex)||'';
  const fetchJobs=(q,stage)=>api('/api/work-orders?'+new URLSearchParams({q,stage}));
  const data=await fetchJobs(query,stage||'');
  if(epoch!==navigationEpoch)return;
  el('#view').innerHTML=`<div class="page-title"><div><h1>Work Orders</h1><p class="muted">Find a repair by work order, customer, phone, or vehicle.</p></div></div>
    <div class="toolbar"><input id="search" aria-label="Search jobs" placeholder="Search work order, customer, phone, unit"><select id="stage" aria-label="Filter by stage"><option value="">All stages</option>${stages.map(s=>`<option>${esc(s)}</option>`).join('')}</select></div>
    <p id="filterFeedback" role="status"></p><div class="card" id="list">${table(data.workOrders)}</div>`;
  el('#search').value=query;el('#stage').value=stage||'';bindRows();
  bindSearch(el('#search'),fetchJobs,result=>{
    el('#filterFeedback').textContent='';el('#list').innerHTML=table(result.workOrders);bindRows();
  },el('#stage'));
}
async function getEmployees(){if(!can('assign_job'))return[];try{return (await api('/api/staff?assignment=1')).users.filter(x=>x.active)}catch{return[]}}
async function compressImage(file){return new Promise((resolve,reject)=>{const img=new Image(),url=URL.createObjectURL(file);img.onload=()=>{try{const max=1800,scale=Math.min(1,max/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);resolve({filename:file.name.replace(/\.[^.]+$/,'.jpg'),mimeType:'image/jpeg',dataBase64:c.toDataURL('image/jpeg',.82)})}catch(e){reject(e)}};img.onerror=()=>reject(new Error('Could not read image'));img.src=url})}
async function uploadFiles(id,files,{scope='progress',caption='',customerVisible=true}={}){const ids=[];for(const file of [...files]){const x=await compressImage(file),r=await api(`/api/work-orders/${id}/media`,{method:'POST',body:JSON.stringify({...x,scope,caption,customerVisible})});ids.push(r.mediaId)}return ids}
function mediaGrid(media){return `<div class="photo-grid">${media.map(m=>`<figure><img src="/api/media/${m.id}" alt="${esc(m.caption||'Work photo')}"><figcaption>${esc(m.caption||m.scope)}${m.customer_visible?' • Customer visible':' • Internal'}</figcaption></figure>`).join('')||'<div class="empty">No photos yet.</div>'}</div>`}
function partsTable(parts,id){return `<div class="line-table"><table><thead><tr><th>Part</th><th>Need</th><th>Ordered</th><th>Received</th><th>Status</th><th>Vendor</th><th>Parts ETA</th></tr></thead><tbody>${parts.map(p=>`<tr><td><strong>${esc(p.item_ref||'')}</strong><div class="muted">${esc(p.description)}</div></td><td>${p.qty_needed}</td><td>${p.qty_ordered}</td><td>${p.qty_received}</td><td><span class="badge">${esc(p.status)}</span></td><td>${esc(p.preferred_vendor_name||'Not sourced')}</td><td>${esc(p.offers?.find(o=>o.vendor_id===p.preferred_vendor_id)?.eta_text||p.offers?.[0]?.eta_text||'Not available')}</td></tr>`).join('')||'<tr><td colspan="7" class="empty">No parts requested.</td></tr>'}</tbody></table></div>${can('parts')?`<button class="btn primary" id="buildCarts">Build / Update Supplier Carts</button>`:''}`}
async function detail(id,options={}){if(!options.skipGuard&&!canLeaveJob())return;const same=String(activeJobId)===String(id),tab=normalizeJobTab(options.tab??(same?jobWorkspace?.activeTab:'overview'));const parent=same?history.state?.otParent:returnPoint();clearJobWorkspace();const epoch=++navigationEpoch;activeJobId=Number(id);if(options.history!==false)setRoute(classicJobUrl(id,tab),{parent});el('#view').innerHTML='<div class="empty" role="status">Loading job…</div>';let d,employeesList,account,authorization;try{[d,employeesList,account,authorization]=await Promise.all([api(`/api/work-orders/${id}`),getEmployees(),financialAccess()?api(`/api/pos/work-orders/${id}/payments`).catch(()=>null):null,can('approval')?api(`/api/work-orders/${id}/authorizations`).catch(()=>null):null]);}catch(error){if(epoch===navigationEpoch)el('#view').innerHTML=`<section class="card"><h1>Unable to load job</h1><p>${esc(error.message)}</p><a class="btn" href="${classicPath()}?view=workorders">Back to jobs</a></section>`;return;}if(epoch!==navigationEpoch)return;const w=d.workOrder;current='workorders';navActive();if(w.assigned_user_id&&!employeesList.some(u=>Number(u.id)===Number(w.assigned_user_id)))employeesList.push({id:w.assigned_user_id,displayName:w.assigned_name||'Previous employee',role:'previous assignment'});const assignOptions=`<option value="">Unassigned</option>${employeesList.map(x=>`<option value="${x.id}" ${Number(w.assigned_user_id)===Number(x.id)?'selected':''}>${esc(x.displayName)} — ${esc(x.role)}</option>`).join('')}`;el('#view').innerHTML=`<div class="detail-title"><div><button class="btn" id="back">← Work Orders</button><h1>WO ${esc(w.ref_number||w.id)}</h1><div class="muted">${esc(w.customer_name)} • ${esc(w.unit_label||[w.year,w.make,w.model].filter(Boolean).join(' '))}</div></div><div class="actions">${can('updates')?'<button class="btn" id="customerLink">Customer Access</button>':''}${can('approval')?'<button class="btn primary" id="approval">Authorizations</button>':''}${can('ready')&&!['Picked Up','Closed'].includes(w.stage)?'<button class="btn" id="ready">Ready for Pickup</button>':''}</div></div><div class="split"><div class="card" data-job-section="overview"><h2>Workflow</h2><form id="edit"><div class="form-grid"><div class="field"><label>Stage</label><select name="stage" ${can('edit_job')?'':'disabled'}>${stages.filter(s=>!['Picked Up','Closed'].includes(s)||s===w.stage).map(s=>`<option ${s===w.stage?'selected':''} ${['Picked Up','Closed'].includes(s)?'disabled':''}>${esc(s)}</option>`).join('')}</select></div><div class="field"><label>Assigned employee</label><select name="assigned_user_id" ${can('assign_job')?'':'disabled'}>${assignOptions}</select></div><div class="field"><label>Priority</label><select name="priority" ${can('edit_job')?'':'disabled'}>${['normal','high','urgent'].map(x=>`<option ${x===w.priority?'selected':''}>${x}</option>`).join('')}</select></div><div class="field"><label>Next action due</label><input name="next_action_due" type="date" value="${esc((w.next_action_due||'').slice(0,10))}" ${can('edit_job')?'':'disabled'}></div></div><div class="field"><label>Next action</label><input name="next_action" value="${esc(w.next_action||'')}" ${can('edit_job')?'':'disabled'}></div><div class="field"><label>Complaint</label><textarea name="complaint" ${can('edit_job')?'':'disabled'}>${esc(w.complaint||'')}</textarea></div><div class="field"><label>Authorized Work</label><textarea name="authorized_work" ${can('edit_job')?'':'disabled'}>${esc(w.authorized_work||'')}</textarea></div>${can('edit_job')?'<button class="btn primary">Save Workflow</button>':''}</form></div><div class="card" data-job-section="overview"><h2>Job details</h2><dl class="job-context-facts"><div><dt>Opened</dt><dd>${esc(w.date_opened||'—')}</dd></div><div><dt>Promised</dt><dd>${esc(w.promised_date||'Not set')}</dd></div><div><dt>Source</dt><dd>${esc(w.source||'—')}</dd></div></dl><p class="muted">Last change: ${esc(w.time_modified||w.updated_at)}</p></div></div>
    ${can('updates')?`<div class="card section" data-job-section="work"><h2>Customer Update + Photos</h2><p class="muted">Technicians can photograph findings or progress from a phone. Customer-visible photos follow the job into the status page and can be attached to an approval.</p><form id="updateForm"><div class="form-grid"><div class="field"><label>Update title</label><input name="title" placeholder="Diagnosis complete"></div><div class="field"><label>Stage after update</label><select name="stage">${stages.filter(s=>!['Picked Up','Closed'].includes(s)||s===w.stage).map(s=>`<option ${s===w.stage?'selected':''} ${['Picked Up','Closed'].includes(s)?'disabled':''}>${esc(s)}</option>`).join('')}</select></div></div><div class="field"><label>Customer message</label><textarea name="body" placeholder="We completed testing and found…"></textarea></div><div class="field"><label>Photo caption</label><input name="caption" placeholder="Worn drive belt / damaged wear ring / progress photo"></div><div class="field"><label>Take or upload photos</label><input id="photos" type="file" accept="image/*" capture="environment" multiple></div><label class="check-row"><input type="checkbox" name="customerVisible" checked> Customer can see this update and its photos</label><label class="check-row"><input type="checkbox" name="notifyCustomer"> Notify customer now</label><button class="btn primary">Post Update</button></form></div>`:''}
    <div class="card section" data-job-section="work"><div class="section-head"><h2>Photos</h2></div>${mediaGrid(w.media)}</div>
    <div class="card section" data-job-section="history"><h2>Customer Timeline</h2><div class="timeline">${w.updates.map(u=>`<div class="timeline-item"><strong>${esc(u.title||u.stage||'Update')}</strong> <span class="badge">${u.customer_visible?'Customer':'Internal'}</span><div class="muted">${esc(u.author_name)} • ${esc(u.created_at)} • ${esc(u.stage||'')}</div><div>${esc(u.body||'')}</div></div>`).join('')||'<div class="empty">No progress updates yet.</div>'}</div></div>
    <div class="card section" data-job-section="parts"><h2>Parts Procurement</h2>${partsTable(w.parts,id)}</div>
    <div class="card section" data-job-section="estimate"><h2>POS Parts / Labor Lines</h2><div class="line-table">${w.lines.length?`<table><thead><tr><th>Type</th><th>Item</th><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>${w.lines.map(l=>`<tr><td>${esc(l.line_type||'')}</td><td>${esc(l.item_ref||'')}</td><td>${esc(l.description||'')}</td><td>${l.qty}</td><td>${money(l.amount)}</td></tr>`).join('')}</tbody></table>`:'<div class="empty">No lines imported</div>'}</div></div>
    <div class="grid two"><div class="card" data-job-section="work"><h2>Internal Notes</h2>${can('notes')?'<form id="note"><textarea name="body" aria-label="Internal note" placeholder="Internal note — not shown to customer"></textarea><button class="btn">Add Note</button></form>':''}<div class="timeline">${w.notes.map(n=>`<div class="timeline-item"><strong>${esc(n.author)}</strong> <span class="muted">${esc(n.created_at)}</span><div>${esc(n.body)}</div></div>`).join('')||'<div class="empty">No notes</div>'}</div></div><div class="card" data-job-section="history"><h2>Audit History</h2><div class="timeline">${w.audit.slice(0,30).map(a=>`<div class="timeline-item"><strong>${esc(a.action)}</strong><div class="muted">${esc(a.actor)} • ${esc(a.created_at)}</div></div>`).join('')}</div></div></div>`;
  await attachPOSActions(id,w);if(epoch!==navigationEpoch)return;if(financialAccess()){const payButton=document.createElement('button');payButton.className='btn primary';payButton.textContent='Payments / Deposits';el('.detail-title .actions').append(payButton);payButton.onclick=()=>jobTab('payments');}el('#back').textContent='← Back to '+returnLabel(me.user.role==='technician'?'my jobs':'work orders');
  if(can('edit_job')){captureEditRevision(el('#edit'),'work_orders',w);el('#edit').onsubmit=async e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.target));try{await api(`/api/work-orders/${id}`,{method:'PATCH',body:JSON.stringify(f)},{form:e.target});if(epoch!==navigationEpoch)return;savedForm(e.target);await detail(id)}catch(error){alert(error.message)}};}
  if(can('notes'))el('#note').onsubmit=async e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.target));await api(`/api/work-orders/${id}/notes`,{method:'POST',body:JSON.stringify(f)});if(epoch!==navigationEpoch)return;savedForm(e.target);await detail(id)};
  if(can('updates'))captureEditRevision(el('#updateForm'),'work_orders',w);
  if(can('updates'))el('#updateForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),files=el('#photos').files;const visible=f.get('customerVisible')==='on';const btn=e.target.querySelector('button');btn.disabled=true;btn.textContent='Posting…';try{const mediaIds=files.length?await uploadFiles(id,files,{scope:'progress',caption:f.get('caption'),customerVisible:visible}):[];const r=await api(`/api/work-orders/${id}/updates`,{method:'POST',body:JSON.stringify({title:f.get('title'),body:f.get('body'),stage:f.get('stage'),customerVisible:visible,notifyCustomer:f.get('notifyCustomer')==='on',mediaIds})},{form:e.target});if(epoch!==navigationEpoch)return;savedForm(e.target);await detail(id);showOperation('Progress saved. '+notificationOutcome(r.notification),r.portalUrl)}catch(x){alert(x.message);btn.disabled=false;btn.textContent='Post Update'}};
  if(can('approval'))el('#approval').onclick=()=>jobTab('estimate');
  if(can('ready')&&el('#ready'))el('#ready').onclick=async()=>{if(!confirm('Mark Ready and request pickup notification?'))return;try{const r=await api(`/api/work-orders/${id}/ready`,{method:'POST',body:'{}'},{record:w});if(epoch!==navigationEpoch)return;await detail(id);showOperation('Marked ready. '+notificationOutcome(r.notification),r.portalUrl)}catch(error){alert(error.message)}};
  if(can('updates'))el('#customerLink').onclick=()=>{if(jobTab('overview'))el('#customerAccessPanel')?.scrollIntoView({block:'center'});};
  if(can('parts')&&el('#buildCarts'))el('#buildCarts').onclick=async()=>{const r=await api(`/api/work-orders/${id}/parts/build-carts`,{method:'POST',body:'{}'});if(r.missing.length)alert(`${r.missing.length} part(s) still have no supplier match. They are flagged in Procurement.`);else alert('Supplier carts updated.');await detail(id)};
  if(can('approval')){const panel=document.createElement('section');panel.id='authorizationPanel';panel.dataset.jobSection='estimate';panel.className='card section';el('#view').append(panel);mountAuthorizations(panel,id,{media:w.media,description:w.authorized_work||w.complaint,revision:w.revision,onChanged:async()=>{if(epoch!==navigationEpoch)return;savedForm(panel.querySelector('[data-auth-request]'));const approvalMeaning=panel.querySelector('section > p');if(approvalMeaning)approvalMeaning.textContent='Authorization changed. Reload to review the current retained approval.';jobWorkspace?.stale('Authorization changed. Reload this job before editing its scope again.');const save=el('#edit button');if(save)save.disabled=true;const notice=document.createElement('p');notice.textContent='Authorization changed. Reload this work order before editing it again. ';const refresh=document.createElement('button');refresh.type='button';refresh.className='btn';refresh.textContent='Reload work order';refresh.onclick=()=>detail(id);notice.append(refresh);el('#edit').append(notice);}}).catch(error=>panel.textContent=error.message);}
  if(['owner','manager','service_writer','advisor','technician'].includes(me.user.role)){const panel=document.createElement('section');panel.id='customerAccessPanel';panel.dataset.jobSection='overview';panel.className='card section';el('#view').append(panel);mountCustomerAccessPanel(panel,id).catch(error=>panel.textContent=error.message);}
  if(!can('approval')){const note=document.createElement('p');note.dataset.jobSection='estimate';note.className='card';note.textContent='A service writer or manager can review retained customer authorizations.';el('#view').append(note);}
  jobWorkspace=mountJobWorkspace(el('#view'),{workOrder:w,totals:account?.totals,authorization,initialTab:tab,onTab:tab=>setRoute(classicJobUrl(id,tab),{parent:history.state?.otParent}),back:()=>returnToList(me.user.role==='technician'?'/?view=mywork':workordersUrl()),onPayments:container=>{if(!financialAccess()){container.innerHTML='<p class="card">A service writer or manager can review payments and documents for this job.</p>';return;}accountWorkspace=mountAccountWorkspace(container,{scope:'repair',id:Number(id),user:me.user,onChange:async()=>{if(epoch!==navigationEpoch)return;jobWorkspace?.stale('The account changed. Reload this job before editing its scope again.');const next=await api(`/api/pos/work-orders/${id}/payments`);if(epoch===navigationEpoch){jobWorkspace?.updateContext(next.totals,authorization);await pickupWorkspace?.refresh();}}});}});
  if(financialAccess()){const pickup=document.createElement('section');pickup.id='jobPickup';pickup.className='card section';el('#job-panel-payments').append(pickup);pickupWorkspace=mountRepairPickup(pickup,w,{request:api,isCurrent:()=>epoch===navigationEpoch,onSaved:async()=>{await detail(id);showOperation('Pickup recorded. Unit released from shop custody.');}});}
}
async function procurement(epoch=navigationEpoch){const d=await api('/api/procurement');if(epoch!==navigationEpoch)return;current='procurement';navActive();el('#view').innerHTML=`<div class="page-title"><div><h1>Parts Command Center</h1><p class="muted">Parts needed → source → threshold → verify → desktop queue → track / receive.</p></div><div class="actions"><button class="btn" id="refreshSuppliers">Check Suppliers</button><button class="btn" id="refreshOrders">Refresh Order Status</button><button class="btn primary" id="buildAll">Build All Carts</button><span class="badge big">Live ordering: ${d.liveVendorOrdering?'ENABLED':'SAFE / OFF'}</span></div></div><div class="grid vendor-grid">${d.vendors.map(v=>`<div class="card"><strong>${esc(v.name)}</strong><div class="muted">Threshold ${money(v.order_threshold)} • Manual verification required</div><div class="muted">${esc(v.integration_mode)}</div></div>`).join('')}</div><div class="card section"><h2>Missing Supplier Matches <span class="badge">${d.missing.length}</span></h2>${d.missing.length?`<div class="line-table"><table><thead><tr><th>WO</th><th>Part</th><th>Qty</th><th>Action</th></tr></thead><tbody>${d.missing.map(x=>`<tr><td>${esc(x.ref_number)}</td><td>${esc(x.item_ref||'')}<div class="muted">${esc(x.description)}</div></td><td>${x.qty_needed}</td><td><button class="btn" data-source="${x.id}">Add supplier offer</button></td></tr>`).join('')}</tbody></table></div>`:'<div class="success">Every active required part has a supplier offer or cart.</div>'}</div><div class="card section"><h2>Supplier Carts / Orders</h2>${d.carts.map(c=>`<div class="order-card"><div class="order-head"><div><strong>${esc(c.vendor_name)} — Cart #${c.id}</strong><div class="muted">${esc(c.status)} • Threshold ${money(c.threshold_snapshot)}</div></div><div><strong>${money(c.total)}</strong></div></div><div class="line-table"><table><tbody>${c.lines.map(l=>`<tr><td>WO ${esc(l.ref_number)}<div class="muted">${esc(l.unit_label||'')}</div></td><td>${esc(l.vendor_sku||'')}<div class="muted">Requested ${esc(l.requested_item_ref||'')}</div></td><td>${esc(l.description)}</td><td>x ${l.qty}</td><td>${money(l.unit_cost)}</td><td>ETA: ${esc(l.eta_text||c.eta_text||'Not provided')}</td></tr>`).join('')}</tbody></table></div><div class="actions">${c.portal_url?`<a class="btn" href="${esc(c.portal_url)}" target="_blank" rel="noopener">Open ${esc(c.vendor_code)} Portal</a>`:''}${can('submit_orders')&&c.status==='ready_to_submit'?`<button class="btn primary" data-review="${c.id}">Review / Queue Desktop</button>`:''}${can('parts')?`<button class="btn" data-orderstatus="${c.id}" data-current="${esc(c.status)}">Update Order Status</button>`:''}${['ordered','partially_shipped','shipped','backordered'].includes(c.status)?`<button class="btn" data-receive="${c.id}">Mark Received</button>`:''}</div>${c.order_reference||c.tracking_number||c.eta_text?`<div class="muted" style="margin-top:8px">Order: ${esc(c.order_reference||c.external_order_id||'—')} • Tracking: ${esc(c.tracking_number||'—')} • ETA: ${esc(c.eta_text||'—')}</div>`:''}</div>`).join('')||'<div class="empty">No procurement carts yet. Build carts from a work order.</div>'}</div>`;
  el('#buildAll').onclick=async()=>{const r=await api('/api/procurement/build-all',{method:'POST',body:'{}'});const missing=r.results.reduce((n,x)=>n+(x.missing?.length||0),0);alert(`Supplier carts rebuilt. ${missing} part requirement(s) still need a supplier match.`);await procurement(epoch)};
  el('#refreshSuppliers').onclick=async()=>{try{const r=await api('/api/procurement/refresh-suppliers',{method:'POST',body:'{}'});await procurement(epoch);if(epoch===navigationEpoch)showOperation(supplierOutcome(r.results))}catch(error){if(epoch===navigationEpoch)showOperation('Supplier lookup failed. '+error.message)}};
  el('#refreshOrders').onclick=async()=>{try{const r=await api('/api/procurement/refresh-status',{method:'POST',body:'{}'});await procurement(epoch);if(epoch===navigationEpoch)showOperation(r.status==='ok'?`Updated ${r.updated||0} order(s).`:r.status==='not_configured'?'Supplier status connector is not configured. Update tracking manually.':`Order refresh ${r.status||'unconfirmed'}. Review supplier tracking before retrying.`)}catch(error){if(epoch===navigationEpoch)showOperation('Order status refresh failed. '+error.message)}};
  document.querySelectorAll('[data-source]').forEach(b=>b.onclick=async()=>{const partId=b.dataset.source,vendor=d.vendors.find(v=>v.enabled);const vendorName=prompt('Vendor code: WSM, PU, TMS, or BRP',vendor?.code||'PU');if(!vendorName)return;const v=d.vendors.find(x=>x.code.toLowerCase()===vendorName.toLowerCase());if(!v)return alert('Vendor not found');const sku=prompt('Supplier SKU / part number','')||'',qty=prompt('Available quantity','1')||'0',cost=prompt('Your unit cost','0')||'0',eta=prompt('ETA / availability note','In stock')||'';await api(`/api/parts/${partId}/offers`,{method:'POST',body:JSON.stringify({vendorId:v.id,vendorSku:sku,availableQty:Number(qty),unitCost:Number(cost),eta})});await procurement(epoch)});
  document.querySelectorAll('[data-review]').forEach(x=>x.onclick=()=>reviewCart(x.dataset.review));
  document.querySelectorAll('[data-submit]').forEach(b=>b.onclick=async()=>{if(!confirm(b.dataset.wait==='true'?'This cart is below the supplier threshold. Force submission anyway?':'Submit this supplier cart now?'))return;const r=await api(`/api/procurement/carts/${b.dataset.submit}/submit`,{method:'POST',body:JSON.stringify({force:b.dataset.wait==='true'})});if(r.status==='manual_action_required')alert('Cart is ready, but live vendor ordering is not connected yet. The supplier portal and exact line list are preserved for manual checkout.');else alert(`Order status: ${r.status}`);await procurement(epoch)});
  document.querySelectorAll('[data-orderstatus]').forEach(b=>b.onclick=async()=>{const status=prompt('Status: ordered, backordered, partially_shipped, shipped, received, cancelled',b.dataset.current||'ordered');if(!status)return;const orderReference=prompt('Supplier order / confirmation number (optional)','')||'';const trackingNumber=prompt('Tracking number (optional)','')||'';const eta=prompt('ETA / status note (optional)','')||'';const reason=status==='cancelled'?(prompt('Supplier cancellation reason','')||''):'';await api(`/api/procurement/carts/${b.dataset.orderstatus}`,{method:'PATCH',body:JSON.stringify({status,order_reference:orderReference,tracking_number:trackingNumber,eta_text:eta,reason})});await procurement(epoch)});
  document.querySelectorAll('[data-receive]').forEach(b=>b.onclick=async()=>{if(!confirm('Mark all lines in this order received?'))return;await api(`/api/procurement/carts/${b.dataset.receive}`,{method:'PATCH',body:JSON.stringify({status:'received'})});await procurement(epoch)});
}
async function employees(epoch=navigationEpoch){const d=await api('/api/users');if(epoch!==navigationEpoch)return;current='employees';navActive();el('#view').innerHTML=`<div class="page-title"><div><h1>Employees & Access</h1><p class="muted">Each employee gets their own audit trail. ${me.employeeApp?'Employees sign in with their own password.':'Shop PIN or password access follows the configured sign-in policy.'}</p></div><button class="btn primary" id="addEmployee">Add Employee</button></div><div class="card"><div class="line-table"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Last login</th></tr></thead><tbody>${d.users.map(u=>`<tr><td><strong>${esc(u.displayName)}</strong></td><td>${esc(u.username)}</td><td>${esc(u.role)}</td><td>${u.active?'Active':'Disabled'}</td><td>${esc(u.lastLoginAt||'Never')}</td></tr>`).join('')}</tbody></table></div></div><div class="card section"><h2>Role design</h2><div class="role-grid"><div><strong>Technician</strong><p>Assigned jobs, workflow changes, notes, photos, customer updates.</p></div><div><strong>Service Writer</strong><p>Everything customer-facing, approvals, ready/pickup, parts prep.</p></div><div><strong>Parts</strong><p>Supplier sourcing, carts, ordering status, receiving.</p></div><div><strong>Manager / Owner</strong><p>Full dashboard, employee access and purchasing controls.</p></div></div></div>`;
  el('#addEmployee').onclick=()=>openEmployeeForm(epoch);
}
function openEmployeeForm(epoch){
  const add=el('#addEmployee');
  if(!add||el('#newStaffForm'))return;
  const min=me.employeeApp?12:8;
  const roles=[['technician','Technician'],['service_writer','Service writer'],['advisor','Service advisor'],['parts','Parts'],['manager','Manager'],['viewer','Read-only viewer']];
  if(me.user.role==='owner')roles.push(['owner','Owner']);
  add.closest('.page-title').insertAdjacentHTML('afterend',`<form id="newStaffForm" class="card section" aria-labelledby="newStaffTitle">
    <h2 id="newStaffTitle">New employee</h2>
    <div class="form-grid">
      <label class="field">Employee name<input name="displayName" required autocomplete="off"></label>
      <label class="field">Sign-in username<input name="username" required autocapitalize="none" spellcheck="false" autocomplete="off"></label>
      <label class="field">Shop role<select name="role">${roles.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label>
      <label class="field">Password (at least ${min} characters)<input name="password" type="password" minlength="${min}" required autocomplete="new-password"></label>
      ${me.employeeApp?'':'<label class="field">Shop PIN (optional, 4–8 digits)<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" autocomplete="new-password"></label>'}
    </div>
    <p data-staff-status role="status"></p>
    <div class="actions"><button type="submit" class="btn primary">Create employee</button><button type="button" class="btn" data-cancel-staff>Cancel</button></div>
  </form>`);
  const form=el('#newStaffForm'),cancel=form.querySelector('[data-cancel-staff]');
  if(!recordGuard)protectRecord();
  add.hidden=true;
  form.elements.displayName.focus();
  cancel.onclick=()=>{savedForm(form);form.reset();form.remove();add.hidden=false;add.focus();};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(form.dataset.saving)return;
    const values=Object.fromEntries(new FormData(form)),result=form.querySelector('[data-staff-status]');
    form.dataset.saving='true';
    form.querySelector('button[type=submit]').disabled=true;
    cancel.disabled=true;
    result.textContent='Saving employee…';
    try{
      await api('/api/users',{method:'POST',body:JSON.stringify(values)});
      if(epoch!==navigationEpoch||!form.isConnected)return;
      savedForm(form);form.reset();
      await employees(epoch);
      if(epoch===navigationEpoch){showOperation('Employee created.');el('#addEmployee')?.focus();}
    }catch(error){
      if(form.isConnected){result.setAttribute('role','alert');result.textContent=error.message;}
    }finally{
      if(form.isConnected){delete form.dataset.saving;form.querySelector('button[type=submit]').disabled=false;cancel.disabled=false;}
    }
  };
}

function showOperation(message,url){const notice=document.createElement('div');notice.className='operation-notice';notice.setAttribute('role','status');notice.textContent=message;if(url){const link=document.createElement('a');link.href=url;link.textContent=' Open customer status link';notice.append(link)}el('#view')?.prepend(notice)}
async function boot(){
  const r=await api('/api/me');me=r;
  if(!r.user)return renderLogin();
  const params=new URLSearchParams(location.search),id=positiveId(params.get('workOrderId'));
  if(r.employeeApp&&r.user.role==='technician'){location.replace('/employee.html'+(id?'?job='+id:'?view=jobs'));return;}
  stages=r.stages;perms=new Set(r.permissions||[]);shell();
  history.replaceState({...history.state,otRoute:routeIndex},'',location.href);
  await openLocation(params,{history:false,skipGuard:true});
}
boot().catch(()=>{
  const app=el('#app');
  if(app)app.innerHTML='<main class="login"><section class="login-card"><h1>Shop desk unavailable</h1><p>Keep the shop server running and refresh this page to reconnect.</p><a class="btn" href="/employee.html">Open employee workspace</a></section></main>';
});

// Owner Tracker POS desktop screens
function field(label,name,val='',type='text',attrs='') { const numeric=type==='number'?(name==='year'?'step="1" inputmode="numeric"':/qty|quantity/.test(name)?'step="0.001" inputmode="decimal"':'step="0.01" inputmode="decimal"'):'';return `<label class="field"><span>${esc(label)}</span><input name="${esc(name)}" type="${type}" ${numeric} ${attrs} value="${esc(val)}"></label>`; }
function submitForm(endpoint,method,then){return async e=>{e.preventDefault();try{const body=Object.fromEntries(new FormData(e.target));const epoch=navigationEpoch,result=await api(endpoint,{method,body:JSON.stringify(body)},{form:e.target});if(epoch!==navigationEpoch)return;savedForm(e.target);await then(result)}catch(err){alert(err.message)}};}
function addressForm(c={}){
 const inp=(label,key,value='',required=false)=>`<label class="field"><span>${label}</span><input name="${key}" value="${esc(value)}" ${required?'required':''} autocomplete="${key==='address_line1'?'address-line1':key==='address_line2'?'address-line2':key==='city'?'address-level2':key==='state'?'address-level1':key==='postal_code'?'postal-code':'off'}"></label>`;
 const same=Number(c.billing_same_as_service??1)!==0,required=!me?.employeeApp;
 return `<fieldset class="address-fieldset"><legend>Customer / mailing address${required?'':' (optional)'}</legend><div class="form-grid">${inp('Street address','address_line1',c.address_line1||c.address||'',required)}${inp('Apartment / Suite','address_line2',c.address_line2||'')}${inp('City','city',c.city||'',required)}${inp('State','state',c.state||(required?'AZ':''),required)}${inp('ZIP / Postal code','postal_code',c.postal_code||'',required)}</div></fieldset><label class="check-row"><input type="checkbox" name="billing_same_as_service" value="true" ${same?'checked':''}> Billing address same as customer address</label><fieldset class="address-fieldset billing-address" ${same?'hidden':''}><legend>Separate billing address</legend><div class="form-grid">${inp('Billing street','billing_address_line1',c.billing_address_line1||'')}${inp('Apartment / Suite','billing_address_line2',c.billing_address_line2||'')}${inp('Billing city','billing_city',c.billing_city||'')}${inp('Billing state','billing_state',c.billing_state||(required?'AZ':''))}${inp('Billing ZIP','billing_postal_code',c.billing_postal_code||'')}</div></fieldset>`;
}
function setupAddressForm(form){
 const toggle=form.elements.billing_same_as_service,area=form.querySelector('.billing-address');
 const sync=()=>{area.hidden=toggle.checked;for(const x of area.querySelectorAll('input'))x.required=!toggle.checked&&['billing_address_line1','billing_city','billing_state','billing_postal_code'].includes(x.name)};toggle.addEventListener('change',sync);sync();
}
function bindDirectorySave(form,endpoint,method,kind,after){
  const epoch=navigationEpoch,employee=me.employeeApp===true,keyed=employee&&method==='POST';
  const attempts=createRequestAttempts(),submit=form.querySelector('button:not([type=button])');
  const inputs=[...form.querySelectorAll('input,select,textarea')].map(input=>({input,disabled:input.disabled}));
  const feedback=document.createElement('div');feedback.dataset.recordFeedback='';feedback.setAttribute('role','status');form.append(feedback);
  const label=submit.textContent;
  let busy=false,confirmedSeparate=false,pending=null;
  const current=()=>epoch===navigationEpoch&&form.isConnected;
  const notice=(text,error=false)=>{
    feedback.setAttribute('role',error?'alert':'status');
    feedback.textContent=text;
  };
  function readFields(){
    const body=Object.fromEntries(new FormData(form));
    if(kind==='customer'){
      body.billing_same_as_service=form.elements.billing_same_as_service.checked;
      if(confirmedSeparate)body.allowDuplicate=true;
    }else if(employee){
      body.hours_unknown=Number(body.hours.trim()==='');
      body.mileage_unknown=Number(body.mileage.trim()==='');
      body.identity_unknown=Number(body.vin.trim()==='');
    }
    if(keyed)body.requestKey=attempts.payload('create',endpoint,body).idempotencyKey;
    return body;
  }
  async function showMatches(body){
    const query=new URLSearchParams({phone:body.phone,email:body.email||''});
    const {candidates}=await api('/api/employee/customer-matches?'+query);
    if(!current())return;
    notice('This phone or email matches an existing customer. Review the profiles before creating a separate record.',true);
    const links=document.createElement('div');links.className='actions';
    for(const candidate of candidates){
      const link=document.createElement('a');link.className='btn';link.href=customerUrl(candidate.id);
      link.dataset.matchCustomer=candidate.id;link.textContent=[candidate.name,candidate.phone,candidate.email].filter(Boolean).join(' · ');
      links.append(link);
    }
    const separate=document.createElement('button');separate.type='button';separate.className='btn';separate.dataset.separateCustomer='';
    separate.textContent='Create a separate customer';
    separate.onclick=()=>{confirmedSeparate=true;form.requestSubmit();};links.append(separate);feedback.append(links);
  }
  form.addEventListener('input',()=>{
    confirmedSeparate=false;
    if(feedback.querySelector('[data-separate-customer]'))notice('Details changed. Save to check this contact again.');
  });
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||!current())return;
    const body=pending||readFields();
    busy=true;submit.disabled=true;inputs.forEach(({input})=>input.disabled=true);
    notice('Saving…');
    let saved=false;
    try{
      const result=await api(endpoint,{method,body:JSON.stringify(body)},{form});
      if(!current())return;
      if(!Number.isSafeInteger(result[kind]?.id)||result[kind].id<1||
        (kind==='vehicle'&&Number(result.vehicle.customer_id)!==Number(body.customer_id)))throw Error('Missing saved record confirmation');
      saved=true;pending=null;savedForm(form);
      await after(result);
    }catch(error){
      if(!current())return;
      if(saved){notice('The record was saved. Reopen it from the directory to continue.',true);return;}
      const uncertain=!error.status||error.status===408||error.status>=500;
      pending=keyed&&uncertain?body:null;
      if(pending){
        form.dispatchEvent(new CustomEvent('workspace:restored',{bubbles:true}));
        notice('The save was not confirmed. Keep this page open and retry the original save to recover the record.',true);
      }
      else if(employee&&kind==='customer'&&method==='POST'&&error.status===409&&/possible duplicate customer/i.test(error.message)){
        try{await showMatches(body);}catch{if(current())notice('A possible duplicate was found. Use the directory search above to review the phone or email, then retry.',true);}
      }else if(kind==='vehicle'&&error.status===409&&/duplicate identifier/i.test(error.message)){
        notice('A vehicle may already use this VIN. Check the vehicle directory and confirm the VIN before saving again.',true);
      }else{
        notice(uncertain?'The save was not confirmed. Check the directory before trying again.':error.message,true);
      }
    }finally{
      busy=false;confirmedSeparate=false;
      if(current()){
        submit.disabled=saved;submit.textContent=pending?'Retry original save':label;
        inputs.forEach(({input,disabled})=>input.disabled=disabled||Boolean(pending)||saved);
      }
    }
  };
}
function submitCustomerForm(form,endpoint,method,then){
  setupAddressForm(form);bindDirectorySave(form,endpoint,method,'customer',then);
}
const customerUrl=id=>'/?view=customers&customerId='+Number(id);
function vehicleUrl(id,fromCustomer){
  const params=new URLSearchParams({view:'vehicles'});
  if(id)params.set('vehicleId',id);else params.set('new','1');
  if(fromCustomer)params.set('customerId',fromCustomer);
  return '/?'+params;
}
function customerFormFields(c={}){
  const required=me?.employeeApp?'required':'';
  return field('Name','name',c.name,'text',required)+field('Phone','phone',c.phone,required?'tel':'text',required)+field('Email','email',c.email,required?'email':'text')+addressForm(c)+
    `<label class="field">Notes<textarea name="notes">${esc(c.notes)}</textarea></label>`;
}
async function posCustomers(epoch=navigationEpoch){
  const query=listSearches.get(routeIndex)||'';
  const fetchCustomers=q=>api('/api/pos/customers?q='+encodeURIComponent(q));
  const data=await fetchCustomers(query);
  if(epoch!==navigationEpoch)return;
  el('#view').innerHTML=`<div class="page-title"><div><h1>Customers</h1><p class="muted">Search for an existing customer before adding a profile.</p></div></div>
    <section class="card"><h2>Customer Directory</h2><input id="customerSearch" aria-label="Search customers" placeholder="Search name, phone, email, city, ZIP" style="width:100%">
    <details class="section"><summary>Add Customer</summary><form id="customerCreate">${customerFormFields()}<button class="btn primary">Create Customer</button></form></details>
    <p id="filterFeedback" role="status"></p><div id="customerRows">${customerRows(data.customers)}</div></section>`;
  el('#customerSearch').value=query;
  submitCustomerForm(el('#customerCreate'),'/api/pos/customers','POST',r=>customerDetail(r.customer.id));
  protectRecord();
  bindSearch(el('#customerSearch'),fetchCustomers,result=>{
    el('#filterFeedback').textContent='';el('#customerRows').innerHTML=customerRows(result.customers);
  });
}
function customerRows(rows){
  return rows.map(c=>`<a class="directory-row" href="${customerUrl(c.id)}" data-customer="${c.id}"><strong>${esc(c.name)}</strong><span>${esc(c.phone)}</span><span>${esc(c.city||'')} ${esc(c.state||'')} ${esc(c.postal_code||'')} · ${c.vehicle_count||0} unit(s)</span></a>`).join('')||'<p>No matching customers.</p>';
}
function customerDetail(id,options={}){
  return renderRoute('customers',customerUrl(id),async epoch=>{
    const {customer:c}=await api('/api/pos/customers/'+id);
    if(epoch!==navigationEpoch)return;
    el('#view').innerHTML=`<button class="btn" id="backCustomers">← Back to ${esc(returnLabel('customers'))}</button>
      <div class="page-title"><div><h1>${esc(c.name)}</h1><p>${[c.phone,c.email].filter(Boolean).map(esc).join(' · ')||'Contact details have not been recorded.'}</p></div></div>
      <div class="grid two"><section class="card"><h2>Units / Vehicles</h2>
      ${c.vehicles.map(v=>`<a class="directory-row" data-unit="${v.id}" href="${vehicleUrl(v.id,c.id)}"><strong>${esc([v.year,v.make,v.model].filter(Boolean).join(' ')||v.category||'Vehicle')}</strong><span>${esc(v.vin||v.hin||'')}</span></a>`).join('')||'<p>No vehicles on this profile.</p>'}
      <div class="actions"><a class="btn" id="addUnit" href="${vehicleUrl(null,c.id)}">+ Add Vehicle</a>
      <a class="btn primary" id="customerNewWO" href="${repairIntakeUrl(c.id)}">+ Work Order</a></div></section>
      <section class="card"><h2>Work Order History</h2>
      ${c.legacy_customer_id?`<p><a class="btn" href="/legacy.html?customerId=${encodeURIComponent(c.legacy_customer_id)}">Previous POS receipts &amp; purchase history</a></p>`:''}
      ${c.workOrders.map(w=>`<a class="directory-row" data-job="${w.id}" href="${classicJobUrl(w.id)}">WO ${esc(w.ref_number||w.id)} · ${esc(w.stage)} · ${money(w.estimate_total)}</a>`).join('')||'<p>No work orders yet.</p>'}</section></div>
      <details class="card section"><summary>Edit customer contact details</summary>
      <form id="customerEdit">${customerFormFields(c)}<button class="btn primary">Save Changes</button></form></details>`;
    captureEditRevision(el('#customerEdit'),'customers',c);
    el('#backCustomers').onclick=()=>returnToList('/?view=customers');
    submitCustomerForm(el('#customerEdit'),'/api/pos/customers/'+id,'PATCH',()=>customerDetail(id,{history:false}));
    protectRecord();
  },{rememberParent:!options.replace,...options});
}
async function posVehicles(epoch=navigationEpoch){
  const data=await api('/api/pos/vehicles');
  if(epoch!==navigationEpoch)return;
  el('#view').innerHTML=`<div class="page-title"><h1>Vehicles &amp; Units</h1><a class="btn primary" id="newUnit" href="${vehicleUrl()}">+ Add Unit</a></div>
    <section class="card">${data.vehicles.map(v=>`<a class="directory-row" data-unit="${v.id}" href="${vehicleUrl(v.id)}"><strong>${esc([v.year,v.make,v.model].filter(Boolean).join(' ')||v.category||'Vehicle')}</strong><span>${esc(v.customer_name)}</span><span>${esc(v.vin||v.hin||'')}</span></a>`).join('')||'<p>No vehicles yet.</p>'}</section>`;
}
function vehicleEditor(id,customerId,options={}){
  return renderRoute('vehicles',vehicleUrl(id,customerId),async epoch=>{
    const [customers,result]=await Promise.all([api('/api/pos/customers'),id?api('/api/pos/vehicles/'+id):null]);
    const v=result?.vehicle||{},cs=customers.customers,selected=Number(id?v.customer_id:customerId||0);
    if(selected&&!cs.some(c=>Number(c.id)===selected)){
      const {customer}=await api('/api/pos/customers/'+selected);
      if(customer&&!customer.archived)cs.push(customer);
    }
    if(epoch!==navigationEpoch)return;
    const fromCustomer=customerId&&selected===Number(customerId);
    const parentUrl=fromCustomer?customerUrl(customerId):'/?view=vehicles';
    const choose=`<label class="field">Customer<select name="customer_id" required><option value="">Select customer</option>${cs.map(c=>`<option value="${c.id}" ${Number(c.id)===selected?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>`;
    el('#view').innerHTML=`<button class="btn" id="unitBack">← Back to ${esc(returnLabel(fromCustomer?'customer profile':'vehicles'))}</button>
      <section class="card section"><h1>${id?'Edit':'Add'} Vehicle / Unit</h1><form id="unitEdit"><div class="form-grid">${choose}${vehicleCategoryField(v.category)}${field('Year','year',v.year)}${field('Make','make',v.make)}${field('Model','model',v.model)}${field('VIN','vin',v.vin||v.hin)}${field('Hours','hours',v.hours_unknown?'':v.hours??'','number','min="0"')}${field('Mileage','mileage',v.mileage_unknown?'':v.mileage??'','number','min="0"')}${field('Color','color',v.color)}</div>
      <label class="field">Notes<textarea name="notes">${esc(v.notes)}</textarea></label><button class="btn primary">Save Unit</button></form></section>`;
    if(id)captureEditRevision(el('#unitEdit'),'vehicles',v);
    el('#unitBack').onclick=()=>returnToList(parentUrl);
    bindDirectorySave(el('#unitEdit'),id?'/api/pos/vehicles/'+id:'/api/pos/vehicles',id?'PATCH':'POST','vehicle',r=>{
      if(fromCustomer&&Number(r.vehicle.customer_id)===selected&&history.state?.otParent?.label==='customer profile')return returnToList(parentUrl);
      return customerDetail(r.vehicle.customer_id,{replace:true});
    });
    protectRecord();
  },{rememberParent:!options.replace,...options});
}
async function attachPOSActions(id,w){
  const checkinLink=document.createElement('a');checkinLink.className='btn';checkinLink.href='/vehicle-checkin.html?workOrderId='+Number(id);checkinLink.textContent='Phone check-in / photos';el('.detail-title .actions')?.append(checkinLink);
  const epoch=navigationEpoch,lineSection=el('[data-job-section=estimate]');
  if(financialAccess()&&w.source==='manual'){
    const btn=document.createElement('button');btn.id='editEstimate';btn.className='btn';btn.textContent='Edit estimate / add lines';lineSection.prepend(btn);btn.onclick=()=>editPOSJob(id,w);
    const editor=document.createElement('div');editor.id='jobLineEditor';lineSection.append(editor);
    lineSection.querySelectorAll('table tbody tr').forEach((row,index)=>{const line=w.lines[index];if(!line)return;const cell=document.createElement('td');
      const edit=document.createElement('button');edit.type='button';edit.className='btn';edit.textContent='Edit';edit.setAttribute('aria-label','Edit '+(line.description||line.item_ref||'sale line'));
      edit.onclick=()=>{if(!jobWorkspace.guard.canDiscard(editor))return;editor.innerHTML=`<form data-line-edit class="card section"><h3>Edit ${esc(line.description||line.item_ref||'sale line')}</h3><div class="form-grid">${field('Quantity','qty',line.qty,'number')}${field('Unit selling price','rate',line.rate,'number')}</div><button class="btn primary">Save line</button> <button class="btn" type="button" data-cancel-line>Cancel</button></form>`;const form=editor.querySelector('form');captureEditRevision(form,'work_order_lines',line);form.onsubmit=submitForm('/api/pos/lines/'+line.id,'PATCH',()=>detail(id));editor.querySelector('[data-cancel-line]').onclick=()=>{if(jobWorkspace.guard.canDiscard(editor))editor.replaceChildren();};form.elements.qty.focus();};
      const remove=document.createElement('button');remove.type='button';remove.className='btn';remove.textContent='Remove';remove.setAttribute('aria-label','Remove '+(line.description||line.item_ref||'sale line'));remove.onclick=async()=>{if(!confirm('Remove this uncommitted sale line?'))return;try{await api('/api/pos/lines/'+line.id,{method:'DELETE',body:'{}'},{record:line});if(epoch===navigationEpoch)await detail(id);}catch(error){alert(error.message)}};cell.append(edit,remove);row.append(cell);
    });
  }
  if(can('edit_job')){const partSection=el('[data-job-section=parts]');const block=document.createElement('div');block.innerHTML=`<form id="requestPart" class="inline-part"><h3>Request Part</h3><p class="muted">A request tracks the part needed; add a sale line when charging the customer.</p><label class="field">OEM / supplier part number<input name="item_ref"></label><label class="field">Part description<input name="description" required></label><label class="field">Quantity needed<input name="qty_needed" type="number" value="1" min="0.001" step="0.001" required></label><label class="field">Technician parts note<textarea name="notes"></textarea></label><button class="btn primary">Request Part</button></form>`;partSection.append(block);block.querySelector('form').onsubmit=submitForm(`/api/work-orders/${id}/parts`,'POST',()=>detail(id));}
}
async function editPOSJob(id,w){
 if(!jobWorkspace?.selectTab('estimate'))return;const epoch=navigationEpoch;const customers=(await api('/api/pos/customers')).customers;if(epoch!==navigationEpoch)return;
 const editor=el('#jobEstimateEditor');if(editor.querySelector('form')&&!jobWorkspace.guard.canDiscard(editor))return;editor.innerHTML=`<button class="btn" id="backJob">← WO ${esc(w.ref_number||id)}</button><section class="card"><h1>Edit Work Order</h1><form id="editJob"><div class="form-grid">${field('Work order number','ref_number',w.ref_number)}${w.lines?.length?`<label class="field">Total estimated $<input type="number" value="${esc(w.estimate_total)}" readonly><small>Calculated from itemized lines and tax.</small></label>`:field('Total estimated $','estimate_total',w.estimate_total,'number')}<div class="field"><span>Paid ${money(w.paid_total)} — calculated from payment records</span></div>${field('Promised date','promised_date',(w.promised_date||'').slice(0,10),'date')}<label class="field">Customer<select name="customer_id" id="editCustomer">${customers.map(c=>`<option value="${c.id}" ${c.id===w.customer_id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label><label class="field">Vehicle<select name="vehicle_id" id="editVehicle"></select></label></div><label class="field">Complaint<textarea name="complaint">${esc(w.complaint)}</textarea></label><label class="field">Authorized work<textarea name="authorized_work">${esc(w.authorized_work)}</textarea></label><button class="btn primary">Save Work Order</button></form></section><section class="card section"><h2>Add Part / Labor Sale Line</h2><p class="muted">Parts sold here create a purchasing requirement automatically.</p><label class="field">Verification test preset<select id="verificationPreset"><option value="">Choose a test to quote</option><option value="lake">Lake test — $325 (recommended)</option><option value="tank">Tank test — $195 (limited)</option></select></label><p id="verificationDisclosure" class="muted">Select a test to fill the service line below. Review and save the line, then obtain customer approval. Selecting alone does not add a charge.</p><form id="newLine"><div class="form-grid"><label class="field">Line type<select name="line_type"><option value="part">Part</option><option value="labor">Labor</option><option value="service">Service</option></select></label>${field('Part number','item_ref')}${field('Description','description')}${field('Quantity','qty','1','number')}${field('Unit selling price','rate','0','number')}${field('Our unit cost','cost','0','number')}</div><button class="btn primary">Add Sale Line</button></form></section>`;
 captureEditRevision(el('#editJob'),'work_orders',w);captureEditRevision(el('#newLine'),'work_orders',w);
 el('#verificationPreset').onchange=event=>{const choice=serviceTestOptions[event.target.value];if(!choice)return;const form=el('#newLine');form.elements.line_type.value='service';form.elements.item_ref.value='';form.elements.description.value=choice.label;form.elements.qty.value='1';form.elements.rate.value=(choice.priceCents/100).toFixed(2);form.elements.cost.value='0';el('#verificationDisclosure').textContent=choice.disclaimer+' Review this quote line and save explicitly; no fee has been added yet.';form.dispatchEvent(new Event('input',{bubbles:true}));};
 let unitEpoch=0;const populate=async()=>{const attempt=++unitEpoch,customer=el('#editCustomer').value,v=(await api('/api/pos/vehicles?customerId='+customer)).vehicles;if(epoch!==navigationEpoch||attempt!==unitEpoch)return;el('#editVehicle').innerHTML=v.map(x=>`<option value="${x.id}" ${Number(w.vehicle_id)===x.id?'selected':''}>${esc([x.year,x.make,x.model].join(' '))}</option>`).join('')};await populate();if(epoch!==navigationEpoch)return;savedForm(el('#editJob'));el('#editCustomer').onchange=populate;
 el('#backJob').onclick=()=>{if(jobWorkspace.guard.canDiscard(editor)){editor.replaceChildren();el('#editEstimate').focus();}};el('#editJob').onsubmit=submitForm('/api/pos/work-orders/'+id,'PATCH',()=>detail(id));el('#newLine').onsubmit=submitForm('/api/pos/work-orders/'+id+'/lines','POST',()=>detail(id));
}
function reviewCart(id,options={}){
  return renderRoute('procurement','/?view=procurement&cartId='+Number(id),epoch=>renderCart(id,epoch),{rememberParent:true,...options});
}
async function renderCart(id,epoch){
  const {carts}=await api('/api/procurement'),c=carts.find(x=>x.id===Number(id));if(epoch!==navigationEpoch)return;if(!c)throw Error('Cart not found. Open supplier carts to choose another.');
  const code=c.vendor_code;const lines=c.lines;
  if(c.status!=='ready_to_submit')throw Error('Cart must meet the supplier threshold and be ready before review.');
  el('#view').innerHTML=`<button class="btn" id="reviewBack">← Supplier Carts</button><section class="card"><h1>Review ${esc(c.vendor_name)} Cart #${id}</h1><p class="muted">Confirm the exact SKU, quantity, price and availability against your dealer catalog. If uncertain, do not check the line.</p><p><strong>${money(c.total)}</strong> total • ${money(c.threshold_snapshot)} minimum</p><form id="confirmCart">${lines.map(l=>`<div class="review-line"><label class="check-row"><input data-confirm="${l.id}" type="checkbox" required><strong>WO ${esc(l.ref_number)} — ${esc(l.vendor_sku)}</strong></label><div>Vehicle: ${esc(l.unit_label||'')} • Requested ${esc(l.requested_item_ref||'')}</div><div>${esc(l.description)} • Qty ${l.qty} • ${money(l.unit_cost)} each • Available ${l.available_qty}</div></div>`).join('')}<label class="field">Type <strong>ORDER ${esc(code)}</strong> to confirm<input name="confirmation" autocomplete="off" required></label><button class="btn primary">Queue Reviewed Cart on Desktop</button></form></section>`;
 const purchaseApproval=mountPurchaseApproval(el('#confirmCart'),{target:makePurchaseTarget('repair',c.vendor_id,c.id,lines),totalCents:Math.round(c.total*100),workOrderIds:[...new Set(lines.map(line=>line.work_order_id))]});el('#reviewBack').onclick=()=>returnToList('/?view=procurement');protectRecord();el('#confirmCart').onsubmit=async e=>{e.preventDefault();const vals=[...document.querySelectorAll('[data-confirm]')].map(x=>({id:Number(x.dataset.confirm),confirmed:x.checked,...(() => {const l=lines.find(l=>l.id===Number(x.dataset.confirm));return {vendor_sku:l.vendor_sku,qty:l.qty,unit_cost:l.unit_cost}})()}));try{const r=await api(`/api/procurement/carts/${id}/review`,{method:'POST',body:JSON.stringify({purchaseApprovalId:purchaseApproval(),confirmText:e.target.confirmation.value,lines:vals})});alert(`Queued on server: ${r.commandId}. No supplier order has been placed.`);if(epoch!==navigationEpoch)return;savedForm(e.target);returnToList('/?view=procurement')}catch(x){alert(x.message)}};
}

// Payments are recorded AFTER completing cash receipt, bank verification, or Dejavoo terminal approval.
// No card details are requested or stored. This UI never charges a terminal.
const paymentMethodName={cash:'Cash',card_dejavoo:'Card — Dejavoo',zelle:'Zelle'};
function paymentRows(items){return items.map(p=>`<tr><td>${esc(p.ref_number||p.work_order_id)}</td><td>${esc(p.customer_name||'')}</td><td>${esc(paymentMethodName[p.method]||p.method)}</td><td>${esc(p.direction)}</td><td>${money(p.amount_cents/100)}</td><td>${esc(p.voided_at?'voided':p.status)}</td><td>${esc(p.reference||'—')}</td></tr>`).join('')||'<tr><td colspan="7">No payments recorded</td></tr>'}
async function posPayments(epoch=navigationEpoch){
 const data=await api('/api/pos/payments');if(epoch!==navigationEpoch)return;current='payments';navActive();
 const {net,pending}=ledgerSummary(data.summary);
 el('#view').innerHTML=`<div class="page-title"><h1>Payment Ledger</h1></div><div class="card"><h2>Dejavoo + Cash + Zelle</h2><p class="muted">${me?.testMode?'TEST ledger only: use fictional cash/card/Zelle references. Do not charge a real terminal or send money while testing. No live payment is processed.':'This application records verified payments. Charge credit cards only through your current Dejavoo terminal. Zelle is not paid until verified in the receiving bank. No card numbers are collected.'}</p><div class="pipe-row"><strong>Confirmed net receipts</strong><strong>${money(net/100)}</strong></div><div class="pipe-row"><strong>Pending Zelle</strong><strong>${money(pending/100)}</strong></div><p class="muted">Not a bank settlement reconciliation or an accounting close. Sales tax is configured in POS Hardware & Tax (9.1% default); confirm applicable tax treatment before live use.</p></div><div class="card section"><h2>Transactions</h2><p class="muted">Most recent 1,000 entries. Totals above include all recorded entries.</p><div class="line-table"><table><thead><tr><th>WO</th><th>Customer</th><th>Method</th><th>Type</th><th>Amount</th><th>Status</th><th>External Reference</th></tr></thead><tbody>${paymentRows(data.payments)}</tbody></table></div></div>`;
}
async function workOrderPayments(id){if(String(activeJobId)===String(id)&&jobWorkspace)return jobTab('payments');return detail(id,{tab:'payments'});}

// V10 owner/service-writer hardware and settings controls. Never assume socket success means paper/drawer action completed.
async function posHardware(epoch=navigationEpoch){
 current='hardware';navActive();const [status,tax,orders]=await Promise.all([api('/api/pos/devices/status'),api('/api/pos/settings/tax'),api('/api/work-orders')]);if(epoch!==navigationEpoch)return;
 el('#view').innerHTML=`<div class="page-title"><div><h1>POS Hardware & Tax</h1><p class="muted">Epson receipt printer, optional cash drawer, and shop-configured tax calculation.</p></div></div><div class="grid two"><section class="card"><h2>Epson / Cash Drawer</h2><p>Printer: <strong>${status.printerConfigured?'Network address set (not tested)':'Not connected'}</strong> • ${esc(status.type)}</p><p class="muted">An Ethernet ESC/POS-compatible Epson TM and its specific RJ drawer cable are required. A socket write does not prove a receipt printed.</p><form id="printReceipt"><label class="field">Work order<select name="id" required>${orders.workOrders.map(w=>`<option value="${w.id}">WO ${esc(w.ref_number||w.id)} — ${esc(w.customer_name)}</option>`).join('')}</select></label><button class="btn primary" ${status.printerConfigured?'':'disabled'}>Print receipt</button></form><hr><button class="btn danger" id="openDrawer" ${status.printerConfigured?'':'disabled'}>Open cash drawer (confirm reason)</button><p id="hardwareResult" class="muted"></p></section><section class="card"><h2>Sales Tax</h2><form id="taxSettings"><label class="field">Default rate (%)<input name="ratePercent" type="number" min="0" max="25" step="0.01" value="${tax.ratePercent}" required></label><p class="muted">Currently configured at your accountant's requested ${tax.ratePercent}%. Parts and other merchandise taxable by default; separately stated labor exempt by default. Confirm tax classifications with accountant before live checkout.</p><button class="btn primary">Save future-job rate</button></form><p class="muted">Each work order retains its rate, so changing the shop default does not rewrite older invoices.</p></section></div>`;
 const result=el('#hardwareResult');el('#printReceipt').onsubmit=async e=>{e.preventDefault();try{const id=e.target.elements.id.value;const x=await api(`/api/pos/devices/receipt/${id}`,{method:'POST',body:'{}'});result.textContent=x.notice||'Receipt bytes transmitted.'}catch(err){result.textContent=err.message}};
 el('#openDrawer').onclick=async()=>{const reason=prompt('Reason for opening drawer (required):');if(!reason||reason.trim().length<5)return;try{const x=await api('/api/pos/devices/drawer/open',{method:'POST',body:JSON.stringify({confirm:true,reason})});result.textContent=x.notice||'Pulse sent.'}catch(err){result.textContent=err.message}};
 el('#taxSettings').onsubmit=async e=>{e.preventDefault();try{const x=await api('/api/pos/settings/tax',{method:'PATCH',body:JSON.stringify({ratePercent:Number(e.target.elements.ratePercent.value)})});alert(`New job default: ${x.ratePercent}%`)}catch(err){alert(err.message)}};
}


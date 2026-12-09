import {notificationOutcome,calendarOutcome} from './shared-ui.js';
import {postFinancialForm} from './finance-ui.js';
import {createUnsavedGuard} from './job-workspace.js';
const q=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=value=>(Number(value||0)/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
const status=value=>`<span class="status">${esc(String(value).replaceAll('_',' '))}</span>`;
const tabs = [
  ['purchasing','Purchasing & Advisors'], ['receiving','Barcode & Receiving'],
  ['communications','Customer Communications'], ['schedule','Schedule Changes'], ['connections','Connections']
];
const params = new URLSearchParams(location.search);
const tab = tabs.some(([id]) => id === params.get('tab')) ? params.get('tab') : 'purchasing';
let state, customers = [], user;
const editGuard = createUnsavedGuard(q('#content'));
window.addEventListener('beforeunload', event => {
  if (editGuard.dirty().some(form => form.id !== 'lookup')) { event.preventDefault(); event.returnValue = ''; }
});
function managementUrl(area, appointmentId) {
  const query = new URLSearchParams({tab:area});
  if (appointmentId) query.set('appointmentId', String(appointmentId));
  return '/shop-management.html?' + query;
}
const submissions=new WeakMap();
async function api(path,method='GET',body){const response=await fetch(path,{method,credentials:'same-origin',headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||`HTTP ${response.status}`);return data;}
function message(value,error=false){q('#message').textContent=value;q('#message').style.display='block';q('#message').classList.toggle('error',error);}
function form(id,url,payload,method='POST',success='Saved.'){
  const target=q(`#${id}`);if(!target)return;
  target.onsubmit=async event=>{event.preventDefault();if(target.dataset.busy)return;target.dataset.busy='true';const buttons=target.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);
    try{const data=payload(Object.fromEntries(new FormData(target)),target);if(method==='POST'){let marker=submissions.get(target);if(!marker){marker={};submissions.set(target,marker);}await postFinancialForm(marker,typeof url==='function'?url(data):url,data);submissions.delete(target);}else await api(url,method,data);target.reset();message(success);await load();}
    catch(error){message(error.message,true);}finally{delete target.dataset.busy;buttons.forEach(b=>b.disabled=false);}
  };
}
const options=(items,value,label,blank='Select…')=>`<option value="">${blank}</option>${items.map(item=>`<option value="${esc(value(item))}">${esc(label(item))}</option>`).join('')}`;
const customerOptions=()=>options(customers,c=>c.id,c=>`${c.name} · ${c.email||'no email'}`);
const workOptions=()=>options(state.workOrders,w=>w.id,w=>`${w.ref_number||w.id} · ${w.customer_name||''}`);
function render() {
  const available = tabs.filter(([id]) => id !== 'schedule' || user.role !== 'parts');
  const rail = q('#tabs');
  rail.innerHTML = available.map(([id,label]) => `<button type="button" class="btn ${tab === id ? 'active' : ''}" data-tab="${id}" ${tab === id ? 'aria-current="page"' : ''}>${label}</button>`).join('');
  const active = rail.querySelector('[aria-current="page"]');
  if (active && rail.scrollWidth > rail.clientWidth) rail.scrollLeft += active.getBoundingClientRect().left - rail.getBoundingClientRect().left;
  rail.onclick = event => {
    const button = event.target.closest('[data-tab]');
    if (button && (button.dataset.tab !== tab || params.has('appointmentId'))) location.assign(managementUrl(button.dataset.tab));
  };
  if (tab === 'schedule' && user.role === 'parts') {
    q('#content').innerHTML = '<section class="card"><h2>Schedule changes</h2><p>Front desk staff handle appointment changes.</p><a class="btn" href="/shop-ops.html?tab=schedule">View calendar</a></section>';
    return;
  }
  ({purchasing,receiving,communications,schedule,connections})[tab]();
}
function purchaseSummary(request){
  let target;try{target=JSON.parse(request.target_json||'null');}catch{}
  if(!target)return '<p class="notice">This older request has no exact cart details. Create a new request from the reviewed cart before queueing a purchase.</p>';
  if(!['repair','retail'].includes(target.kind))return `<div class="notice"><strong>${esc(request.context==='inventory_adjustment'?'Inventory adjustment':'Stock replenishment')}</strong><p>SKU ${esc(target.sku||target.itemSku||'not recorded')} · Quantity ${esc(target.quantity??target.quantityDelta??'not recorded')}</p><p>Approved value ${money(request.total_cents)}. Review the source reference and exact stock action before authorizing.</p></div>`;
  const vendor=state.vendors?.find(v=>Number(v.id)===Number(target.vendorId));
  const lines=Array.isArray(target.lines)?target.lines:[];
  return `<div class="notice"><strong>${esc(vendor?.name||`Supplier #${target.vendorId||'not recorded'}`)}</strong> · ${esc(target.kind==='retail'?'Retail parts':'Repair parts')} cart #${esc(target.cartId)}<div class="scroll"><table><thead><tr><th>Exact supplier SKU / part</th><th>Quantity</th><th>Unit cost</th><th>Line cost</th></tr></thead><tbody>${lines.map(line=>{
    const quantity=Number(line.quantity??line.qty),cost=Number(line.unitCostCents??(line.unitCost===undefined?NaN:Math.round(Number(line.unitCost)*100)));
    return `<tr><td><strong>${esc(line.sku||line.vendor_sku||'SKU missing')}</strong><br><small>${esc(line.description||'')}${line.workOrderId?` · WO #${Number(line.workOrderId)}`:''}${line.retailOrderId?` · Retail order #${Number(line.retailOrderId)}`:''}</small></td><td>${Number.isFinite(quantity)?quantity:'Not recorded'}</td><td>${Number.isFinite(cost)?money(cost):'Not recorded'}</td><td>${Number.isFinite(quantity)&&Number.isFinite(cost)?money(Math.round(quantity*cost)):'Not recorded'}</td></tr>`;
  }).join('')||'<tr><td colspan="4">No reviewed lines recorded.</td></tr>'}</tbody></table></div><p>Approve only after checking these exact supplier parts, quantities and dealer costs. A changed cart needs another approval.</p></div>`;
}
function purchasing(){
  const p=state.policy;
  q('#content').innerHTML=`<div class="notice">Approvals authorize a reviewed desktop manifest. They do not place a supplier order. High-value requests must be approved by a different active owner or manager.</div><div class="management-grid"><section class="card"><h2>Purchasing policy</h2><p>Advisor ceiling ${money(p.advisor_purchase_limit_cents)} · Parts ceiling ${money(p.parts_purchase_limit_cents)} · Independent approval from ${money(p.independent_approval_cents)}.</p>${state.permissions.manage?`<form id="policy"><label>Advisor limit ($)<input name="advisor" type="number" min="0" step="0.01" value="${p.advisor_purchase_limit_cents/100}" required></label><label>Parts limit ($)<input name="parts" type="number" min="0" step="0.01" value="${p.parts_purchase_limit_cents/100}" required></label><label>Independent approval from ($)<input name="independent" type="number" min="0.01" step="0.01" value="${p.independent_approval_cents/100}" required></label><button class="btn">Save policy</button></form>`:''}</section><section class="card"><h2>Advisor responsibility</h2><p class="muted">Advisor repair purchases require assignment to every work order in the manifest.</p>${state.permissions.manage?`<form id="advisor"><label>Work order<select name="workOrderId" required>${workOptions()}</select></label><label>Responsible advisor<select name="advisorId" required>${options(state.advisors,a=>a.id,a=>`${a.display_name||a.username} · ${a.role}`)}</select></label><button class="btn">Assign responsibility</button></form>`:''}<div class="scroll"><table><thead><tr><th>Work order</th><th>Advisor</th></tr></thead><tbody>${state.workOrders.map(w=>`<tr><td>${esc(w.ref_number||w.id)}<br><small>${esc(w.customer_name)}</small></td><td>${esc(w.advisor_name||'Unassigned')}</td></tr>`).join('')}</tbody></table></div></section><section class="card"><h2>Request independent approval</h2><p>Open a supplier cart in <a href="/?view=procurement">Parts Command Center</a> or <a href="/shop-ops.html?tab=carts">Retail Parts Carts</a>, review every line, then choose <strong>Request independent purchase approval</strong>. The request automatically retains the exact supplier, cart, parts, quantities and costs.</p><p class="muted">A different owner or manager reviews the human-readable request here. Use its approved request number when queueing the unchanged cart.</p></section><section class="card"><h2>Approval history</h2>${state.purchaseRequests.map(r=>`<div style="padding:12px 0;border-bottom:1px solid #2c3b4e"><strong>#${r.id} · ${money(r.total_cents)}</strong> ${status(r.status)}<p>${esc(r.requester_username)} · ${esc(r.context)} · WO ${esc(r.work_order_ids)}</p><p>${esc(r.reason)}</p>${purchaseSummary(r)}${r.approver_username?`<small>Decision by ${esc(r.approver_username)} · ${esc(r.decision_reason)}</small>`:''}${state.permissions.manage&&r.status==='pending'?`<div class="inline"><button class="btn" data-decision="approve" data-id="${r.id}">Approve</button><button class="btn" data-decision="reject" data-id="${r.id}">Reject</button></div>`:''}</div>`).join('')||'<p>No requests.</p>'}</section></div>`;
  form('policy','/api/management/policy',d=>({advisorPurchaseLimitCents:Math.round(Number(d.advisor)*100),partsPurchaseLimitCents:Math.round(Number(d.parts)*100),independentApprovalCents:Math.round(Number(d.independent)*100)}),'PATCH');
  form('advisor',d=>`/api/management/work-orders/${Number(d.workOrderId)}/advisor`,d=>({...d,advisorId:Number(d.advisorId)}));
  form('purchaseRequest','/api/management/purchase-requests',d=>({totalCents:Math.round(Number(d.total)*100),workOrderIds:d.workOrderIds.split(',').map(s=>s.trim()).filter(Boolean).map(Number),context:d.context,reason:d.reason,target:JSON.parse(d.target)}));
  q('#content').querySelectorAll('[data-decision]').forEach(button=>button.onclick=async()=>{const reason=prompt('Decision reason (the requester cannot approve their own request):');if(!reason)return;try{await api(`/api/management/purchase-requests/${button.dataset.id}/decision`,'POST',{decision:button.dataset.decision,reason});message('Decision recorded. Use the approved request ID when reviewing the matching manifest.');await load();}catch(error){message(error.message,true);}});
}
function receiving(){
  q('#content').innerHTML=`<div class="management-grid"><section class="card"><h2>Barcode / SKU lookup</h2><form id="lookup"><label>Scan barcode or enter SKU<input name="code" autocomplete="off" required autofocus></label><button class="btn">Look up stock</button></form><div id="lookupResult"></div><h3>Catalog</h3><div class="scroll"><table><thead><tr><th>SKU / barcode</th><th>Item / bin</th><th>On hand</th></tr></thead><tbody>${state.catalog.map(c=>`<tr><td>${esc(c.sku)}<br><small>${esc(c.barcode||'No barcode')}</small></td><td>${esc(c.description)}<br><small>${esc(c.bin_location)}</small></td><td>${c.on_hand}${c.on_hand<=c.reorder_level?' · low':''}</td></tr>`).join('')||'<tr><td colspan="3">No catalog items.</td></tr>'}</tbody></table></div></section><section class="card"><h2>Create catalog item</h2>${state.permissions.manage?`<form id="catalog"><label>SKU<input name="sku" required></label><label>Barcode<input name="barcode"></label><label>Description<input name="description" required></label><label>Bin location<input name="bin"></label><label>Reorder level<input name="reorderLevel" type="number" min="0" step="1" value="0" required></label><button class="btn">Create catalog item</button></form>`:'<p>Manager/owner permission required.</p>'}</section><section class="card"><h2>Record an existing supplier order</h2><p class="muted">This creates a receiving record, not a new supplier purchase.</p>${state.permissions.manage?`<form id="receivingOrder"><label>Supplier name<input name="supplierName" required></label><label>Supplier confirmation / PO reference<input name="supplierReference" minlength="3" required></label><label>SKU<select name="sku" required>${options(state.catalog,c=>c.sku,c=>`${c.sku} · ${c.description}`)}</select></label><label>Quantity ordered<input name="quantity" type="number" min="1" step="1" required></label><button class="btn">Record supplier order</button></form>`:'<p>Manager/owner permission required.</p>'}</section><section class="card"><h2>Partial receiving & supplier returns</h2><form id="receive"><label>Order line<select name="lineId" required>${options(state.receiving,l=>l.id,l=>`#${l.id} · ${l.supplier_reference} · ${l.sku} · received ${l.received_quantity}/${l.ordered_quantity}`)}</select></label><label>Operation<select name="operation"><option value="receive">Physically receive stock</option>${state.permissions.manage?'<option value="return">Return physical stock to supplier</option>':''}</select></label><label>Quantity<input name="quantity" type="number" min="1" step="1" required></label><label>Packing slip / supplier return reference<input name="reference" minlength="3" required></label><label>Reason (required for returns)<textarea name="reason"></textarea></label><button class="btn primary">Record stock movement</button></form><div class="scroll"><table><thead><tr><th>Supplier / SKU</th><th>Ordered</th><th>Received</th><th>Returned</th></tr></thead><tbody>${state.receiving.map(l=>`<tr><td>${esc(l.supplier_reference)}<br>${esc(l.sku)}</td><td>${l.ordered_quantity}</td><td>${l.received_quantity}</td><td>${l.returned_quantity}</td></tr>`).join('')}</tbody></table></div></section></div>`;
  form('catalog','/api/management/catalog',d=>({...d,reorderLevel:Number(d.reorderLevel)}));
  form('receivingOrder','/api/management/receiving-orders',d=>({supplierName:d.supplierName,supplierReference:d.supplierReference,lines:[{sku:d.sku,quantity:Number(d.quantity)}]}));
  form('receive',d=>`/api/management/receiving-lines/${Number(d.lineId)}`,d=>({...d,quantity:Number(d.quantity)}));
  q('#lookup').onsubmit=async event=>{event.preventDefault();try{const d=await api('/api/management/catalog/lookup?code='+encodeURIComponent(event.target.elements.code.value));q('#lookupResult').innerHTML=`<div class="notice"><strong>${esc(d.item.description)}</strong><p>SKU ${esc(d.item.sku)} · Bin ${esc(d.item.bin_location||'not set')} · ${d.item.on_hand} on hand</p></div>`;}catch(error){q('#lookupResult').textContent=error.message;}};
}
function communications(){
  q('#content').innerHTML=`<div class="notice">Service email permission and marketing permission are recorded separately. Queuing a message does not mean it was sent. Provider acceptance does not certify inbox delivery.</div><div class="management-grid"><section class="card"><h2>Record customer contact choices</h2><form id="consent"><label>Customer<select name="customerId" required>${customerOptions()}</select></label><label class="check-label"><input type="checkbox" name="serviceEmail"> Customer agrees to service-related emails</label><label class="check-label"><input type="checkbox" name="marketingEmail"> Customer separately opts in to marketing emails</label><label>Source / evidence of choice<input name="source" minlength="5" placeholder="Written intake form, date and employee" required></label><button class="btn">Record choices</button></form><div>${state.consent.map(c=>`<p><strong>${esc(c.customer_name)}</strong><br><small>Service ${c.service_email?'yes':'no'} · Marketing ${c.marketing_email?'yes':'no'} · ${esc(c.source)}</small></p>`).join('')}</div></section><section class="card"><h2>Prepare customer email / reminder</h2><form id="email"><label>Customer<select name="customerId" required>${customerOptions()}</select></label><label>Category<select name="category"><option value="service">Service update / reminder</option><option value="marketing">Marketing / retention</option></select></label><label>Subject<input name="subject" required></label><label>Message<textarea name="message" required rows="5"></textarea></label><label>Customer HTTPS link (optional)<input name="link" type="url" placeholder="https://…"></label><label>Scheduled send time in Phoenix (optional)<input name="sendAfter" type="datetime-local"></label><label class="check-label"><input type="checkbox" name="draft" checked> Save as draft only</label><button class="btn">Prepare message</button></form></section>${state.permissions.manage?`<section class="card full"><h2>Appointment reminders and due queue</h2><p class="muted">Prepare service reminder drafts for upcoming appointments that have recorded service-email consent. Drafts remain unsent until reviewed and queued.</p><form id="appointmentReminders" class="inline"><label>Upcoming hours<input name="hoursAhead" type="number" min="1" max="168" step="1" value="24" required></label><button class="btn">Generate appointment reminder drafts</button></form><p><button class="btn primary" id="processDue">Process due email queue</button></p><small>Processing attempts at most five due queued messages. Pending consent, missing provider configuration and unknown prior outcomes stay blocked.</small></section>`:''}<section class="card full"><h2>Delivery outbox</h2><div class="scroll"><table><thead><tr><th>Recipient / message</th><th>Status</th><th>Attempts</th><th>Action</th></tr></thead><tbody>${state.outbox.map(m=>`<tr><td>${esc(m.recipient)}<br><strong>${esc(m.subject)}</strong><br><small>${esc(m.category)} · ${esc(m.last_error)}</small></td><td>${status(m.status)}${m.next_attempt_at?`<br><small>Next ${esc(m.next_attempt_at)}</small>`:''}</td><td>${m.attempts}</td><td>${state.permissions.manage&&m.status==='draft'?`<button class="btn" data-queue="${m.id}">Queue draft</button>`:''}${state.permissions.manage&&['queued','waiting_provider','retry_wait','consent_required'].includes(m.status)?`<button class="btn" data-send="${m.id}">Attempt send</button>`:''}${state.permissions.manage&&['provider_failed','delivery_unknown','sending','retry_wait'].includes(m.status)?`<button class="btn" data-retry="${m.id}">Review retry</button>`:''}</td></tr>`).join('')||'<tr><td colspan="4">No messages prepared.</td></tr>'}</tbody></table></div></section></div>`;
  form('consent',d=>`/api/management/customers/${Number(d.customerId)}/consent`,(d,node)=>({serviceEmail:node.elements.serviceEmail.checked,marketingEmail:node.elements.marketingEmail.checked,source:d.source}));
  form('email','/api/management/messages',(d,node)=>({...d,customerId:Number(d.customerId),draft:node.elements.draft.checked,sendAfter:d.sendAfter?new Date(d.sendAfter+':00-07:00').toISOString():undefined}),'POST','Message prepared. Inspect its outbox status before sending.');
  if(q('#appointmentReminders'))q('#appointmentReminders').onsubmit=async event=>{event.preventDefault();const button=event.target.querySelector('button');button.disabled=true;try{const result=await api('/api/management/reminders/drafts','POST',{hoursAhead:Number(event.target.elements.hoursAhead.value)});const count=result.drafts?.length||0;message(`${count} appointment reminder draft result(s) prepared. No email was sent.`);await load();}catch(error){message(error.message,true);button.disabled=false;}};
  if(q('#processDue'))q('#processDue').onclick=async event=>{if(!confirm('Attempt to send up to five due queued customer emails through the configured shop provider? Drafts and uncertain prior attempts are excluded.'))return;event.target.disabled=true;try{const result=await api('/api/management/messages/process-due','POST',{confirmSend:true});const counts=(result.results||[]).reduce((all,row)=>{all[row.status]=(all[row.status]||0)+1;return all;},{});message(`${result.notice||'Queue processing completed.'} ${Object.entries(counts).map(([name,count])=>`${name.replaceAll('_',' ')}: ${count}`).join(' · ')||'No due messages.'}`);await load();}catch(error){message(error.message,true);event.target.disabled=false;}};
  q('#content').querySelectorAll('[data-queue]').forEach(button=>button.onclick=async()=>{if(!confirm('Queue this reviewed draft? Consent is checked again before any send attempt.'))return;try{await api(`/api/management/messages/${button.dataset.queue}/queue`,'POST',{confirmQueue:true});message('Draft queued; it has not been sent yet.');await load();}catch(error){message(error.message,true);}});
  q('#content').querySelectorAll('[data-send]').forEach(button=>button.onclick=async()=>{if(!confirm('Send this queued email through the configured shop provider? Check the customer and message first.'))return;button.disabled=true;try{const d=await api(`/api/management/messages/${button.dataset.send}/send`,'POST',{confirmSend:true});message(d.notice);await load();}catch(error){message(error.message,true);button.disabled=false;}});
  q('#content').querySelectorAll('[data-retry]').forEach(button=>button.onclick=async()=>{if(!confirm('Review the provider history first. A previous uncertain attempt may already have been accepted; retrying could send a duplicate. Continue?'))return;const reason=prompt('Reason for authorizing another attempt:');if(!reason)return;try{await api(`/api/management/messages/${button.dataset.retry}/retry`,'POST',{reason,acknowledgePossibleDuplicate:true});message('Retry queued; no email sent yet.');await load();}catch(error){message(error.message,true);}});
}
const localDate=iso=>new Date(new Date(iso).getTime()-7*3600000).toISOString().slice(0,16);
function schedule(){
  q('#content').innerHTML=`<div class="notice">Times below are Phoenix local time (UTC−7). Local rescheduling and cancellation are saved immediately. Google updates remain pending until a configured adapter confirms the remote change.</div><div class="management-grid"><section class="card"><h2>Change appointment</h2><form id="appointment"><label>Appointment<select name="id" required>${options(state.appointments,a=>a.id,a=>`${a.title} · ${localDate(a.starts_at).replace('T',' ')} Phoenix · ${a.status}`)}</select></label><label>Title<input name="title" required></label><label>Start in Phoenix<input type="datetime-local" name="startsAt" required></label><label>End in Phoenix<input type="datetime-local" name="endsAt" required></label><label>Action<select name="status"><option value="scheduled">Reschedule</option><option value="cancelled">Cancel appointment</option></select></label><label>Reason<textarea name="reason" minlength="5" required></textarea></label><button class="btn primary">Save schedule change</button></form></section><section class="card"><h2>Appointments</h2>${state.appointments.map(a=>`<div style="padding:10px 0;border-bottom:1px solid #2c3b4e"><strong>${esc(a.title)}</strong> ${status(a.status)} <a class="ops-link" href="${esc(managementUrl('schedule',a.id))}">Review appointment</a><p>${esc(localDate(a.starts_at).replace('T',' '))}–${esc(localDate(a.ends_at).slice(11))} Phoenix</p><small>Calendar: ${esc(a.sync_status||'local only')}</small>${a.google_event_id&&['update_pending','cancel_pending','error'].includes(a.sync_status)?`<p><button class="btn" data-sync-appt="${a.id}">Retry Google change</button></p>`:''}</div>`).join('')||'<p>No appointments to review. <a href="/shop-ops.html?tab=schedule">Open Calendar to schedule an appointment</a>.</p>'}</section></div>`;
  q('#content').querySelectorAll('[data-sync-appt]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{const result=await api(`/api/management/appointments/${button.dataset.syncAppt}/sync`,'POST',{confirmSync:true});message(`Calendar status: ${result.status||'provider accepted'}`);await load();}catch(error){message(error.message,true);button.disabled=false;}});
  if(state.permissions.manage){const section=document.createElement('section');section.className='card';section.innerHTML='<h2>Calendar differences needing review</h2><div id="calendarConflicts"><p>Loading recorded calendar conflicts…</p></div>';q('#content').append(section);loadCalendarConflicts();}
  const f = q('#appointment'), selected = f.elements.id;
  const appointment = state.appointments.find(row => String(row.id) === params.get('appointmentId'));
  if (appointment) {
    selected.value = String(appointment.id);
    f.elements.title.value = appointment.title;
    f.elements.startsAt.value = localDate(appointment.starts_at);
    f.elements.endsAt.value = localDate(appointment.ends_at);
    f.elements.status.value = appointment.status === 'cancelled' ? 'cancelled' : 'scheduled';
  } else if (params.has('appointmentId')) message('This appointment is unavailable. Choose an appointment to review.', true);
  for (const field of f.elements) {
    if (field !== selected) field.disabled = !appointment || appointment.status === 'cancelled';
  }
  if (appointment?.status === 'cancelled') {
    f.insertAdjacentHTML('afterend', '<p>This appointment was cancelled. <a href="/shop-ops.html?tab=schedule#bookAppointment">Schedule a new appointment</a>.</p>');
  }
  editGuard.markSaved(f);
  selected.onchange = () => {
    const target = selected.value;
    selected.value = appointment ? String(appointment.id) : '';
    location.assign(managementUrl('schedule', target));
  };
  f.onsubmit=async event=>{event.preventDefault();if(f.dataset.busy)return;const d=Object.fromEntries(new FormData(f)),a=state.appointments.find(a=>a.id===Number(d.id));if(!a)return;f.dataset.busy='true';try{const response=await api(`/api/management/appointments/${a.id}`,'PATCH',{title:d.title,startsAt:new Date(d.startsAt+':00-07:00').toISOString(),endsAt:new Date(d.endsAt+':00-07:00').toISOString(),status:d.status,reason:d.reason,expectedRevision:a.management_revision});message(`Saved locally. Calendar status: ${String(response.calendarSync||'local only').replaceAll('_',' ')}. ${notificationOutcome(response.notification)}`);await load();}catch(error){message(error.message,true);}finally{delete f.dataset.busy;}};
}
async function loadCalendarConflicts(){
  const container=q('#calendarConflicts');if(!container)return;
  const time=value=>{const parsed=Date.parse(value);return Number.isFinite(parsed)?new Date(parsed).toLocaleString('en-US',{timeZone:'America/Phoenix',dateStyle:'medium',timeStyle:'short'})+' Phoenix':value||'Not available';};
  try{
    const result=await api('/api/shop/google-calendar/conflicts');if(!container.isConnected)return;
    container.innerHTML=(result.conflicts||[]).map(conflict=>`<article style="padding:15px 0;border-bottom:1px solid #2c3b4e"><h3>Appointment #${Number(conflict.appointment_id)}</h3><p>${esc(conflict.reason)}</p><div class="management-grid"><div><strong>Owner Tracker</strong><p>${esc(conflict.local?.title||'Local record unavailable')}<br>${esc(time(conflict.local?.startsAt))}<br>${esc(time(conflict.local?.endsAt))}<br>${esc(conflict.local?.status||'')}</p></div><div><strong>Google Calendar</strong><p>${esc(conflict.remote?.title||'Remote event unavailable')}<br>${esc(time(conflict.remote?.startsAt))}<br>${esc(time(conflict.remote?.endsAt))}<br>${esc(conflict.remote?.status||'')}</p></div></div>${conflict.remote_etag?`<form data-calendar-resolution="${Number(conflict.id)}"><label>Resolution<select name="decision"><option value="apply_local">Apply the current Owner Tracker appointment to Google</option><option value="adopt_remote">Adopt the reviewed Google event in Owner Tracker</option></select></label><label>Reason<textarea name="reason" minlength="5" required></textarea></label><button class="btn">Resolve reviewed calendar difference</button></form>`:'<p class="notice">The provider version is unavailable. Reconnect or retry the calendar operation before resolving this difference.</p>'}</article>`).join('')||'<p>No recorded Google Calendar differences need review.</p>';
    container.querySelectorAll('[data-calendar-resolution]').forEach(form=>form.onsubmit=async event=>{event.preventDefault();const conflict=result.conflicts.find(item=>item.id===Number(form.dataset.calendarResolution));if(!conflict||!confirm('Apply this selected calendar resolution? Review both appointment versions and times above first.'))return;const button=form.querySelector('button');button.disabled=true;try{const response=await api(`/api/shop/schedule/${conflict.appointment_id}/google-conflict`,'POST',{confirm:true,decision:form.elements.decision.value,reason:form.elements.reason.value,expectedRemoteEtag:conflict.remote_etag});message(response.status==='conflict'?'The calendar changed again. Review the refreshed difference before trying again.':`Calendar review recorded: ${response.status||'provider response received'}`);await load();}catch(error){message(error.message,true);button.disabled=false;}});
  }catch(error){if(container.isConnected)container.textContent=error.message;}
}
function connections(){q('#content').innerHTML=`<div class="notice">These are application integration capabilities and setup states. Credentials present does not mean a provider or physical device has passed acceptance.</div><div class="management-grid">${state.integrations.map(i=>`<section class="card"><h2>${esc(i.label)}</h2>${status(i.state)}<p>${esc(i.action)}</p><small>Configuration ${i.configured?'present':'needed'} · credentials stay on the server</small></section>`).join('')}</div>`;}
async function load() {
  try {
    const me = await api('/api/me');
    if (!me.user) {
      q('#content').innerHTML = `<section class="card"><h2>Staff sign in</h2><a class="btn" href="${me.employeeApp ? '/employee.html' : '/?view=dashboard'}">Open employee sign in</a></section>`;
      return;
    }
    user = me.user;
    const [overview,directory,suppliers] = await Promise.all([
      api('/api/management/overview'), tab === 'communications' ? api('/api/pos/customers') : {customers:[]},
      tab === 'purchasing' ? api('/api/vendors') : {vendors:[]}
    ]);
    state = overview;
    state.vendors = suppliers.vendors;
    customers = directory.customers;
    const requestedId = params.get('appointmentId');
    if (tab === 'schedule' && /^[1-9]\d*$/.test(requestedId || '') && !state.appointments.some(row => String(row.id) === requestedId)) {
      const calendar = await api('/api/shop/schedule');
      const selected = calendar.appointments.find(row => String(row.id) === requestedId);
      if (selected) state.appointments.unshift(selected);
    }
    render();
  } catch (error) {
    q('#content').innerHTML = `<section class="card"><h2>Shop management unavailable</h2><p role="alert">${esc(error.message)}</p><button type="button" class="btn" id="retryManagement">Retry</button></section>`;
    q('#retryManagement').onclick = load;
  }
}
load();


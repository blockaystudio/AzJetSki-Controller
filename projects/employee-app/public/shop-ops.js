import {bindCustomerSearch} from './customer-search.js';
import {mountSchedulingCustomer} from './scheduling-customer.js';
import {dailyNavigation,calendarOutcome} from './shared-ui.js';
import {makePurchaseTarget,mountPurchaseApproval} from './purchase-target.js';
import {rememberEditRevisions,prepareRevisionRequest,captureEditRevision,editConflictMessage} from './edit-revisions-ui.js';
import {postFinancialForm} from './finance-ui.js';
import {mountAccountWorkspace} from './account-workspace.js';
import {createUnsavedGuard} from './job-workspace.js';
const root=document.querySelector('#ops');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n||0));
const moneyCents=n=>usd((Number(n)||0)/100);
// Shop calendar uses Phoenix wall-clock times year-round, even when owner is traveling.
const azTime=s=>new Date(s).toLocaleString('en-US',{timeZone:'America/Phoenix',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const phoenixInputToIso=s=>{if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s))throw Error('Choose an Arizona appointment date and time');return new Date(s+':00-07:00').toISOString()};
const api=async(u,method='GET',body,context={})=>{const options=prepareRevisionRequest(u,{method,headers:{'content-type':'application/json'},credentials:'same-origin',body:body?JSON.stringify(body):undefined},context);const response=await fetch(u,options);const data=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(Error(editConflictMessage(response,data)||data.error||`HTTP ${response.status}`),{status:response.status,data});return rememberEditRevisions(data)};
const params = new URLSearchParams(location.search);
const tabs = [
  ['overview','Shop Queues'], ['retail','Counter Sales'], ['schedule','Scheduling'],
  ['lot','In the Lot'], ['customers','Checked-In Customers'], ['stock','Inventory'],
  ['carts','Parts Carts'], ['risk','Purchase Exceptions'], ['readiness','Readiness']
];
const tab = tabs.some(([id]) => id === params.get('tab')) ? params.get('tab') : 'overview';
let user = null, employeeMode = false, testMode = false;
const canWorkDesk = () => ['owner','manager','service_writer','advisor'].includes(user?.role);
const canPurchase = () => ['owner','manager','advisor','parts'].includes(user?.role);
const isManager = () => ['owner','manager'].includes(user?.role);
function areaUrl(area, filters = {}) {
  const query = new URLSearchParams({tab:area, ...filters});
  return '/shop-ops.html?' + query;
}
function retailUrl(id) {
  const filters = {};
  const queue = params.get('queue');
  if (['ready','pending','active'].includes(queue)) filters.queue = queue;
  if (id) filters.retailId = String(id);
  return areaUrl('retail', filters);
}
const editGuard = createUnsavedGuard(root);
window.addEventListener('beforeunload', event => {
  const unsaved = editGuard.dirty().some(form => !['opsLogin','findInvoice','checkIn'].includes(form.id));
  if (unsaved) { event.preventDefault(); event.returnValue = ''; }
});
let retailAccount=null,retailDetailVersion=0;
function closeRetailAccount(){retailDetailVersion++;retailAccount?.destroy();retailAccount=null;}
const notify=msg=>{const el=document.createElement('div');el.className='ops-toast';el.setAttribute('role','status');el.textContent=msg;document.body.append(el);setTimeout(()=>el.remove(),9000)};
const err=fn=>async (...args)=>{try{await fn(...args)}catch(e){notify(e.message)}};
function shell(html) {
  closeRetailAccount();
  const available = tabs.filter(([id]) => id !== 'readiness' || isManager());
  root.innerHTML = `<header class="ops-header"><div class="ops-identity"><img class="ops-logo" src="/brand-logo.png" alt="AZ Jet Ski + Powersports"><div><h1>Shop Operations</h1><small>${esc(user.displayName || user.username)} · ${esc(user.role.replaceAll('_', ' '))}</small></div></div></header>
    ${dailyNavigation(user.role, tab === 'schedule' ? 'schedule' : ['stock','carts','risk'].includes(tab) ? 'parts' : '')}
    <nav class="ops-tabs" aria-label="Shop operations">${available.map(([id,label]) => `<button type="button" class="${tab === id ? 'active' : ''}" data-tab="${id}" ${tab === id ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>
    <main id="ops-main">${html}</main>`;
  const rail = root.querySelector('.ops-tabs');
  const active = rail.querySelector('[aria-current="page"]');
  if (active && rail.scrollWidth > rail.clientWidth) rail.scrollLeft += active.getBoundingClientRect().left - rail.getBoundingClientRect().left;
  rail.onclick = event => {
    const button = event.target.closest('[data-tab]');
    if (button && (button.dataset.tab !== tab || params.has('retailId') || params.has('cartId'))) location.assign(areaUrl(button.dataset.tab));
  };
}
function pickupAction(row) {
  if (!canWorkDesk()) return '';
  if (employeeMode && row.work_order_id) {
    return `<a class="ops-button ops-secondary" href="/employee.html?job=${Number(row.work_order_id)}#job-pickup">Review pickup</a>`;
  }
  return `<button class="ops-button" data-out="${Number(row.vehicle_id)}">Check Out</button>`;
}
function lotActions(row) {
  const checkin = row.work_order_id && canWorkDesk()
    ? `<a class="ops-button ops-secondary" href="/vehicle-checkin.html?workOrderId=${Number(row.work_order_id)}">Check-in record / photos</a>` : '';
  return checkin + pickupAction(row);
}
function item(row,buttons=''){return `<div class="ops-row"><div><strong>${esc(row.customer_name||row.name||'')}</strong><div>${esc([row.year,row.make,row.model].filter(Boolean).join(' '))} ${row.ref_number?'· WO '+esc(row.ref_number):''}</div><small>${esc(row.lot_location||'')} ${row.keys_tag?'· Key '+esc(row.keys_tag):''}</small></div><div><div class="ops-label">${esc(row.stage||row.status||'In lot')}</div><div class="ops-actions" style="margin-top:10px">${buttons}</div></div></div>`}
async function overview(){const d=await api('/api/shop/queues');shell(`<div class="ops-metrics"><div class="ops-card"><div class="ops-muted">Ready & Paid</div><div class="ops-count">${d.readyForPickup.length}</div></div><div class="ops-card"><div class="ops-muted">Payment Pending</div><div class="ops-count">${d.paymentPending.length}</div></div><div class="ops-card"><div class="ops-muted">Vehicles In Lot</div><div class="ops-count">${d.inLot.length}</div></div><div class="ops-card"><div class="ops-muted">Checked-In Customers</div><div class="ops-count">${d.checkedInCustomers.length}</div></div></div><div class="ops-grid"><section class="ops-card"><h2>Ready for Pickup · Paid</h2><p class="ops-muted">Completed, zero remaining balance, and physically on site.</p>${d.readyForPickup.map(r=>item(r,pickupAction(r))).join('')||empty('No paid vehicles awaiting pickup')}</section><section class="ops-card"><h2>Payment / Refund Pending</h2><p class="ops-muted">Ready for pickup, but payment or a customer refund remains unsettled.</p>${d.paymentPending.map(r=>item(r,`<strong class="ops-warning">${Number(r.refundDue)>0?`${usd(r.refundDue)} refund owed`:`${usd(r.balance)} due`}</strong> <a class="ops-link" href="/billing.html?workOrderId=${r.work_order_id}">Review Payment / Refund</a>`)).join('')||empty('No ready vehicles with unpaid balances')}</section></div><div class="ops-grid"><section class="ops-card"><h2>Retail Parts · Paid & Waiting Pickup</h2>${d.retailReadyForPickup.map(r=>`<div class="ops-row"><div><strong>${esc(r.customer_name)}</strong><div><a class="ops-link" href="${esc(retailUrl(r.id))}">${esc(r.invoice_number)}</a></div></div><span class="ops-success">Paid</span></div>`).join('')||empty('No retail pickups ready')}</section><section class="ops-card"><h2>Retail Parts · Payment / Refund Pending</h2>${d.retailPaymentPending.map(r=>`<div class="ops-row"><div><strong>${esc(r.customer_name)}</strong><div><a class="ops-link" href="${esc(retailUrl(r.id))}">${esc(r.invoice_number)}</a></div></div><span class="ops-warning">${Number(r.payment.refundDue)>0?`${moneyCents(r.payment.refundDue)} refund owed`:`${moneyCents(r.payment.due)} due`}</span></div>`).join('')||empty('No retail pickups awaiting payment')}</section></div><section class="ops-card"><h2>Vehicles in Shop</h2><p>All physically checked-in units, including jobs not yet finished.</p><button class="ops-button ops-secondary" data-goto="lot">Open Lot View</button></section>`); bindOut();root.querySelector('[data-goto]').onclick=()=>location.assign(areaUrl('lot'))}
const empty=t=>`<div class="ops-empty">${esc(t)}</div>`;
function retailFulfillmentPanel(order){
  const canFulfill=['owner','manager','advisor','parts'].includes(user.role),active=!['cancelled','picked_up'].includes(order.status)&&!order.invoice_voided_at;
  const accountSettled=Number(order.paymentTotals?.due)===0&&Number(order.paymentTotals?.refundDue)===0;
  return `<section class="ops-card"><h2>Supplier & Pickup Status</h2><p class="ops-muted">Record supplier confirmations and count arriving parts here. Each receipt sets the counted quantity aside for this customer.</p>
    ${order.lines.map(line=>{
      const f=line.fulfillment,remaining=Number(f?.remainingQuantity),fulfilled=!!f&&!f.requiresReconciliation&&remaining===0;
      const canReceive=canFulfill&&active&&line.vendor_id&&f&&!f.requiresReconciliation&&remaining>0&&['ordered','backordered','shipped','partially_received'].includes(line.status);
      const statuses=canFulfill&&active?({queued:['ordered','backordered'],ordered:['shipped','backordered'],backordered:['ordered'],partially_received:['shipped','backordered']})[line.status]||[]:[];
      const pickupBlocked=!fulfilled||line.status!=='received'?'Receive or issue every unit on this line before pickup.':!accountSettled?'Settle the account balance and any refund before pickup.':!canFulfill?'An owner, manager, advisor or parts employee can confirm pickup.':'';
      return `<section class="retail-fulfillment-line" data-retail-line="${line.id}" aria-labelledby="retail-line-title-${line.id}"><div class="ops-row"><div><h3 id="retail-line-title-${line.id}">${esc(line.description)}</h3><div>${esc(f?.sku||line.requested_sku||line.vendor_sku)} · ${esc(line.vendor_name||'On-hand stock')}</div><p class="ops-muted">${esc(line.status.replaceAll('_',' '))} · ${esc(line.eta_text||'ETA unknown')}</p></div><div class="ops-actions">${statuses.map(status=>`<button class="ops-button ops-secondary" data-line="${line.id}" data-status="${status}">Record ${status.replaceAll('_',' ')}</button>`).join('')}</div></div>
      <div class="retail-fulfillment-progress" data-retail-fulfillment="${line.id}">${f?`<strong>${line.vendor_id?`${Number(f.receivedQuantity)} of ${Number(f.orderedQuantity)} received`:`${Number(f.fulfilledQuantity)} of ${Number(f.orderedQuantity)} issued from stock`}</strong><span>${Number(f.fulfilledQuantity)} set aside for this invoice · ${remaining} remaining</span>`:'<span>Receiving quantities unavailable. Refresh this order before fulfillment.</span>'}</div>
      ${f?.requiresReconciliation?'<p class="ops-warning">Earlier receiving or stock records need reconciliation before more parts can be received or released. Ask a manager to review the original invoice and inventory history.</p>':''}
      ${canReceive?`<form data-retail-receive="${line.id}" class="retail-receive-form"><h4>Receive arriving parts</h4><input type="hidden" name="sku" value="${esc(f.sku)}"><div class="ops-grid"><label class="ops-field">Quantity received now<input class="ops-input" type="number" name="quantity" min="1" max="${remaining}" step="1" inputmode="numeric" required></label><label class="ops-field">Packing slip / allocation reference<input class="ops-input" name="supplierReference" maxlength="180" required></label></div><p class="ops-muted">Use the shipment reference for this invoice. Add a line or allocation number when the packing slip repeats this SKU.</p><label class="check-row"><input type="checkbox" name="counted" required> I counted these parts and set them aside for this customer.</label><button class="ops-button">Record received quantity</button><p role="status" data-retail-receive-result></p></form>`:''}
      ${line.status==='picked_up'?'<p class="ops-success">Picked up by customer.</p>':active?`<div class="retail-pickup-action">${canFulfill?`<button class="ops-button ops-secondary" data-line="${line.id}" data-status="picked_up" ${fulfilled&&line.status==='received'&&accountSettled?'':'disabled'}>Confirm pickup</button>`:''}${pickupBlocked?`<p class="ops-muted">${esc(pickupBlocked)}</p>`:''}</div>`:''}</section>`;
    }).join('')}</section>`;
}
async function lot() {
  const [queues, jobs] = await Promise.all([api('/api/shop/queues'), canWorkDesk() ? api('/api/work-orders') : {workOrders:[]}]);
  const checkin = canWorkDesk() ? `<section class="ops-card"><h2>Vehicle check-in</h2>
    <form id="checkIn"><label class="ops-field">Repair ticket<select class="ops-select" name="workOrderId" required><option value="">Select the customer’s repair</option>
    ${jobs.workOrders.filter(w => !['Closed','Picked Up','Declined'].includes(w.stage)).map(w => `<option value="${Number(w.id)}">WO ${esc(w.ref_number || w.id)} · ${esc(w.customer_name)} · ${esc(w.unit_label)}</option>`).join('')}</select></label>
    <button class="ops-button">Open phone check-in</button></form><p><a class="ops-link" href="/calendar-arrivals.html">Prepare scheduled arrivals</a></p>
    <p><a class="ops-link" href="${employeeMode ? '/employee.html?view=intake' : '/intake.html'}">Start a new intake</a></p></section>` : '';
  shell(`<div class="ops-grid"><section class="ops-card"><h2>Lot Inventory · ${queues.inLot.length}</h2>
    <label class="ops-field">Search on-lot machines<input id="filterLot" type="search" class="ops-input" placeholder="Owner, vehicle, VIN or location"></label><div id="lotList"></div></section>${checkin}</div>`);
  const search = root.querySelector('#filterLot');
  const renderList = () => {
    const term = search.value.trim().toLowerCase();
    const rows = queues.inLot.filter(row => [row.customer_name,row.make,row.model,row.vin,row.hin,row.lot_location].some(value => String(value || '').toLowerCase().includes(term)));
    root.querySelector('#lotList').innerHTML = rows.map(row => item(row, lotActions(row))).join('') || empty(term ? 'No matching vehicles' : 'No checked-in vehicles');
    bindOut();
  };
  search.oninput = renderList;
  renderList();
  const form = root.querySelector('#checkIn');
  if (form) form.onsubmit = event => {
    event.preventDefault();
    location.assign('/vehicle-checkin.html?workOrderId=' + Number(form.elements.workOrderId.value));
  };
}
function bindOut(){root.querySelectorAll('[data-out]').forEach(btn=>btn.onclick=err(async()=>{if(!confirm('Release this vehicle? Balance must be zero and repair Ready.'))return;await api(`/api/shop/vehicles/${btn.dataset.out}/check-out`,'POST',{});notify('Unit checked out and removed from lot');render()}))}
async function customers() {
  const {checkedInCustomers} = await api('/api/shop/queues');
  shell(`<section class="ops-card"><h2>Currently Checked-In Customers · ${checkedInCustomers.length}</h2>
    <label class="ops-field">Search by customer or phone<input class="ops-input" id="searchChecked" type="search"></label>
    <div id="checkedList"></div></section>`);
  const search = root.querySelector('#searchChecked');
  const renderList = () => {
    const term = search.value.trim().toLowerCase();
    const rows = checkedInCustomers.filter(customer => [customer.name,customer.phone].some(value => String(value || '').toLowerCase().includes(term)));
    root.querySelector('#checkedList').innerHTML = rows.map(c => `<div class="ops-row"><div><strong>${esc(c.name)}</strong><div class="ops-muted">${esc(c.phone)} · ${c.vehicleCount} on-site vehicle(s)</div></div><a class="ops-button ops-secondary" href="/?view=customers&amp;customerId=${Number(c.id)}">Open customer</a></div>`).join('') || empty(term ? 'No matching customers' : 'No customers currently checked in');
  };
  search.oninput = renderList;
  renderList();
}
async function retail() {
  if (params.has('retailId')) {
    shell(`<p><a class="ops-link" data-counter-list href="${esc(retailUrl())}">← Counter sales</a></p><div id="retailDetail"></div>`);
    const id = params.get('retailId');
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      root.querySelector('#retailDetail').innerHTML = empty('This counter sale reference is invalid. Choose a sale from the list.');
      return;
    }
    await retailDetail(Number(id));
    return;
  }
  const queue = params.get('queue');
  const [res, cs, queues] = await Promise.all([
    api('/api/shop/retail-orders'), canWorkDesk() ? api('/api/pos/customers') : {customers:[]},
    ['ready','pending'].includes(queue) ? api('/api/shop/queues') : null
  ]);
  const queueIds = queues && (queue === 'ready' ? queues.retailReadyForPickup : queues.retailPaymentPending).map(order => order.id);
  const orders = res.orders.filter(order => queueIds ? queueIds.includes(order.id) : queue !== 'active' || !['picked_up','cancelled'].includes(order.status));
  const newSale = canWorkDesk() ? `<section class="ops-card"><h2>New Counter Sale</h2>
    <label class="ops-field">Find customer by name, phone or email<input class="ops-input" id="retailCustomerSearch" type="search"></label>
    <form id="newRetail"><label class="ops-field">Customer<select class="ops-select" name="customerId" required><option value="">Select existing customer…</option>${cs.customers.map(c => `<option value="${Number(c.id)}">${esc(c.name)} · ${esc(c.phone)}</option>`).join('')}</select></label>
    <label class="ops-field">Request notes<textarea class="ops-textarea" name="notes" placeholder="Customer called about a replacement impeller"></textarea></label>
    <button class="ops-button">Create Counter Sale</button><p data-sale-result role="status"></p></form>
    <a class="ops-link" href="/?view=customers">Open customer directory</a></section>` : '';
  shell(`<div class="ops-grid">${newSale}<section class="ops-card"><h2>Counter Sales &amp; Special Orders</h2>
    ${queueIds || queue === 'active' ? `<p><a class="ops-link" href="${esc(areaUrl('retail'))}">View all counter sales</a></p>` : ''}
    ${orders.map(order => `<div class="ops-row"><div><strong>${esc(order.invoice_number)}</strong><div>${esc(order.customer_name)} · ${moneyCents(order.total_cents)} · ${esc(order.status)}</div><small>${order.lines.length} part(s)</small></div>
      <a class="ops-button ops-secondary" data-retail="${Number(order.id)}" aria-label="Open ${esc(order.invoice_number)}" href="${esc(retailUrl(order.id))}">Open</a></div>`).join('') || empty(queueIds || queue === 'active' ? 'No sales in this queue' : 'No counter sales yet')}</section></div>`);
  if (!canWorkDesk()) return;
  const form = root.querySelector('#newRetail');
  const search = root.querySelector('#retailCustomerSearch');
  bindCustomerSearch(search, form.elements.customerId, api);
  if (params.has('new')) search.focus({preventScroll:true});
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = form.querySelector('button'), result = form.querySelector('[data-sale-result]');
    if (submit.disabled) return;
    submit.disabled = true;
    result.textContent = 'Creating counter sale…';
    try {
      const saved = await api('/api/shop/retail-orders', 'POST', Object.fromEntries(new FormData(form)));
      editGuard.markSaved(form);
      location.assign(retailUrl(saved.order.id));
    } catch (error) {
      result.textContent = error.message + ' Check the counter sale list before retrying.';
      submit.disabled = false;
    }
  };
}
async function retailDetail(id){closeRetailAccount();const version=retailDetailVersion,wrap=root.querySelector('#retailDetail');if(!wrap)return;wrap.innerHTML='<div class="ops-card" role="status">Loading counter sale…</div>';let loaded;try{loaded=await Promise.all([api(`/api/shop/retail-orders/${id}`),api('/api/vendors')]);}catch(error){if(version===retailDetailVersion&&wrap.isConnected){wrap.innerHTML=`<section class="ops-card"><h2>Unable to load this counter sale</h2><p>${esc(error.message)}</p><button class="ops-button ops-secondary" data-retail-retry>Refresh counter sale</button></section>`;wrap.querySelector('[data-retail-retry]').onclick=()=>retailDetail(id);}return false;}const [{order:r},vendors]=loaded;if(version!==retailDetailVersion||!wrap.isConnected)return;const issued = Boolean(r.invoice_issued_at), editable = !issued && canWorkDesk();
  const hasItems = r.lines.length > 0;
  const canIssue = editable && hasItems && Number(r.total_cents) > 0;
  const lineTable = hasItems ? `<div class="ops-table"><table><thead><tr><th>Part / SKU</th><th>Supplier</th><th>Qty</th><th>Sale</th><th>ETA</th><th>Status</th><th>Review</th></tr></thead><tbody>${r.lines.map(l=>`<tr><td>${esc(l.description)}<br><small>${esc(l.vendor_sku||l.requested_sku)}</small></td><td>${esc(l.vendor_name||'Unmatched')}</td><td>${l.quantity}</td><td>${moneyCents(l.unit_price_cents)}</td><td>${esc(l.eta_text||'Unknown')}</td><td>${esc(l.status)}</td><td>${canPurchase()&&issued&&!l.vendor_id&&['needs_source','verified'].includes(l.status)?`<button class="ops-button ops-secondary" data-stock-sale="${l.id}">Issue On-Hand Stock</button>`:canPurchase()&&issued&&l.vendor_id&&l.status==='needs_source'?`<button class="ops-button ops-secondary" data-verify="${l.id}">Verify</button>`:'—'}</td></tr>`).join('')}</tbody></table></div>` : '';
  const addPart = editable ? `<form id="retailAdd"><h3>Add a Part</h3><div class="ops-banner"><label class="ops-field">Find a stock item by barcode or SKU<input class="ops-input" id="stockLookup" autocomplete="off"></label><button type="button" class="ops-button ops-secondary" id="lookupStock">Look Up Stock</button><p id="stockLookupResult" role="status">Look up available stock, or enter a supplier special order below.</p></div><div class="ops-grid"><label class="ops-field">Description<input class="ops-input" name="description" required></label><label class="ops-field">Requested OEM SKU<input class="ops-input" name="requestedSku"></label><label class="ops-field">Supplier<select class="ops-select" name="vendorId"><option value="">Not sourced yet</option>${vendors.vendors.map(v=>`<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select></label><label class="ops-field">Supplier SKU<input class="ops-input" name="vendorSku"></label><label class="ops-field">Quantity<input class="ops-input" type="number" min="1" name="quantity" value="1" required></label><label class="ops-field">Dealer cost each ($)<input class="ops-input" type="number" min="0" step="0.01" name="unitCost" required></label><label class="ops-field">Retail price each ($)<input class="ops-input" type="number" min="0" step="0.01" name="unitPrice" required></label><label class="ops-field">Supplier ETA<input class="ops-input" name="eta" placeholder="Only confirmed dates"></label></div><label><input type="checkbox" name="taxable" checked> Taxable merchandise</label><div><button class="ops-button">Add Line</button></div></form>` : '';
  const issueButton = editable ? `<button type="button" id="issueRetail" class="ops-button ${canIssue ? '' : 'ops-secondary'}" ${canIssue ? '' : 'disabled aria-describedby="retail-prerequisite"'}>Issue Invoice</button>` : '';
  wrap.innerHTML = `<section class="ops-card">
    <div class="ops-row"><div><h2>${esc(r.invoice_number)}</h2><strong>${esc(r.customer_name)} · ${moneyCents(r.total_cents)}</strong>
    <p class="ops-muted">Parts ${moneyCents(r.subtotal_cents)} + tax ${moneyCents(r.tax_cents)} · ${issued ? 'Invoice issued' : 'Draft / invoice not issued'}</p></div>
    ${issued ? '<span class="ops-label">Invoice locked</span>' : ''}</div>
    ${lineTable}
    ${canIssue ? issueButton : ''}
    ${addPart}
    ${editable && !canIssue ? `<p class="ops-muted" id="retail-prerequisite" data-invoice-prerequisite>Add a priced part before issuing the invoice.</p>${issueButton}` : ''}
    ${!hasItems && !editable ? '<p class="ops-muted">No parts on this sale.</p>' : ''}
    </section>`;if(issued){
  wrap.insertAdjacentHTML('beforeend',`<div id="retailAccount"></div>${retailFulfillmentPanel(r)}`);
  retailAccount=mountAccountWorkspace(wrap.querySelector('#retailAccount'),{scope:'retail',id:Number(id),user,onChange:()=>version===retailDetailVersion&&wrap.isConnected?retailDetail(id):undefined,onError:error=>notify(error.message)});
  const active=()=>version===retailDetailVersion&&wrap.isConnected;
  wrap.querySelectorAll('[data-retail-receive]').forEach(form=>{
    form.onsubmit=async event=>{
      event.preventDefault();if(!active()||form.dataset.busy)return;
      const line=r.lines.find(item=>item.id===Number(form.dataset.retailReceive)),quantity=Number(form.elements.quantity.value),message=form.querySelector('[data-retail-receive-result]');
      if(!line?.fulfillment||!Number.isSafeInteger(quantity)||quantity<1||quantity>Number(line.fulfillment.remainingQuantity)||!form.elements.counted.checked){message.textContent='Count the arriving parts and enter a whole quantity within the remaining amount.';return;}
      const payload={quantity,sku:line.fulfillment.sku,supplierReference:form.elements.supplierReference.value.trim()};
      if(!payload.supplierReference){message.textContent='Enter the packing slip or allocation reference.';return;}
      form.dataset.busy='true';const controls=[...form.elements];controls.forEach(control=>control.disabled=true);message.textContent='Recording received parts…';let saved=false;
      try{await postFinancialForm(form,`/api/shop/retail-orders/${id}/lines/${line.id}/receive`,payload);saved=true;if(!active())return;form.reset();message.textContent='Received quantity saved. Refreshing this order…';const refreshed=await retailDetail(id);notify(refreshed===false?'Received quantity saved. Refresh the counter sale before recording more parts.':'Received quantity recorded and set aside for this invoice.');}
      catch(error){if(active())message.textContent=saved?`Received quantity saved, but the order could not refresh. Reopen this order before recording more parts. ${error.message}`:`Receiving could not be confirmed. Keep these details when retrying. ${error.message}`;}
      finally{delete form.dataset.busy;if(active()&&!saved)controls.forEach(control=>control.disabled=false);}
    };
  });
  wrap.querySelectorAll('[data-line]').forEach(btn=>btn.onclick=err(async()=>{
    if(!active()||btn.disabled)return;
    const status=btn.dataset.status,line=r.lines.find(item=>item.id===Number(btn.dataset.line));
    if(status==='picked_up'&&!confirm('Confirm the counted parts are being released to this customer? The line must be fulfilled and the account settled.'))return;
    const supplierReference=status==='picked_up'?'PICKUP':prompt(`Supplier order / tracking reference for ${status}`);if(!supplierReference)return;
    const eta=status==='picked_up'?'':prompt('Confirmed ETA (leave blank if unavailable)','')||'';btn.disabled=true;
    try{await api(`/api/shop/retail-orders/${id}/lines/${btn.dataset.line}/status`,'POST',{status,supplierReference,eta},{record:line});if(active()){notify(status==='picked_up'?'Customer pickup recorded.':`Recorded ${status.replaceAll('_',' ')} supplier status.`);await retailDetail(id);}}
    finally{if(active())btn.disabled=false;}
  }));
}
wrap.querySelectorAll('[data-stock-sale]').forEach(button=>button.onclick=err(async()=>{const line=r.lines.find(l=>l.id===Number(button.dataset.stockSale));if(!line||button.disabled)return;button.disabled=true;try{const invoice=await api('/api/shop/inventory-invoice-lines?scope=retail&invoice='+encodeURIComponent(r.invoice_number)),item=invoice.lines.find(l=>l.id===line.id);if(!item?.remainingQuantity){notify('This invoice item is already fully issued.');await retailDetail(id);return;}if(!confirm(`Issue ${item.remainingQuantity} × ${item.sku} from physical stock for ${r.invoice_number}?`))return;await postFinancialForm(button,'/api/shop/inventory-adjustments',{sku:item.sku,quantityDelta:-Number(item.remainingQuantity),reason:'sold',referenceType:'invoice',referenceId:r.invoice_number,invoiceScope:'retail',invoiceLineId:line.id});notify('Stock issued to this invoice. Review payment before pickup.');await retailDetail(id)}finally{button.disabled=false}}));
if(editable){wrap.querySelector('#lookupStock').onclick=err(async()=>{const code=wrap.querySelector('#stockLookup').value.trim();if(!code)return;const d=await api('/api/management/catalog/lookup?code='+encodeURIComponent(code)),form=wrap.querySelector('#retailAdd');form.elements.requestedSku.value=d.item.sku;form.elements.description.value=d.item.description;form.elements.vendorId.value='';form.elements.vendorSku.value='';wrap.querySelector('#stockLookupResult').textContent=`${d.item.description}: ${d.item.on_hand} on hand · ${d.item.bin_location||'No bin assigned'}. Enter the sale price, then issue stock after invoicing.`});captureEditRevision(wrap.querySelector('#retailAdd'),'retail_special_orders',r);wrap.querySelector('#retailAdd').onsubmit=err(async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.taxable=e.target.taxable.checked;await api(`/api/shop/retail-orders/${id}/lines`,'POST',d,{form:e.target});notify('Part added');retailDetail(id)});wrap.querySelector('#issueRetail').onclick=err(async()=>{if(!confirm('Issue and lock this retail invoice?'))return;await api(`/api/shop/retail-orders/${id}/issue-invoice`,'POST',{},{record:r});retailDetail(id)})}wrap.querySelectorAll('[data-verify]').forEach(b=>b.onclick=err(async()=>{if(!confirm('You verified EXACT SKU, correct fitment and stock at supplier?'))return;await api(`/api/shop/retail-orders/${id}/lines/${b.dataset.verify}/verify`,'POST',{available:true,fitment:true},{record:r.lines.find(line=>line.id===Number(b.dataset.verify))});retailDetail(id)}))}
async function carts() {
  const data = await api('/api/shop/retail-carts');
  if (params.has('cartId')) {
    const cart = data.carts.find(item => String(item.id) === params.get('cartId'));
    if (cart?.eligible && canPurchase()) return retailReview(cart);
    shell(`<section class="ops-card"><h2>Cart unavailable for review</h2><p>Check the current supplier minimum, verified items and your purchasing role.</p><a class="ops-link" href="${areaUrl('carts')}">← Parts carts</a></section>`);
    return;
  }
  shell(`<h2>Retail Customer Parts · Consolidated Supplier Carts</h2>
    <p class="ops-muted">Review verified, invoice-backed parts once the supplier minimum is met.</p>
    ${data.carts.map(cart => `<section class="ops-card"><div class="ops-row"><div><h2>${esc(cart.name)}</h2><div class="ops-big">${moneyCents(cart.total_cents)}</div>
    <div class="ops-muted">Supplier minimum ${usd(cart.order_threshold)} · ${cart.eligible ? 'Ready for review' : `Need ${moneyCents(cart.remaining_cents)} more`}</div></div>
    ${canPurchase() ? `<button class="ops-button" data-queue="${Number(cart.id)}" ${cart.eligible ? '' : 'disabled'}>Verify &amp; Queue</button>` : ''}
    </div>${cart.items.map(l => `<div class="ops-row"><div><strong>${esc(l.vendor_sku)} · ${esc(l.description)}</strong><div>${esc(l.invoice_number)} · ${esc(l.customer_name)}</div></div><span>${l.quantity} × ${moneyCents(l.unit_cost_cents)}</span></div>`).join('') || empty('No approved items in this cart')}</section>`).join('')}`);
  root.querySelectorAll('[data-queue]').forEach(button => {
    button.onclick = () => location.assign(areaUrl('carts', {cartId:button.dataset.queue}));
  });
}
function retailReview(cart) {
  shell(`<h2>Verify ${esc(cart.name)} · ${moneyCents(cart.total_cents)}</h2>
    <p class="ops-banner">${testMode ? 'This cart is read-only in the test app.' : 'Compare each item with the supplier catalog before queueing the reviewed manifest on the desktop.'}</p>
    <form id="cartReview">${cart.items.map(line => `<section class="ops-card"><strong>${esc(line.vendor_sku)}</strong><div>${esc(line.description)}</div>
    <div class="ops-muted">Invoice ${esc(line.invoice_number)} · Customer ${esc(line.customer_name)}</div><p>${line.quantity} × ${moneyCents(line.unit_cost_cents)} · ETA: ${esc(line.eta_text || 'Unconfirmed')}</p>
    ${testMode ? '' : `<label class="ops-field"><input type="checkbox" data-review="${Number(line.id)}" required> Exact SKU, fitment, quantity, cost and stock confirmed for this invoice</label>`}</section>`).join('')}
    <section class="ops-card"><h3>Order total ${moneyCents(cart.total_cents)}</h3>
    ${testMode ? '' : `<label class="ops-field">Type ORDER ${esc(cart.code)}<input name="confirmText" class="ops-input" autocomplete="off" required></label>
    <button type="submit" class="ops-button">Queue Verified Desktop Manifest</button>`}
    <a class="ops-button ops-secondary" href="${areaUrl('carts')}" id="backToCarts">Back to parts carts</a>
    <p role="status" data-cart-result></p></section></form>`);
  if (testMode) return;
  const form = root.querySelector('#cartReview');
  const approval = mountPurchaseApproval(form,{target:makePurchaseTarget('retail',cart.id,cart.id,cart.items),totalCents:cart.total_cents});
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]'), status = form.querySelector('[data-cart-result]');
    if (button.disabled) return;
    button.disabled = true;
    const lines = cart.items.map(line => ({id:line.id,sku:line.vendor_sku,quantity:line.quantity,unitCostCents:line.unit_cost_cents,confirmed:form.querySelector(`[data-review="${Number(line.id)}"]`).checked}));
    try {
      const result = await api(`/api/shop/retail-carts/${cart.id}/queue`, 'POST', {lines,purchaseApprovalId:approval(),confirmText:form.elements.confirmText.value});
      editGuard.markSaved(form);
      status.textContent = `Manifest ${result.commandId} queued for desktop review.`;
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  };
}
function appointmentRow(appointment, googleConnected) {
  const id = Number(appointment.id);
  return `<div class="ops-row"><div><strong>${esc(appointment.title)}</strong><div>${esc(appointment.customer_name || '')} · ${esc(azTime(appointment.starts_at))} – ${esc(azTime(appointment.ends_at))} Phoenix</div>
    <small>${esc(appointment.notes)}</small><div class="ops-label">${esc(appointment.status === 'cancelled' ? 'Cancelled' : String(appointment.sync_status || 'local only').replaceAll('_',' '))}</div></div>
    <div class="ops-actions">${canWorkDesk() ? `<a class="ops-link" href="/shop-management.html?tab=schedule&amp;appointmentId=${id}">Review appointment</a>` : ''}
    <a class="ops-button ops-secondary" href="/api/shop/schedule/${id}/ics">Calendar File</a>
    ${googleConnected && !testMode && canWorkDesk() && appointment.status !== 'cancelled' && appointment.sync_status !== 'synced' ? `<button class="ops-button" data-push="${id}">Sync to Google</button>` : ''}</div></div>`;
}
function showAppointments(appointments, googleConnected) {
  const active = [], past = [], now = Date.now();
  for (const appointment of appointments) {
    if (appointment.status === 'cancelled' || Date.parse(appointment.ends_at) < now) past.push(appointment);
    else active.push(appointment);
  }
  const agenda = root.querySelector('#scheduleAgenda');
  agenda.innerHTML = active.map(a => appointmentRow(a, googleConnected)).join('') || empty('No upcoming appointments');
  if (past.length) agenda.insertAdjacentHTML('beforeend',`<details><summary>Past or cancelled appointments (${past.length})</summary>${past.reverse().map(a => appointmentRow(a, googleConnected)).join('')}</details>`);
  agenda.querySelectorAll('[data-push]').forEach(button => button.onclick = err(async () => {
    button.disabled = true;
    try {
      const result = await api(`/api/shop/schedule/${button.dataset.push}/push-google`, 'POST', {});
      notify(calendarOutcome(result));
      const fresh = await api('/api/shop/schedule');
      showAppointments(fresh.appointments, fresh.googleCalendar?.connected);
    } finally { button.disabled = false; }
  }));
}
async function schedule() {
  const [data, directory] = await Promise.all([api('/api/shop/schedule'), canWorkDesk() ? api('/api/pos/customers') : {customers:[]}]);
  const google = data.googleCalendar || {};
  const booking = canWorkDesk() ? `<section class="ops-card" id="bookAppointment"><h2>Schedule Service</h2>
    <label class="ops-field">Find customer by name, phone or email<input class="ops-input" id="scheduleCustomerSearch" type="search" autocomplete="off"></label>
    <form id="newAppointment"><label class="ops-field">Customer<select class="ops-select" name="customerId"><option value="">Not yet selected</option>${directory.customers.map(c => `<option value="${Number(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
    <p><a class="ops-link" href="#scheduleCustomer">Add a new scheduling customer</a></p>
    <label class="ops-field">Appointment title<input class="ops-input" name="title" required placeholder="Sea-Doo diagnostic dropoff"></label>
    <label class="ops-field">Start (Arizona local time)<input class="ops-input" type="datetime-local" name="startsAt" required></label>
    <label class="ops-field">End (Arizona local time)<input class="ops-input" type="datetime-local" name="endsAt" required></label>
    <label class="ops-field">Notes<textarea class="ops-textarea" name="notes"></textarea></label>
    <button class="ops-button">Save Local Appointment</button><p role="status" data-booking-result></p></form></section>` : '';
  const newCustomer = canWorkDesk() ? '<section class="ops-card" id="scheduleCustomer"><h2>New scheduling customer</h2><p>Create the customer to select them for this appointment.</p><div id="scheduleCustomerForm"></div></section>' : '';
  shell(`<div class="ops-grid"><section class="ops-card"><h2>Upcoming Appointments</h2>
    ${canWorkDesk() ? '<div class="ops-actions"><a class="ops-button" href="/calendar-arrivals.html">Prepare scheduled check-ins</a><a class="ops-button ops-secondary" href="#bookAppointment">Book an appointment</a></div>' : ''}<div id="scheduleAgenda"></div></section>
    ${booking}${newCustomer}
    <section class="ops-card"><h2>Google Calendar</h2><p>${google.connected ? 'Connected to ' + esc(google.email) : 'Appointments are saved on the shop server. Google Calendar is disconnected.'}</p>
    ${isManager() ? '<a class="ops-link" href="/calendar-setup.html">Google Calendar setup instructions</a>' : ''}
    ${google.configured && !google.connected && isManager() && !testMode ? '<button class="ops-button" id="connectGoogle">Connect Google Calendar</button>' : ''}</section></div>`);
  showAppointments(data.appointments, google.connected);
  const connect = root.querySelector('#connectGoogle');
  if (connect) connect.onclick = err(async () => { const result = await api('/api/shop/google-calendar/connect'); location.assign(result.url); });
  if (!canWorkDesk()) return;
  mountSchedulingCustomer(root, {request:api, employeeMode});
  const form = root.querySelector('#newAppointment');
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button'), status = form.querySelector('[data-booking-result]');
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = 'Saving appointment…';
    let saved = false;
    try {
      const values = Object.fromEntries(new FormData(form));
      values.startsAt = phoenixInputToIso(values.startsAt);
      values.endsAt = phoenixInputToIso(values.endsAt);
      if (values.endsAt <= values.startsAt) throw Error('Choose an end time after the start time.');
      const booking = await api('/api/shop/schedule', 'POST', values);
      saved = true;
      form.reset();
      editGuard.markSaved(form);
      status.textContent = booking.possibleOverlap ? 'Saved locally. This time overlaps another appointment.' : 'Appointment saved locally.';
      const fresh = await api('/api/shop/schedule');
      showAppointments(fresh.appointments, fresh.googleCalendar?.connected);
    } catch (error) {
      status.textContent = saved ? 'Appointment saved. Refresh to see the updated calendar.' : error.message;
    } finally { button.disabled = false; }
  };
}
async function risk(){const [r,c]=await Promise.all([api('/api/shop/purchase-exceptions'),canPurchase()?api('/api/pos/purchase-commands'):{commands:[]}]);shell(`<div class="ops-metrics"><div class="ops-card"><span class="ops-muted">Parts Missing Invoice/Approval</span><div class="ops-count">${r.repairWithoutInvoiceOrApproval.length}</div></div><div class="ops-card"><span class="ops-muted">Retail Items Missing Invoice</span><div class="ops-count">${r.retailWithoutInvoice.length}</div></div><div class="ops-card"><span class="ops-muted">Open Exceptions</span><div class="ops-count">${r.total}</div></div>${canPurchase()?`<div class="ops-card"><span class="ops-muted">Desktop Commands</span><div class="ops-count">${c.commands.length}</div></div>`:''}</div><section class="ops-card"><h2>Unbilled Repair Purchasing</h2><p class="ops-muted">Each job part needs an issued invoice or a signed customer authorization. The cart review step blocks purchasing that lacks both.</p>${r.repairWithoutInvoiceOrApproval.map(x=>`<div class="ops-row"><div><strong>${esc(x.description)}</strong><div>WO ${esc(x.ref_number)} · ${esc(x.customer_name)} · ${esc(x.vendor_sku)}</div></div><a class="ops-link" href="/billing.html?workOrderId=${x.work_order_id}">Issue invoice</a></div>`).join('')||empty('No uninvoiced/unapproved repair cart items')}</section><section class="ops-card"><h2>Retail Without Issued Invoice</h2>${r.retailWithoutInvoice.map(x=>`<div class="ops-row"><strong>${esc(x.description)}</strong><span>${esc(x.invoice_number)} · ${esc(x.customer_name)}</span></div>`).join('')||empty('All sourced retail lines have invoices')}</section>${canPurchase()?`<section class="ops-card"><h2>Desktop Order Command Queue</h2>${c.commands.map(x=>`<div class="ops-row"><span>Repair cart #${x.cart_id}</span><span class="ops-label">${esc(x.status)}</span></div>`).join('')||empty('No repair commands')}</section>`:''}`)}
async function stock(){const d=await api('/api/shop/inventory'),owner=['owner','manager'].includes(user.role),canIssue=['owner','manager','advisor','parts'].includes(user.role);shell(`<div class="ops-grid"><section class="ops-card"><h2>Physical Inventory On Hand</h2><p class="ops-muted">Received, counted, and issued stock changes on-hand quantities.</p>${d.stock.map(x=>`<div class="ops-row"><strong>${esc(x.sku)}</strong><span class="ops-big">${x.on_hand} on hand</span></div>`).join('')||empty('No physical stock entered yet')}<div class="ops-actions"><a class="ops-button ops-secondary" href="/shop-management.html?tab=receiving">Receive Supplier Stock</a>${canWorkDesk()?'<a class="ops-button ops-secondary" href="/accounting.html">Return Items from Original Sale</a>':''}</div></section>${owner?`<section class="ops-card"><h2>Verified Stock Count / Damage</h2><form id="adjust"><label class="ops-field">SKU<input class="ops-input" name="sku" required></label><label class="ops-field">Quantity change (+ add / − remove)<input class="ops-input" name="quantityDelta" type="number" step="1" inputmode="numeric" required></label><label class="ops-field">Reason<select class="ops-select" name="reason"><option value="cycle_count">Verified opening count / cycle count</option><option value="damage">Damaged / written off</option></select></label><label class="ops-field">Stock count / damage report reference<input class="ops-input" name="referenceId" minlength="3" required></label><button class="ops-button">Record Verified Adjustment</button></form></section>`:''}</div>${canIssue?`<section class="ops-card"><h2>Issue Stock to an Original Invoice</h2><form id="findInvoice"><div class="ops-grid"><label class="ops-field">Invoice type<select class="ops-select" name="scope"><option value="repair">Repair</option><option value="retail">Counter sale</option></select></label><label class="ops-field">Invoice number<input class="ops-input" name="invoice" required></label></div><button class="ops-button ops-secondary">Find Invoice Items</button></form><div id="invoiceStock"></div></section>`:''}<section class="ops-card"><h2>Stock Replenishment Requests</h2><p class="ops-muted">A request does not change stock or place a supplier order.</p>${d.restock.map(x=>`<div class="ops-row"><div><strong>${esc(x.item_sku)}</strong><div>${x.quantity_requested} requested · ${esc(x.reason)}</div></div><span class="ops-label">${esc(x.status.replaceAll('_',' '))}</span></div>`).join('')||empty('No requests')}${owner?`<form id="restock"><h3>Create Replenishment Request</h3><div class="ops-grid"><label class="ops-field">SKU<input class="ops-input" name="sku" required></label><label class="ops-field">Quantity<input type="number" min="1" step="1" class="ops-input" name="quantity" required></label></div><label class="ops-field">Business reason<input class="ops-input" name="reason" required></label><button class="ops-button">Record Approved Request</button></form>`:''}</section><section class="ops-card"><h2>Recent Inventory History</h2>${d.history.map(x=>`<div class="ops-row"><strong>${esc(x.item_sku)} · ${x.quantity_delta>0?'+':''}${x.quantity_delta}</strong><span>${esc(x.reason)} · ${esc(x.reference_type)} ${esc(x.reference_id)}</span></div>`).join('')||empty('No adjustments yet')}</section>`);
const safeStockSubmit=(form,payload)=>{form.onsubmit=err(async e=>{e.preventDefault();const button=form.querySelector('button');if(button.disabled)return;button.disabled=true;try{await postFinancialForm(form,'/api/shop/inventory-adjustments',payload(form));notify('Inventory movement recorded');await stock()}finally{button.disabled=false}})};
if(owner){safeStockSubmit(root.querySelector('#adjust'),form=>{const d=Object.fromEntries(new FormData(form));return {...d,referenceType:d.reason==='damage'?'damage_report':'cycle_count'}});root.querySelector('#restock').onsubmit=err(async e=>{e.preventDefault();await api('/api/shop/stock-restock','POST',Object.fromEntries(new FormData(e.target)));notify('Replenishment request recorded');stock()})}
if(canIssue)root.querySelector('#findInvoice').onsubmit=err(async event=>{event.preventDefault();const form=event.target,query=new URLSearchParams(new FormData(form)),result=await api('/api/shop/inventory-invoice-lines?'+query),lines=result.lines.filter(l=>l.remainingQuantity>0),holder=root.querySelector('#invoiceStock');holder.innerHTML=lines.length?`<form id="issueStock"><h3>Invoice ${esc(result.invoice.number)}</h3><label class="ops-field">Original invoice item<select class="ops-select" name="invoiceLineId">${lines.map(l=>`<option value="${l.id}">${esc(l.sku)} · ${esc(l.description)} · ${l.remainingQuantity} available to issue</option>`).join('')}</select></label><label class="ops-field">Quantity to issue<input class="ops-input" type="number" name="quantity" min="1" step="1" value="1" required></label><button class="ops-button">Issue Selected Stock</button></form>`:empty('All stock quantities on this invoice are already issued.');if(lines.length)safeStockSubmit(holder.querySelector('#issueStock'),form=>{const line=lines.find(l=>l.id===Number(form.elements.invoiceLineId.value));return {sku:line.sku,quantityDelta:-Number(form.elements.quantity.value),reason:'sold',referenceType:'invoice',referenceId:result.invoice.number,invoiceScope:result.invoice.scope,invoiceLineId:line.id}})});
}
async function readiness(){const d=await api('/api/shop/readiness');shell(`<div class="ops-banner"><strong>Development release — not cleared for live supplier purchases or unsupervised financial POS replacement.</strong> Use this checklist to close each integration safely.</div><section class="ops-card"><h2>Live Operational Readiness</h2>${d.checks.map(x=>`<div class="ops-row"><div><strong>${esc(x.label)}</strong><div class="ops-muted">${esc(x.next)}</div></div><span class="ops-label">${esc(x.state.replaceAll('_',' '))}</span></div>`).join('')}</section><section class="ops-card"><h2>Open Safeguards</h2><p>Retail manifests awaiting desktop receipt: <strong>${d.pendingRetailDesktopCommands}</strong></p><p>Approved restock requests not yet purchased: <strong>${d.approvedRestocksNotPurchased}</strong></p><p class="ops-warning">Production certification: Not completed</p></section>`)}
async function render(){try{const m=await api('/api/me');if(!m.user){root.innerHTML=`<div class="ops-card" style="max-width:400px;margin:10vh auto"><h1>Owner Tracker Sign In</h1><form id="opsLogin"><label class="ops-field">Username<input name="username" class="ops-input" required></label><label class="ops-field">Password<input name="password" type="password" class="ops-input" required></label><button class="ops-button">Sign In</button></form></div>`;root.querySelector('#opsLogin').onsubmit=err(async e=>{e.preventDefault();await api('/api/login','POST',Object.fromEntries(new FormData(e.target)));render()});return}user=m.user;employeeMode=Boolean(m.employeeApp);testMode=Boolean(m.testMode);if(!canWorkDesk()&&!canPurchase()){root.innerHTML='<section class="ops-card"><h1>Shop Operations</h1><p>Your role uses the assigned jobs workspace.</p><a class="ops-button" href="/employee.html">Open My Jobs</a></section>';return;}const fn={overview,lot,customers,retail,carts,schedule,risk,stock,readiness}[tab];await fn()}catch(e){const message=`<section class="ops-card"><h2>Unable to load shop operations</h2><p role="alert">${esc(e.message)}</p><button class="ops-button" id="retry">Retry</button></section>`;if(user)shell(message);else root.innerHTML=message;root.querySelector('#retry').onclick=render}}
render();


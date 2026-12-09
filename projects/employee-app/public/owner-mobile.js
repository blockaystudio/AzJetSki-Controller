import {dailyNavigation} from './shared-ui.js';
import {makePurchaseTarget,mountPurchaseApproval} from './purchase-target.js';
import {mountAuthorizations} from './authorizations-ui.js';
import {mountCustomerAccessPanel} from './access-ui.js';
import {createUnsavedGuard} from './job-workspace.js';
import {$,safe,money,api,flash,login,logout} from '/mobile-base.js';

const root = $('#mobile-app');
const params = new URLSearchParams(location.search);
const view = params.get('view') || 'today';
let user, employeeMode, testMode;
const editGuard = createUnsavedGuard(root);
window.addEventListener('beforeunload', event => {
  if (editGuard.dirty().some(form => form.id !== 'login')) {
    event.preventDefault();
    event.returnValue = '';
  }
});

function ownerUrl(area = 'today', details = {}) {
  if (area === 'today') return '/owner.html';
  return '/owner.html?' + new URLSearchParams({view:area,...details});
}

function recordId(key) {
  const id = params.get(key);
  return /^[1-9]\d*$/.test(id || '') && Number.isSafeInteger(Number(id)) ? id : null;
}

function parentLink() {
  if (view === 'today') return '';
  let href = ownerUrl(), label = 'Back to Today';
  if (view === 'job' && params.get('from') !== 'today') {
    href = ownerUrl('jobs');
    label = 'Back to work orders';
  }
  if (view === 'review') {
    const cart = recordId('cartId');
    href = ownerUrl('orders', cart ? {open:cart} : {});
    label = 'Back to supplier carts';
  }
  return `<p><a data-owner-parent href="${safe(href)}">← ${label}</a></p>`;
}

function shell(title, content) {
  if (!root.isConnected) return;
  const active = view === 'review' ? 'orders' : view === 'job' ? 'jobs' : view;
  const sections = [['today','Today'],['jobs','Work orders'],['orders','Supplier carts']];
  root.innerHTML = `<header><div class="row"><div><div class="muted"><img src="/brand-logo.png" class="mobile-brand-logo" alt="AZ Jet Ski + Powersports">
    ${safe(user?.displayName || user?.username || '')} · ${safe(user?.role || '')}</div><h1>${safe(title)}</h1></div><button class="btn" id="signout">Sign out</button></div></header>
    <main>${dailyNavigation(user.role,view === 'today' ? 'dashboard' : '')}
    <nav class="segment" aria-label="Owner views">${sections.map(([key,label]) => `<a class="btn ${key === active ? 'primary' : ''}" id="${key}" href="${safe(ownerUrl(key))}" ${key === active ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    ${parentLink()}${content}</main>`;
  $('#signout').onclick = async () => {
    // Keep the working login active if the owner chooses to finish a form first.
    const edited = editGuard.dirty();
    if (edited.length && !confirm('Discard these unsaved changes and sign out?')) return;
    for (const form of edited) editGuard.markSaved(form);
    try { await logout(); } catch (error) { flash(error.message); }
  };
}

function bindJobs(fromToday) {
  root.querySelectorAll('[data-job]').forEach(button => {
    button.onclick = () => location.assign(ownerUrl('job', {job:button.dataset.job,...(fromToday ? {from:'today'} : {})}));
  });
}

async function home() {
  const data = await api('/api/dashboard'), summary = data.summary;
  shell('Today', `<div class="daily-actions"><a class="btn primary daily-action" href="${employeeMode ? '/employee.html?view=intake' : '/?view=newwo'}">New Repair / Check In<small>Customer and unit intake</small></a>
    <a class="btn primary daily-action" href="/shop-ops.html?tab=retail&amp;new=1">New Counter Sale<small>Stock parts and special orders</small></a></div>
    <div class="grid"><div class="card metric"><div class="muted">Open jobs</div><strong>${summary.open_jobs}</strong></div><div class="card metric"><div class="muted">Pipeline</div><strong>${money(summary.pipeline)}</strong></div>
    <div class="card metric"><div class="muted">Approvals</div><strong>${summary.approvals || 0}</strong></div><div class="card metric"><div class="muted">Missing parts</div><strong>${summary.parts_missing || 0}</strong></div></div>
    <h2>Work requiring action</h2>${data.recent.slice(0,20).map(w => `<button type="button" class="listing" data-job="${Number(w.id)}"><div class="row"><strong>WO ${safe(w.ref_number || w.id)}</strong><span class="tag">${safe(w.stage)}</span></div>
    <div>${safe(w.customer_name)} · ${safe(w.unit_label || [w.year,w.make,w.model].filter(Boolean).join(' '))}</div><div class="muted">${safe(w.next_action || 'No next action')} · ${money(w.estimate_total)}</div></button>`).join('') || '<p class="muted">No jobs require attention.</p>'}`);
  bindJobs(true);
}

async function jobs() {
  const {workOrders} = await api('/api/work-orders');
  shell('Work Orders', workOrders.map(w => `<button type="button" class="listing" data-job="${Number(w.id)}"><div class="row"><strong>${safe(w.ref_number || w.id)}</strong><span class="tag">${safe(w.stage)}</span></div>
    ${safe(w.customer_name)} · ${safe(w.unit_label)}</button>`).join('') || '<p class="muted">No work orders yet.</p>');
  bindJobs(false);
}

async function job() {
  const id = recordId('job');
  if (!id) throw Error('Choose a work order from the list.');
  const {workOrder:w} = await api('/api/work-orders/' + id);
  shell('WO ' + (w.ref_number || w.id), `<section class="card"><h2>${safe(w.customer_name)}</h2><p>${safe(w.unit_label)} · ${safe(w.stage)}</p><p>${safe(w.complaint)}</p><p class="muted">${safe(w.next_action || '')}</p>
    <p>Estimate ${money(w.estimate_total)} · Balance ${money(w.balance)}</p>
    <div class="owner-job-actions">
      ${employeeMode ? `<a class="btn" href="/employee.html?job=${id}">Open employee work order</a>` : ''}
      <a class="btn" href="/billing.html?workOrderId=${id}">Invoices &amp; Payments</a>
    </div></section>
    <section class="card"><h2>Outstanding parts</h2>${w.parts.map(p => `<div class="line">${safe(p.item_ref || '')} ${safe(p.description)} · Qty ${p.qty_needed} <span class="tag">${safe(p.status)}</span></div><div class="muted">ETA: ${safe(p.offers?.[0]?.eta_text || 'Not available')}</div>`).join('') || '<p class="muted">No parts requested.</p>'}</section>
    <section class="card"><h2>Photos &amp; Updates</h2>${w.media.map(m => `<div class="line"><img loading="lazy" class="photo" src="/api/media/${Number(m.id)}" alt="${safe(m.caption || 'Work progress photo')}"><div>${safe(m.caption)} · ${m.customer_visible ? 'Customer-visible' : 'Internal'}</div></div>`).join('') || '<p class="muted">No photos yet.</p>'}</section>
    <section class="card" id="ownerAuthorizations"></section><section class="card" id="ownerCustomerAccess"></section>`);
  const authorizations = $('#ownerAuthorizations'), customerAccess = $('#ownerCustomerAccess');
  if (!authorizations || !customerAccess) return;
  mountAuthorizations(authorizations,id,{media:w.media,description:w.authorized_work || w.complaint,revision:w.revision}).catch(error => { authorizations.textContent = error.message; });
  mountCustomerAccessPanel(customerAccess,id).catch(error => { customerAccess.textContent = error.message; });
}

async function orders() {
  const [shop,queue] = await Promise.all([api('/api/procurement'),api('/api/pos/purchase-commands')]);
  const openId = recordId('open');
  shell('Supplier Carts', `${testMode ? '<p class="notice">Test mode allows cart review. Supplier orders and desktop queue submissions are disabled.</p>' : ''}
    ${shop.vendors.map(vendor => {
      const carts = shop.carts.filter(c => c.vendor_id === vendor.id && ['draft','ready_to_submit','waiting_threshold','manual_action_required'].includes(c.status));
      const total = carts.reduce((sum,cart) => sum + Number(cart.total),0);
      return `<section class="card"><div class="row"><h2>${safe(vendor.name)}</h2><span class="tag">Min ${money(vendor.order_threshold)}</span></div><strong>${money(total)}</strong> in ${carts.length} open carts
        ${carts.map(cart => `<details name="owner-cart" data-owner-cart="${Number(cart.id)}" ${openId === String(cart.id) ? 'open' : ''}><summary>Cart #${Number(cart.id)} · ${money(cart.total)} · ${safe(cart.status.replaceAll('_',' '))}</summary>
        ${cart.lines.map(line => `<div class="line">WO ${safe(line.ref_number)} · ${safe(line.unit_label)} · <strong>${safe(line.vendor_sku)}</strong><div>${safe(line.description)}</div><div class="muted">${line.qty} × ${money(line.unit_cost)} · stock ${line.available_qty} · ETA: ${safe(line.eta_text || cart.eta_text || 'Not provided')}</div></div>`).join('')}
        <a class="btn" data-review="${Number(cart.id)}" href="${safe(ownerUrl('review',{cartId:cart.id}))}">Review cart</a></details>`).join('')}</section>`;
    }).join('')}
    <section class="card"><h2>Missing supplier match: ${shop.missing.length}</h2>${shop.missing.map(p => `<div class="line">WO ${safe(p.ref_number)} · ${safe(p.description)} · ×${p.qty_needed}</div>`).join('') || '<p class="muted">All parts matched.</p>'}</section>
    <section class="card"><h2>Desktop command queue</h2>${queue.commands.map(c => `<div class="line">Cart #${c.cart_id} · ${safe(c.status)}<div class="muted">${safe(c.created_at)}</div></div>`).join('') || '<p class="muted">No commands queued.</p>'}</section>`);
  root.querySelectorAll('[data-owner-cart]').forEach(details => details.ontoggle = () => {
    const open = root.querySelector('[data-owner-cart][open]');
    const url = ownerUrl('orders', open ? {open:open.dataset.ownerCart} : {});
    if (location.pathname + location.search !== url) history.replaceState(history.state,'',url);
  });
}

async function review() {
  const id = recordId('cartId');
  if (!id) throw Error('Choose a supplier cart to review.');
  const {carts} = await api('/api/procurement');
  const cart = carts.find(row => String(row.id) === id);
  if (!cart) throw Error('This cart is unavailable. Reopen the supplier cart list.');
  const canQueue = !testMode && cart.status === 'ready_to_submit';
  shell('Verify ' + cart.vendor_code + ' Cart', `<form id="verify">
    <p class="notice">${canQueue ? 'Compare each item with the supplier catalog before sending the verified cart to the desktop queue.' : testMode ? 'This cart is read-only in the test app.' : 'This cart is not ready for submission. Review its status in Supplier Carts.'}</p>
    ${cart.lines.map(line => `<section class="card"><h3>WO ${safe(line.ref_number)} · ${safe(line.vendor_sku)}</h3><p class="muted">Vehicle: ${safe(line.unit_label)} · Requested part: ${safe(line.requested_item_ref)}</p>
    <p>${safe(line.description)}</p><p>Qty ${line.qty} · ${money(line.unit_cost)} each · Available ${line.available_qty}</p>
    ${canQueue ? `<label><input type="checkbox" data-checked="${Number(line.id)}" required> Exact SKU, fitment, price &amp; stock confirmed</label>` : ''}</section>`).join('')}
    <section class="card"><h2>Total ${money(cart.total)}</h2>${canQueue ? `<label>Type ORDER ${safe(cart.vendor_code)}<input name="confirm" autocomplete="off" required></label><button type="submit" class="btn primary full">Send Verified Cart to Desktop</button>` : ''}</section>
    <p role="status" id="cart-result"></p></form>`);
  const form = $('#verify');
  if (!form || !canQueue) return;
  const approval = mountPurchaseApproval(form,{target:makePurchaseTarget('repair',cart.vendor_id,cart.id,cart.lines),totalCents:Math.round(cart.total * 100),workOrderIds:[...new Set(cart.lines.map(line => line.work_order_id))]});
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]'), result = form.querySelector('#cart-result');
    if (submit.disabled) return;
    submit.disabled = true;
    const lines = cart.lines.map(line => ({id:line.id,vendor_sku:line.vendor_sku,qty:line.qty,unit_cost:line.unit_cost,confirmed:form.querySelector(`[data-checked="${Number(line.id)}"]`).checked}));
    try {
      const queued = await api('/api/procurement/carts/' + id + '/review','POST',{confirmText:form.elements.confirm.value,lines,purchaseApprovalId:approval()});
      editGuard.markSaved(form);
      result.textContent = 'Desktop command queued. Reference ' + queued.commandId + '.';
    } catch (error) { result.textContent = error.message; submit.disabled = false; }
  };
}

async function render() {
  const pages = {today:home,jobs,job,orders,review};
  try {
    if (!Object.hasOwn(pages,view)) throw Error('Choose Today, Work orders or Supplier carts.');
    await pages[view]();
  } catch (error) {
    shell('Owner workspace', `<section class="card"><h2>Unable to open this view</h2><p role="alert">${safe(error.message)}</p><button type="button" class="btn" data-owner-retry>Retry</button></section>`);
    const button = root.querySelector('[data-owner-retry]');
    if (button) button.onclick = render;
  }
}

login('Owner', async (account, session) => {
  user = account;
  if (!['owner','manager'].includes(user.role)) {
    root.innerHTML = `<main><h1>Owner access required</h1><a class="btn" href="${session.employeeApp ? '/employee.html' : '/?view=dashboard'}">Open staff workspace</a> <button class="btn" id="signout">Sign out</button></main>`;
    $('#signout').onclick = logout;
    return;
  }
  employeeMode = session.employeeApp === true;
  testMode = session.testMode === true;
  await render();
}).catch(error => {
  if (!root.isConnected) return;
  root.innerHTML = `<main><h1>Owner workspace</h1><p role="alert">${safe(error.message)}</p><a class="btn" href="">Retry sign in</a></main>`;
});

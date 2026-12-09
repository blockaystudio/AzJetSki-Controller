import {verifiedShopRole} from './employee-device-guard.js';

// This module only presents links. Each destination enforces its own access.
const desk = ['owner', 'manager', 'service_writer', 'advisor'];
const managers = ['owner', 'manager'];
const staff = [...desk, 'technician'];
const operations = [...desk, 'parts'];
const everyone = [...operations, 'technician'];
const destinations = [
  ['desktop', 'Shop desktop', '/desktop.html', everyone],
  ['sales', 'Sales / POS', '/shop-ops.html?tab=retail', desk],
  ['calendar', 'Calendar', '/shop-ops.html?tab=schedule', desk],
  ['intake', 'Check in', '/employee.html?view=intake', desk],
  ['jobs', 'Jobs', '/employee.html?view=jobs', staff],
  ['queues', 'Desk queues', '/employee.html?view=queues', desk, 'Service desk'],
  ['arrivals', 'Scheduled arrivals', '/calendar-arrivals.html', desk, 'Service desk'],
  ['workorders', 'Work order directory', '/index.html?view=workorders', desk, 'Service desk'],
  ['customers', 'Customers', '/?view=customers', desk, 'Service desk'],
  ['vehicles', 'Vehicles', '/?view=vehicles', desk, 'Service desk'],
  ['drafts', 'Device drafts', '/employee.html?view=drafts', staff, 'Service desk'],
  ['payments', 'Payments', '/?view=payments', desk, 'Sales & accounts'],
  ['billing', 'Invoices & authorizations', '/billing.html', desk, 'Sales & accounts'],
  ['archive', 'Previous POS receipts', '/legacy.html', desk, 'Sales & accounts'],
  ['accounting', 'Accounting & returns', '/accounting.html', managers, 'Sales & accounts'],
  ['ops', 'Shop queues', '/shop-ops.html?tab=overview', operations, 'Shop operations'],
  ['lot', 'Lots & pickup', '/shop-ops.html?tab=lot', operations, 'Shop operations'],
  ['inventory', 'Inventory', '/shop-ops.html?tab=stock', operations, 'Shop operations'],
  ['procurement', 'Supplier carts', '/?view=procurement', operations, 'Shop operations'],
  ['management', 'Shop management', '/shop-management.html', operations, 'Shop operations'],
  ['dashboard', 'Today', '/?view=dashboard', desk, 'Shop operations'],
  ['reports', 'Shop reports', '/shop-reports.html', managers, 'Administration'],
  ['employees', 'Employees', '/?view=employees', managers, 'Administration'],
  ['hardware', 'Printer & tax', '/?view=hardware', desk, 'Administration'],
  ['connections', 'Settings & connections', '/shop-management.html?tab=connections', managers, 'Administration'],
  ['calendarSetup', 'Calendar setup', '/calendar-setup.html', managers, 'Administration'],
  ['ownerMobile', 'Owner phone view', '/owner.html', managers, 'Administration'],
  ['launch', 'Setup & backups', '/launch.html', managers, 'Administration'],
  ['security', 'Access & recovery', '/?view=security', ['owner'], 'Administration']
].map(([id, label, href, roles, group]) => ({id, label, href, roles, group}));

function areaFor(url, role) {
  const path = url.pathname, p = url.searchParams, tab = p.get('tab');
  if (path === '/employee.html') {
    if (p.has('job')) return 'jobs';
    return p.get('view') || (desk.includes(role) ? 'queues' : 'jobs');
  }
  if (path === '/' || path === '/index.html') {
    if (p.has('workOrderId')) return role === 'technician' ? 'jobs' : 'workorders';
    const view = p.get('view') || 'dashboard';
    return ({newwo:'intake',mywork:'jobs'})[view] || view;
  }
  if (path === '/shop-ops.html') return ({retail:'sales',schedule:'calendar',stock:'inventory',carts:'procurement',customers:'lot',lot:'lot'})[tab] || 'ops';
  if (path === '/shop-management.html') return tab === 'connections' && managers.includes(role) ? 'connections' : 'management';
  if (['/vehicle-checkin.html','/arrival-evidence.html','/intake.html'].includes(path)) return role === 'technician' ? 'jobs' : 'intake';
  if (['/tech.html','/completion-evidence.html'].includes(path)) return 'jobs';
  return destinations.find(item => item.href.split('?')[0] === path)?.id;
}

function previousShopEntry(role) {
  const api = window.navigation;
  if (!api?.currentEntry) return null;
  const prior = api.entries()[api.currentEntry.index - 1];
  if (!prior?.url) return null;
  const previous = new URL(prior.url);
  if (previous.origin !== location.origin || previous.href === location.href) return null;
  // Skip capability, invoice and public pages, as well as areas outside the current role.
  return destinations.some(link => link.id === areaFor(previous, role) && link.roles.includes(role)) ? previous : null;
}

function fallbackLink(role) {
  const here = new URL(location.href);
  const target = (id, label) => {
    const entry = destinations.find(item => item.id === id);
    return {href:entry.href, label:label || entry.label};
  };
  const job = here.searchParams.get('workOrderId') || here.searchParams.get('job');
  if (here.pathname === '/shop-ops.html' && here.searchParams.has('retailId')) return target('sales','Back to sales');
  if (here.pathname === '/shop-ops.html' && here.searchParams.has('cartId')) return {href:'/shop-ops.html?tab=carts',label:'Back to carts'};
  if (here.pathname === '/shop-management.html' && here.searchParams.has('appointmentId')) return target('calendar','Back to calendar');
  if (here.pathname === '/arrival-evidence.html') {
    const parent = document.querySelector('#arrival-evidence a[data-shop-parent]');
    if (parent) return {href:parent.href, label:'Back to check-in'};
  }
  if (['/vehicle-checkin.html', '/completion-evidence.html'].includes(here.pathname) && /^[1-9]\d*$/.test(job))
    return {href:'/employee.html?job='+job, label:'Back to job'};
  if (['/vehicle-checkin.html','/arrival-evidence.html','/completion-evidence.html'].includes(here.pathname)) return target('jobs','Back to jobs');
  if (here.pathname === '/employee.html' && job) return target('jobs','Back to jobs');
  if (here.pathname === '/calendar-setup.html' || here.pathname === '/calendar-arrivals.html') return target('calendar','Back to calendar');
  if (here.pathname === '/desktop.html') return role === 'parts' ? target('inventory') : target('jobs',role === 'technician' ? 'My Jobs' : 'Open jobs');
  return target('desktop','Back to shop desktop');
}

let host, role = '';
function makeLink(item, className) {
  const a = document.createElement('a');
  a.className = className;
  a.href = item.href;
  a.dataset.shopArea = item.id;
  a.textContent = item.id === 'jobs' && role === 'technician' ? 'My Jobs' : item.label;
  return a;
}

function updateLocation() {
  if (!role || !host?.isConnected) return;
  const current = areaFor(new URL(location.href), role);
  for (const a of host.querySelectorAll('[data-shop-area]')) {
    if (a.dataset.shopArea === current) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  const more = host.querySelector('summary');
  if (more) {
    if (host.querySelector('.shop-nav__panel [aria-current]')) more.setAttribute('aria-current','location');
    else more.removeAttribute('aria-current');
  }
  const a = host.querySelector('.shop-nav__back');
  const previous = previousShopEntry(role), fallback = fallbackLink(role);
  a.href = previous ? previous.href : fallback.href;
  a.textContent = previous ? 'Back' : fallback.label;
}

function setShopRole() {
  if (!document.documentElement.hasAttribute('data-shop-workspace')) return;
  const next = verifiedShopRole();
  for (const element of document.querySelectorAll('[data-shop-roles]')) {
    element.hidden = !element.dataset.shopRoles.split(/\s+/).includes(next);
  }
  if (!everyone.includes(next)) {
    host?.remove();
    host = null;
    role = '';
    if (location.pathname !== '/employee.html' && !document.getElementById('shop-sign-in')) {
      const signIn = document.createElement('a');
      signIn.id = 'shop-sign-in';
      signIn.href = '/employee.html';
      signIn.className = 'btn';
      signIn.textContent = 'Sign in to the shop';
      const banner = document.querySelector('.employee-test-banner');
      if (banner) banner.after(signIn); else document.body.prepend(signIn);
    }
    return;
  }
  document.getElementById('shop-sign-in')?.remove();
  if (role === next && host?.isConnected) return;
  role = next;
  host = document.createElement('div');
  host.id = 'shop-navigation';
  host.innerHTML = '<nav class="shop-nav" aria-label="Shop navigation"><div class="shop-nav__inner"><a class="shop-nav__back"></a><div class="shop-nav__primary"></div></div></nav>';
  const inner = host.querySelector('.shop-nav__inner');
  const primary = host.querySelector('.shop-nav__primary');
  const ids = role === 'technician' ? ['desktop','jobs','drafts'] :
    role === 'parts' ? ['desktop','inventory','lot'] : ['desktop','sales','calendar','intake','jobs'];
  const allowed = destinations.filter(item => item.roles.includes(role));
  for (const id of ids) primary.append(makeLink(allowed.find(item => item.id === id), 'shop-nav__item'));
  const secondary = allowed.filter(item => item.group && !ids.includes(item.id));
  if (secondary.length) {
    const details = document.createElement('details');
    details.className = 'shop-nav__more';
    details.innerHTML = '<summary>More</summary><div class="shop-nav__panel"></div>';
    const panel = details.querySelector('.shop-nav__panel');
    for (const name of new Set(secondary.map(item => item.group))) {
      const section = document.createElement('section'), title = document.createElement('h2');
      section.className = 'shop-nav__group';
      title.textContent = name;
      section.append(title, ...secondary.filter(item => item.group === name).map(item => makeLink(item, 'shop-nav__link')));
      panel.append(section);
    }
    inner.append(details);
  }
  const banner = document.querySelector('.test-banner, .employee-test-banner');
  if (banner) banner.after(host);
  else document.body.prepend(host);
  updateLocation();
}

document.addEventListener('employee-shop-role', setShopRole);
document.addEventListener('employee-device-locked', () => { host?.remove(); host = null; role = ''; });
document.addEventListener('click', event => {
  if (!host?.isConnected || event.defaultPrevented) return;
  const back = event.target.closest('.shop-nav__back');
  if (back && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
    // Re-evaluate at click time; the parent of a deep-linked media page loads asynchronously.
    const prior = previousShopEntry(role);
    event.preventDefault();
    if (prior) history.back();
    else location.assign(fallbackLink(role).href);
  }
  const details = host.querySelector('details[open]');
  if (details && (!details.contains(event.target) || event.target.closest('a'))) details.open = false;
}, true);
document.addEventListener('keydown', event => {
  const details = host?.querySelector('details[open]');
  if (event.key === 'Escape' && details) {
    details.open = false;
    details.querySelector('summary').focus();
  }
});
window.navigation?.addEventListener('currententrychange', updateLocation);
for (const event of ['popstate','pageshow','shop-route-change']) window.addEventListener(event, updateLocation);
setShopRole();

"""Click through the employee test app on Windows Chromium and Microsoft Edge."""
import argparse
import base64
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import html
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import tempfile
import time
from urllib.parse import parse_qs, urlsplit

if os.name != 'nt':
    raise SystemExit('This verification must run on Windows')

from playwright.sync_api import expect, sync_playwright

APP = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('employee_acceptance', APP / 'test/employee-e2e.py')
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NAV = 'Shop navigation'
WIDTHS = {'desktop': {'width': 1440, 'height': 1000}, 'phone-width': {'width': 390, 'height': 844}}
MISSING_ID = 2147483647
VOLATILE_ERRORS = re.compile(r'ERR_ABORTED|NS_BINDING_ABORTED')


def route_of(url):
    parts = urlsplit(url)
    query = parse_qs(parts.query)
    return parts.path, {key: values[0] for key, values in query.items()}


def safe_url(url):
    path, query = route_of(url)
    known = {'view', 'tab', 'job', 'workOrderId', 'checkin', 'queue', 'step', 'retailId', 'date', 'appointmentId', 'customerId', 'vehicleId'}
    params = [f'{key}={value}' for key, value in query.items() if key in known]
    return path + ('?' + '&'.join(params) if params else '')


def heading(page, name):
    return page.get_by_role('heading', name=name, exact=isinstance(name, str)).first


def navigation(page):
    return page.get_by_role('navigation', name=NAV, exact=True)


def more(page):
    return navigation(page).get_by_text('More', exact=True)


def response_for(page, path, method):
    return page.expect_response(
        lambda event: urlsplit(event.url).path == path and event.request.method == method
    )


def submit(page, form, path, *, method='POST', statuses=(200, 201)):
    with response_for(page, path, method) as event:
        form.locator('button[type=submit], button:not([type])').first.click()
    assert event.value.status in statuses, f'{method} {path} returned {event.value.status}'
    return event.value.json()


def open_summary(page, text):
    summary = page.locator('summary').filter(has_text=text)
    expect(summary).to_have_count(1)
    if not summary.evaluate('(el) => el.parentElement.open'):
        summary.click()
    return summary


def choose_destination(page, path, **parameters):
    """Find a real global link. Labels and grouping are checked independently."""
    nav = navigation(page)
    expect(nav).to_be_visible()
    links = nav.locator('a[data-shop-area]')
    for i, href in enumerate(links.evaluate_all('(items) => items.map(item => item.href)')):
        candidate, query = route_of(href)
        if candidate != path or any(query.get(key) != value for key, value in parameters.items()):
            continue
        if query != parameters:
            continue
        link = links.nth(i)
        if not link.is_visible():
            more(page).click()
        expect(link).to_be_visible()
        link.click()
        return
    available = [safe_url(href) for href in links.evaluate_all('(items) => items.map(item => item.href)')]
    raise AssertionError(f'Global navigation missing {path} {parameters}; available: {available}')


def in_app_back(page):
    nav = navigation(page)
    link = nav.get_by_role('link', name=re.compile(r'\bBack\b', re.I)).first
    if link.count() == 0:
        link = page.get_by_role('link', name=re.compile(r'^\s*(?:[←‹]\s*)?Back\b', re.I)).first
    expect(link).to_be_visible()
    link.click()


def note_fixture():
    return 'Fictional observation: neutral-speed vibration documented during audit.'


def png_payload(name, rgb):
    return {'name': name, 'mimeType': 'image/png', 'buffer': base64.b64decode(helpers.synthetic_png(rgb))}


class Observation:
    def __init__(self, base):
        self.host = urlsplit(base).netloc
        self.script_errors = []
        self.http_errors = []
        self.request_errors = []
        self.external_requests = []
        self.expected = set()
        self.expected_failures = set()
        self.expected_seen = set()

    def allow(self, path, *statuses):
        self.expected.update((path, status) for status in statuses)

    def allow_failure(self, path):
        self.expected_failures.add(path)

    def add(self, page):
        page.on('pageerror', lambda error: self.script_errors.append(str(error)))
        page.on('console', self.console)
        page.on('response', self.response)
        page.on('requestfailed', self.failed)
        page.on('request', self.request)

    def console(self, event):
        if event.type != 'error':
            return
        # Chromium emits a second, generic console message for HTTP errors.
        if event.text.startswith('Failed to load resource'):
            return
        if '/favicon' in event.location.get('url', ''):
            return
        self.script_errors.append(event.text)

    def response(self, event):
        path = route_of(event.url)[0]
        if event.status < 400 or not path or path.startswith('/favicon'):
            return
        entry = (path, event.status)
        if entry in self.expected:
            self.expected_seen.add(entry)
        else:
            self.http_errors.append(f'{event.request.method} {safe_url(event.url)} → HTTP {event.status}')

    def request(self, event):
        url = urlsplit(event.url)
        if url.scheme in {'http', 'https'} and url.netloc != self.host:
            self.external_requests.append(f'{event.method} {url.netloc}{url.path}')

    def failed(self, event):
        failure = event.failure or ''
        path = urlsplit(event.url).path
        if path in self.expected_failures:
            self.expected_seen.add((path, 'resource request interrupted'))
        elif not VOLATILE_ERRORS.search(failure) and not path.startswith('/favicon'):
            self.request_errors.append(f'{event.method} {safe_url(event.url)} → {failure}')

    def check(self):
        assert not self.script_errors, f'Browser JavaScript errors: {self.script_errors}'
        assert not self.http_errors, f'Unexpected HTTP errors: {self.http_errors}'
        assert not self.request_errors, f'Network errors: {self.request_errors}'
        assert not self.external_requests, f'App sent external requests: {self.external_requests}'


class Audit:
    def __init__(self, suite, output):
        self.suite = suite
        self.output = output
        self.screens = output / 'screenshots'
        self.screens.mkdir(parents=True, exist_ok=True)
        self.results = []
        self.evidence = {}
        self.case = None
        self.page = None
        self.observation = None
        self.channels = {}
        self.actions = []

    def redact(self, text):
        for account in getattr(self.suite, 'accounts', []):
            text = text.replace(account['password'], '[REDACTED]')
        text = re.sub(r'(?<=#)[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])', '[REDACTED]', text)
        return text[:2200]

    @contextmanager
    def session(self, browser, layout='desktop'):
        context = browser.new_context(
            viewport=WIDTHS[layout], has_touch=layout == 'phone-width',
            reduced_motion='reduce', service_workers='block',
        )
        self.page = context.new_page()
        self.observation.add(self.page)
        self.page.set_default_timeout(6500)
        try:
            yield self.page
            self.observation.check()
        except Exception:
            self.capture('failure-' + self.case, page=self.page, evidence=False)
            raise
        finally:
            context.close()
            self.page = None

    def login(self, page, key='owner'):
        account = next(account for account in self.suite.accounts if account['key'] == key)
        if key == 'parts':
            page.goto(self.suite.base + '/index.html?view=procurement', wait_until='domcontentloaded')
        else:
            page.goto(self.suite.base + '/employee.html', wait_until='domcontentloaded')
        page.locator('input[name=username]').fill(account['username'])
        page.locator('input[name=password]').fill(account['password'])
        page.get_by_role('button', name='Sign in', exact=True).click()
        expect(navigation(page)).to_be_visible()
        identity = page.get_by_text(account['displayName'], exact=key != 'parts').first
        expect(identity).to_be_visible()

    def capture(self, name, *, page=None, evidence=True):
        if page is None:
            page = self.page
        if page is None or page.is_closed():
            return
        filename = f'windows-navigation-{self.channel}-{name}.png'
        try:
            page.screenshot(path=self.screens / filename, animations='disabled', timeout=6000)
            if evidence:
                self.evidence.setdefault(self.channel, []).append((name, filename))
        except Exception:
            if evidence:
                raise

    def step(self, description, page=None):
        self.actions.append({
            'action': description,
            'destination': safe_url((page or self.page).url) if page or self.page else '',
        })

    def run(self, name, browser, scenario, layout='desktop'):
        self.case = name
        self.actions = []
        self.observation = Observation(self.suite.base)
        started = time.monotonic()
        result = {'browser': self.channel, 'viewport': layout, 'name': name}
        try:
            with self.session(browser, layout) as page:
                scenario(page)
            result['status'] = 'PASS'
            print(f'PASS {self.channel} {layout}: {name}', flush=True)
        except Exception as error:
            result.update(status='FAIL', detail=self.redact(str(error)))
            print(f'FAIL {self.channel} {layout}: {name}: {result["detail"]}', flush=True)
        finally:
            result['seconds'] = round(time.monotonic() - started, 2)
            result['steps'] = self.actions
            observed_errors = (self.observation.script_errors + self.observation.http_errors
                               + self.observation.request_errors + self.observation.external_requests)
            if observed_errors:
                result['observedErrors'] = [self.redact(error) for error in observed_errors]
            result['expectedErrors'] = [
                {'endpoint': path, 'result': status}
                for path, status in sorted(self.observation.expected_seen, key=str)
            ]
            self.results.append(result)
            self.report()

    def report(self):
        report = {
            'platform': os.name,
            'testData': 'Fresh independent fictional SQLite runtime; no production records or credentials.',
            'browsers': self.channels,
            'physicalDevice': False,
            'liveProviders': False,
            'checks': self.results,
        }
        (self.output / 'windows-navigation-report.json').write_text(
            json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8'
        )

    def fixture(self):
        customer, vehicles, job = self.suite.fixture('Fictional ' + self.channel + ' Navigation Customer')
        self.customer, self.vehicles, self.job = customer, vehicles, job
        self.suite.job_id = job
        self.document = self.suite.new_document(
            'diagnostic_authorization',
            'Perform the fictional navigation audit diagnostic inspection only.',
        )
        self.seed_guide = json.loads((self.suite.root / 'scenario-guide.json').read_text(encoding='utf-8'))
        for role in ('manager', 'advisor', 'parts'):
            account = {
                'key': role, 'username': f'navigation-{role}',
                'displayName': f'Fictional Navigation {role.title()}',
                'password': secrets.token_urlsafe(24), 'role': role,
            }
            self.suite.accounts.append(account)
            self.suite.owner.call('/api/users', 'POST', account, 201)

    def no_overflow(self, page, control=None):
        sizes = page.evaluate("""() => ({
            viewport: document.documentElement.clientWidth,
            document: document.documentElement.scrollWidth,
            body: document.body.scrollWidth
        })""")
        assert max(sizes['document'], sizes['body']) <= sizes['viewport'] + 1, sizes
        if control is not None:
            box = control.bounding_box()
            assert box and box['x'] >= -1 and box['x'] + box['width'] <= sizes['viewport'] + 1, box

    def settled(self, page):
        expect(navigation(page)).to_be_visible()
        expect(page.locator('#page-startup-recovery')).not_to_be_visible()
        expect(page.get_by_text('Employee access protected', exact=True)).not_to_be_visible()
        expect(navigation(page).locator('a[data-shop-area][aria-current="page"]')).to_have_count(1)

    def open_job(self, page):
        choose_destination(page, '/employee.html', view='jobs')
        expect(heading(page, 'My Jobs')).to_be_visible()
        page.locator(f'[data-job="{self.job}"]').click()
        expect(page.locator('#job-note')).to_be_visible()

    def sheet(self, browser):
        selection = self.evidence.get(self.channel, [])
        if not selection:
            return
        context = browser.new_context(viewport={'width': 1440, 'height': 1000})
        try:
            page = context.new_page()
            items = []
            for label, filename in selection:
                data = base64.b64encode((self.screens / filename).read_bytes()).decode()
                items.append(
                    f'<figure><figcaption>{html.escape(label.replace("-", " ").title())}</figcaption>'
                    f'<img src="data:image/png;base64,{data}" alt=""></figure>'
                )
            page.set_content(
                '<!doctype html><meta charset="utf-8"><style>'
                'body{background:#e8edf4;color:#13263d;margin:24px;font:600 16px system-ui}'
                'h1{font-size:24px;margin:0 0 14px}main{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}'
                'figure{margin:0;padding:10px;background:white;border-radius:9px}'
                'figcaption{margin:0 0 8px}img{display:block;width:100%;height:275px;object-fit:contain;'
                'object-position:top;background:#111c29}</style>'
                f'<h1>Windows navigation · {html.escape(self.channel)}</h1><main>'
                + ''.join(items) + '</main>'
            )
            page.locator('img').evaluate_all('(images) => Promise.all(images.map(img => img.decode()))')
            page.screenshot(path=self.screens / f'windows-navigation-{self.channel}-contact-sheet.png', full_page=True)
        finally:
            context.close()

    def primary(self, page, expected):
        self.settled(page)
        nav = navigation(page)
        links = nav.locator('.shop-nav__primary a')
        expect(links).to_have_text(expected)
        order = nav.evaluate(r"""(nav) => [...nav.querySelectorAll('.shop-nav__primary a, .shop-nav__more summary')]
            .map(item => item.textContent.trim().replace(/\s+/g, ' '))""")
        has_more = nav.locator('.shop-nav__more').count() > 0
        assert order == expected + (['More'] if has_more else []), order
        self.no_overflow(page, nav)
        for link in links.all():
            box = link.bounding_box()
            assert box and box['height'] >= 43, 'Primary link lacks a 44-pixel touch target'
        return [safe_url(href) for href in nav.locator('a[data-shop-area]').evaluate_all('(links) => links.map(a => a.href)')]

    def desk_navigation(self, page):
        self.login(page)
        primary = ['Shop desktop', 'Sales / POS', 'Calendar', 'Check in', 'Jobs']
        self.primary(page, primary)
        choose_destination(page, '/desktop.html')
        expect(page.get_by_role('link', name='Open Sales / POS', exact=True)).to_be_visible()
        self.primary(page, primary)
        self.capture('desktop-launcher' if page.viewport_size['width'] > 400 else 'phone-launcher')
        self.step('Open Shop desktop from global navigation')
        toggle = more(page)
        toggle.focus()
        expect(toggle).to_be_focused()
        page.keyboard.press('Enter')
        expect(navigation(page).locator('.shop-nav__more')).to_have_attribute('open', '')
        self.no_overflow(page, navigation(page))
        self.capture('desktop-more' if page.viewport_size['width'] > 400 else 'phone-more')
        page.keyboard.press('Enter')
        expect(navigation(page).locator('.shop-nav__more[open]')).to_have_count(0)
        self.step('Open and close More with the keyboard')
        page.get_by_role('link', name='Open Sales / POS', exact=True).click()
        expect(page.locator('#newRetail')).to_be_visible()
        self.primary(page, primary)
        self.step('Open counter sales from the desktop primary action')
        page.go_back(wait_until='domcontentloaded')
        expect(page.get_by_role('link', name='Open Calendar', exact=True)).to_be_visible()
        self.primary(page, primary)
        page.go_forward(wait_until='domcontentloaded')
        expect(heading(page, 'Counter Sales & Special Orders')).to_be_visible()
        self.primary(page, primary)
        self.step('Browser Back and Forward restore desktop and sales')
        choose_destination(page, '/shop-ops.html', tab='schedule')
        expect(page.locator('#newAppointment')).to_be_visible()
        self.primary(page, primary)
        self.step('Open Calendar directly from the same navigation on Sales')
        in_app_back(page)
        expect(heading(page, 'Counter Sales & Special Orders')).to_be_visible()
        self.primary(page, primary)
        self.step('Use visible Back to return from Calendar to Sales')
        choose_destination(page, '/employee.html', view='intake')
        expect(heading(page, 'New customer intake')).to_be_visible()
        self.primary(page, primary)
        self.step('Open the walk-in check-in from a different workflow')
        choose_destination(page, '/employee.html', view='jobs')
        expect(page.locator(f'[data-job="{self.job}"]')).to_be_visible()
        self.primary(page, primary)
        self.step('Open Jobs from intake through the persistent navigation')

    def desk_directory(self, page):
        self.login(page)
        menus = list(navigation(page).locator('.shop-nav__more a[data-shop-area]').evaluate_all(
            '(links) => links.map(link => [link.textContent.trim(), link.getAttribute("href")])'
        ))
        assert menus, 'Owner More has no destinations'
        checks = {
            ('/', 'dashboard'): lambda: heading(page, 'Today'),
            ('/index.html', 'dashboard'): lambda: heading(page, 'Today'),
            ('/', 'customers'): lambda: heading(page, 'Customers'),
            ('/index.html', 'customers'): lambda: heading(page, 'Customers'),
            ('/', 'vehicles'): lambda: heading(page, 'Vehicles & Units'),
            ('/index.html', 'vehicles'): lambda: heading(page, 'Vehicles & Units'),
            ('/index.html', 'workorders'): lambda: page.locator('#list a.job-link').first,
            ('/', 'payments'): lambda: heading(page, 'Payment Ledger'),
            ('/index.html', 'payments'): lambda: heading(page, 'Payment Ledger'),
            ('/', 'employees'): lambda: heading(page, 'Employees & Access'),
            ('/index.html', 'employees'): lambda: heading(page, 'Employees & Access'),
            ('/', 'hardware'): lambda: heading(page, 'POS Hardware & Tax'),
            ('/index.html', 'hardware'): lambda: heading(page, 'POS Hardware & Tax'),
            ('/', 'security'): lambda: heading(page, 'Shop access and employee recovery'),
            ('/index.html', 'security'): lambda: heading(page, 'Shop access and employee recovery'),
            ('/', 'procurement'): lambda: heading(page, 'Parts Command Center'),
            ('/index.html', 'procurement'): lambda: heading(page, 'Parts Command Center'),
            ('/employee.html', 'queues'): lambda: page.locator('[data-queue]').first,
            ('/employee.html', 'drafts'): lambda: heading(page, 'Device drafts'),
            ('/calendar-arrivals.html', ''): lambda: heading(page, 'Prepare scheduled arrivals'),
            ('/calendar-setup.html', ''): lambda: heading(page, 'Connect the shop Google Calendar'),
            ('/shop-management.html', ''): lambda: heading(page, 'Purchasing policy'),
            ('/shop-management.html', 'purchasing'): lambda: heading(page, 'Purchasing policy'),
            ('/shop-management.html', 'receiving'): lambda: page.locator('#lookup'),
            ('/shop-management.html', 'communications'): lambda: page.locator('#consent'),
            ('/shop-management.html', 'schedule'): lambda: page.locator('#appointment'),
            ('/shop-management.html', 'connections'): lambda: page.locator('#content .management-grid').first,
            ('/shop-reports.html', ''): lambda: page.locator('#report .report-metrics'),
            ('/accounting.html', ''): lambda: page.locator('#closeForm'),
            ('/billing.html', ''): lambda: page.locator('#jobs option').nth(1),
            ('/launch.html', ''): lambda: heading(page, 'Shop control center'),
            ('/legacy.html', ''): lambda: page.locator('h1:visible').first,
            ('/owner.html', ''): lambda: page.locator('h1:visible').first,
            ('/shop-ops.html', ''): lambda: heading(page, 'Ready for Pickup · Paid'),
            ('/shop-ops.html', 'overview'): lambda: heading(page, 'Ready for Pickup · Paid'),
            ('/shop-ops.html', 'retail'): lambda: page.locator('#newRetail'),
            ('/shop-ops.html', 'lot'): lambda: page.locator('#filterLot'),
            ('/shop-ops.html', 'customers'): lambda: page.locator('#searchChecked'),
            ('/shop-ops.html', 'carts'): lambda: heading(page, 'Retail Customer Parts · Consolidated Supplier Carts'),
            ('/shop-ops.html', 'schedule'): lambda: page.locator('#newAppointment'),
            ('/shop-ops.html', 'risk'): lambda: heading(page, 'Unbilled Repair Purchasing'),
            ('/shop-ops.html', 'stock'): lambda: heading(page, 'Physical Inventory On Hand'),
            ('/shop-ops.html', 'readiness'): lambda: heading(page, 'Live Operational Readiness'),
        }
        failures = []
        for label, href in menus:
            path, query = route_of(href)
            target = query.get('view', query.get('tab', ''))
            try:
                choose_destination(page, path, **query)
                if (path, target) in checks:
                    probe = checks[path, target]()
                    if path == '/billing.html':
                        expect(probe).to_be_attached()
                    else:
                        expect(probe).to_be_visible()
                else:
                    expect(page.locator('h1:visible').first).to_be_visible()
                self.settled(page)
                assert not page.get_by_role('heading', name=re.compile(
                    r'^(?:Unable to load|Connection needed|Work order unavailable)'
                )).count(), f'Failed to render {safe_url(page.url)}'
                self.step(f'Open More → {label}')
                if target in {'payments', 'employees'}:
                    self.capture(target)
            except Exception as error:
                failures.append(f'{label} {href}: {self.redact(str(error))[:350]}')
                if not navigation(page).is_visible():
                    page.goto(self.suite.base + '/employee.html', wait_until='domcontentloaded')
                    expect(navigation(page)).to_be_visible()
        assert not failures, '\n'.join(failures)

    def classic_workspace(self, page):
        self.login(page)
        choose_destination(page, '/', view='customers')
        search = page.locator('#customerSearch')
        expect(search).to_be_visible()
        with response_for(page, '/api/pos/customers', 'GET'):
            search.fill(self.customer['name'])
        page.locator(f'[data-customer="{self.customer["id"]}"]').click()
        expect(heading(page, self.customer['name'])).to_be_visible()
        customer_url = safe_url(page.url)
        for vehicle in self.vehicles:
            expect(page.locator(f'[data-unit="{vehicle["id"]}"]')).to_be_visible()
        page.locator(f'[data-unit="{self.vehicles[0]["id"]}"]').click()
        expect(page.locator('#unitEdit')).to_be_visible()
        expect(page.locator('#unitEdit [name=vin]')).to_have_value(self.vehicles[0]['vin'])
        page.go_back()
        expect(heading(page, self.customer['name'])).to_be_visible()
        assert safe_url(page.url) == customer_url, safe_url(page.url)
        page.go_forward()
        expect(page.locator('#unitEdit')).to_be_visible()
        page.locator('#unitBack').click()
        expect(heading(page, self.customer['name'])).to_be_visible()
        page.locator('#backCustomers').click()
        expect(search).to_have_value(self.customer['name'])
        self.step('Search, open a two-machine customer, verify correct VIN and return to the filtered list')

        choose_destination(page, '/index.html', view='workorders')
        page.locator(f'#list a.job-link[href*="workOrderId={self.job}"]').click()
        expect(page.locator('#jobWorkspace')).to_be_visible()
        for tab in ('estimate', 'work', 'parts', 'payments', 'history'):
            page.locator(f'#job-tab-{tab}').click()
            expect(page.locator(f'#job-panel-{tab}')).to_be_visible()
            expect(page.locator(f'#job-tab-{tab}')).to_have_attribute('aria-selected', 'true')
            assert route_of(page.url)[1].get('tab') == tab, safe_url(page.url)
            self.step(f'Open contextual work-order tab {tab}')
        page.go_back()
        expect(page.locator('#job-panel-payments')).to_be_visible()
        page.go_forward()
        expect(page.locator('#job-panel-history')).to_be_visible()
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#job-panel-history')).to_be_visible()
        page.locator('#job-tab-overview').click()
        expect(page.locator('#job-panel-overview')).to_be_visible()
        self.capture('classic-work-order')
        page.locator('#back').click()
        expect(page.locator('#list a.job-link').first).to_be_visible()
        self.step('Work-order Back, Forward, refresh and explicit list return restore context')

    def frontdesk(self, page):
        self.login(page, 'frontdesk')
        routes = self.primary(page, ['Shop desktop', 'Sales / POS', 'Calendar', 'Check in', 'Jobs'])
        forbidden = {'employees', 'security'}
        assert not any(route_of(href)[1].get('view') in forbidden for href in routes), routes
        assert '/launch.html' not in routes and '/shop-reports.html' not in routes, routes
        choose_destination(page, '/employee.html', view='queues')
        expect(page.locator('[data-queue]').first).to_be_visible()
        queue_links = page.locator('[data-queue]')
        assert queue_links.count() >= 7, 'Expected the seven actionable front-desk queue views'
        for queue in queue_links.evaluate_all('(items) => items.map(x => x.dataset.queue)'):
            page.locator(f'[data-queue="{queue}"]').click()
            expect(page.locator(f'[data-queue="{queue}"]')).to_have_attribute(
                'aria-current', re.compile(r'page|true|location')
            )
        last_queue = safe_url(page.url)
        page.go_back()
        assert safe_url(page.url) != last_queue, 'Queue changes did not create a Back entry'
        expect(heading(page, 'Front desk')).to_be_visible()
        page.go_forward()
        expect(heading(page, 'Front desk')).to_be_visible()
        assert safe_url(page.url) == last_queue, 'Browser Forward did not restore the queue'
        self.step('Front desk queue controls preserve real browser history')

        choose_destination(page, '/employee.html', view='intake')
        expect(page.locator('#intake-search')).to_be_visible()
        form = page.locator('#intake-search')
        form.locator('[name=query]').fill(self.customer['name'])
        form.get_by_role('button', name='Search', exact=True).click()
        page.locator(f'[data-customer="{self.customer["id"]}"]').click()
        expect(heading(page, '2. Confirm exact machine')).to_be_visible()
        for unit in self.vehicles:
            expect(page.locator(f'[data-vehicle="{unit["id"]}"]')).to_be_visible()
        page.locator(f'[data-vehicle="{self.vehicles[1]["id"]}"]').click()
        details = page.locator('#intake-complaint')
        expect(details).to_be_visible()
        expect(details.locator('[name=diagnostic_mode]')).to_have_value('diagnostic')
        details.locator('[name=complaint]').fill('Fictional complaint: winch issue only; no diagnostics requested.')
        details.locator('[name=diagnostic_mode]').select_option('specific_work')
        details.get_by_role('button', name='Review intake', exact=True).click()
        expect(page.locator('#employee-status')).to_contain_text('Describe the specific work')
        details.locator('[name=requestedWork]').fill('Replace the fictional winch fairlead with the customer-supplied part.')
        details.locator('[name=assigned_user_id]').select_option(str(self.suite.tech_id))
        details.locator('[name=lotLocation]').select_option('Front lot')
        details.locator('[name=keysTag]').fill('NAV-FICTIONAL-KEYS')
        details.locator('[name=notes]').fill('Fictional unit photo exercise; accessory shown is the winch fairlead.')
        details.get_by_role('button', name='Review intake', exact=True).click()
        expect(heading(page, '4. Confirm intake')).to_be_visible()
        self.capture('frontdesk-intake')
        with response_for(page, '/api/pos/work-orders', 'POST') as created:
            page.locator('#intake-save').click()
        assert created.value.status == 201, f'Intake save returned {created.value.status}'
        work_id = created.value.json()['id']
        expect(heading(page, 'Work order saved')).to_be_visible()
        self.step('Search returning customer, choose the second unit and save specific-work intake')
        page.locator(f'a[href="/vehicle-checkin.html?workOrderId={work_id}"]').click()
        expect(page.locator('#checkinForm')).to_be_visible()
        self.settled(page)
        condition = page.locator('#checkinForm')
        expect(condition.locator('[name=keysTag]')).to_have_value('NAV-FICTIONAL-KEYS')
        condition.locator('[name=conditionNotes]').fill('Fictional left-side scuff documented before service.')
        page.locator('#saveDraft').click()
        expect(page.locator('#checkinStatus')).to_contain_text(re.compile(r'draft.*saved|saved draft', re.I))
        expect(page.get_by_role('link', name=re.compile('walk-around video', re.I))).to_be_visible()
        page.get_by_role('link', name=re.compile('walk-around video', re.I)).click()
        expect(heading(page, 'Vehicle walk-around evidence')).to_be_visible()
        vin = page.locator('[data-form=vin]')
        expect(vin).to_be_visible()
        self.settled(page)
        expect(page.locator('[data-saved=vin]')).to_contain_text('Required evidence not saved yet')
        vin.locator('[name=file]').set_input_files(png_payload('fictional-vin.png', (30, 80, 140)))
        expect(page.locator('[data-pending=vin]')).to_contain_text('NOT accepted')
        vin.get_by_role('button', name='Save / retry photo', exact=True).click()
        expect(page.locator('[data-saved=vin]')).to_contain_text('Saved by server')
        self.capture('arrival-evidence')
        self.step('Save a condition draft, queue a fictional VIN photo, and verify server acceptance')
        page.go_back(wait_until='domcontentloaded')
        expect(condition.locator('[name=conditionNotes]')).to_have_value('Fictional left-side scuff documented before service.')
        self.settled(page)
        page.go_forward(wait_until='domcontentloaded')
        expect(page.locator('[data-saved=vin]')).to_contain_text('Saved by server')
        self.settled(page)
        self.step('Browser Back and Forward preserve condition values and the saved evidence')
        page.get_by_role('link', name='Return to condition check-in', exact=True).click()
        expect(condition).to_be_visible()
        self.step('Use the visible condition check-in return link')

    def technician(self, page):
        self.login(page, 'technician')
        expected = ['Shop desktop', 'My Jobs', 'Device drafts']
        routes = self.primary(page, expected)
        assert not navigation(page).locator('.shop-nav__more').count(), 'Technician menu contains an empty More'
        assert not any(re.search(r'payments|employees|retail|schedule|accounting', href) for href in routes), routes
        expect(heading(page, 'My Jobs')).to_be_visible()
        other = self.seed_guide['jobs']['otherTechnicianJob']['id']
        expect(page.locator(f'[data-job="{other}"]')).to_have_count(0)
        expect(page.locator(f'[data-job="{self.job}"]')).to_be_visible()
        self.capture('technician-jobs')
        self.step('Technician lands on assigned My Jobs and sees only technician navigation')
        self.open_job(page)
        expect(page.locator('#job-documents')).not_to_be_visible()
        expect(page.locator('#job-pickup')).to_have_count(0)
        sections = page.locator('[data-job-section-link]')
        expect(sections.first).to_be_visible()
        ids = sections.evaluate_all('(buttons) => buttons.slice(0, 2).map(button => button.dataset.jobSectionLink)')
        assert len(ids) == 2, 'Job detail must have actionable sections'
        for item in ids:
            page.locator(f'[data-job-section-link="{item}"]').click()
            expect(page).to_have_url(re.compile('#'+re.escape(item)+r'$'))
        page.go_back()
        expect(page).to_have_url(re.compile('#'+re.escape(ids[0])+r'$'))
        page.go_forward()
        expect(page).to_have_url(re.compile('#'+re.escape(ids[1])+r'$'))
        self.step('Technician job section shortcuts are restored by Back and Forward')
        form = page.locator('#job-note')
        form.locator('[name=body]').fill(note_fixture())
        submit(page, form, f'/api/employee/jobs/{self.job}/notes')
        expect(page.locator('#employee-status')).to_contain_text('Note accepted')
        expect(page.get_by_text(note_fixture(), exact=True)).to_be_visible()
        self.step('Save an internal technician finding without customer-facing activity')

        form = page.locator('#job-parts')
        open_summary(page, 'Parts requests')
        form.locator('[name=description]').fill('Fictional audit impeller fixture')
        form.locator('[name=partNumber]').fill('FAKE-NAV-001')
        form.locator('[name=reason]').fill('Check fictional clearance before authorizing a quote.')
        submit(page, form, f'/api/employee/jobs/{self.job}/parts-requests')
        expect(page.locator('#employee-status')).to_contain_text('No supplier order was placed')
        open_summary(page, 'Quoted labor')
        form = page.locator('#labor-exception')
        form.locator('[name=hours]').fill('0.75')
        form.locator('[name=reason]').fill('Fictional corroded fastener requires extra inspection and clearance.')
        submit(page, form, f'/api/employee/jobs/{self.job}/notes')
        expect(page.locator('#employee-status')).to_contain_text('not authorized or billed')
        expect(page.locator('#job-time')).to_have_count(0)
        self.step('Request a part and additional quoted hours without ordering or billing')
        open_summary(page, 'Quality control')
        page.locator(f'a[href="/completion-evidence.html?job={self.job}"]').click()
        expect(page.locator('#completion-upload')).to_be_visible()
        self.settled(page)
        page.locator('#completion-caption').fill('Fictional QC photo attachment')
        page.locator('#completion-photos').set_input_files(png_payload('fictional-qc.png', (70, 110, 60)))
        expect(page.locator('#completion-queue')).to_contain_text('NOT server-saved')
        page.locator('#completion-upload').click()
        expect(page.locator('#completion-saved')).to_contain_text('Fictional QC photo attachment')
        expect(page.locator('#completion-queue')).to_contain_text('No queued uploads')
        self.capture('technician-qc-evidence')
        self.step('Open QC evidence from its job, upload a fictional photo and verify retained evidence')
        page.go_back(wait_until='domcontentloaded')
        expect(page.locator('#job-note')).to_be_visible()
        self.settled(page)
        page.go_forward(wait_until='domcontentloaded')
        expect(page.locator('#completion-saved')).to_contain_text('Fictional QC photo attachment')
        page.get_by_role('link', name='Return to job and QC', exact=True).click()
        expect(page.locator('#job-note')).to_be_visible()
        choose_destination(page, '/employee.html', view='drafts')
        expect(heading(page, 'Device drafts')).to_be_visible()
        self.step('Return from QC evidence, then review technician device drafts')

    def owner_phone(self, page):
        self.login(page)
        choose_destination(page, '/owner.html')
        expect(page.locator('#jobs')).to_be_visible()
        self.settled(page)
        page.locator('#jobs').click()
        expect(heading(page, 'Work Orders')).to_be_visible()
        page.locator(f'[data-job="{self.job}"]').click()
        expect(heading(page, self.customer['name'])).to_be_visible()
        self.settled(page)
        self.capture('owner-phone-job')
        page.go_back(wait_until='domcontentloaded')
        expect(heading(page, 'Work Orders')).to_be_visible()
        page.go_forward(wait_until='domcontentloaded')
        expect(heading(page, self.customer['name'])).to_be_visible()
        page.locator('[data-owner-parent]').first.click()
        expect(heading(page, 'Work Orders')).to_be_visible()
        self.step('Owner phone: open a job from Work Orders and verify browser and visible return controls')
        page.locator('[data-owner-parent]').first.click()
        expect(page.locator('#orders')).to_be_visible()
        page.locator('#orders').click()
        expect(heading(page, 'Supplier Carts')).to_be_visible()
        page.go_back(wait_until='domcontentloaded')
        expect(page.locator('#orders')).to_be_visible()
        page.go_forward(wait_until='domcontentloaded')
        expect(heading(page, 'Supplier Carts')).to_be_visible()
        self.step('Owner phone: open Supplier Carts and restore the list with Back and Forward')

    def private_signing(self, page):
        self.login(page, 'frontdesk')
        self.open_job(page)
        open_summary(page, 'Customer signatures')
        page.locator('#load-documents').click()
        page.locator(f'[data-handoff="{self.document["id"]}"]').click()
        page.locator(f'[data-start-handoff="{self.document["id"]}"]').click()
        expect(page.locator('#signature-form')).to_be_visible()
        token = urlsplit(page.url).fragment
        assert token, 'Private signing did not receive a document capability'
        expect(navigation(page)).to_have_count(0)
        expect(page.locator('#document')).to_contain_text('Perform the fictional navigation audit diagnostic inspection only.')
        expect(page.locator('#job-note')).to_have_count(0)
        self.capture('private-signing')
        self.step('Start a private handoff for the exact diagnostic document')
        customer_tab = page.context.new_page()
        self.observation.add(customer_tab)
        self.observation.allow('/api/users', 423)
        self.observation.allow('/api/employee/jobs', 423)
        for path in ('/api/users', '/api/employee/jobs'):
            status = page.evaluate('async (path) => (await fetch(path)).status', path)
            assert status == 423, f'Signing device could access staff data at {path}'
        customer_tab.goto(self.suite.base + '/?view=employees', wait_until='domcontentloaded')
        expect(customer_tab.locator('#employee-login')).to_be_visible()
        expect(navigation(customer_tab)).to_have_count(0)
        expect(heading(customer_tab, 'Employees & Access')).to_have_count(0)
        customer_tab.close()
        page.bring_to_front()
        self.step('Block staff menus, staff deep links and two staff APIs from the signing device')

        page.locator('#signer-name').fill(self.customer['name'])
        page.locator('#signer-authority').select_option(label='Owner of the unit')
        page.locator('[name="signature-method"][value=typed]').check()
        page.locator('#typed-signature').fill(self.customer['name'])
        page.locator('#agree').check()
        page.locator('#accept').click()
        expect(page.locator('#receipt')).to_be_visible()
        expect(page.locator('#document')).not_to_be_visible()
        with page.expect_download() as event:
            page.locator('#download-pdf').click()
        target = self.suite.root / 'windows-navigation-fictional-signing.pdf'
        event.value.save_as(target)
        assert target.read_bytes().startswith(b'%PDF-'), 'Signing receipt download was not a PDF'
        self.capture('signed-receipt')
        page.locator('#finish').click()
        expect(page.locator('#ended')).to_be_visible()
        expect(page.locator('#signature-form')).not_to_be_visible()
        self.suite.public.call('/api/employee/signing/session', token=token, expect=410)
        self.step('Sign via the typed option, download the real PDF, and verify the used session expired')
        page.go_back(wait_until='domcontentloaded')
        staff_access = page.locator('#employee-login, #employee-device-access-guard').filter(visible=True)
        expect(staff_access.first).to_be_visible()
        expect(navigation(page)).to_have_count(0)
        expect(page.locator('#job-note')).to_have_count(0)
        page.go_forward(wait_until='domcontentloaded')
        expect(page.locator('#ended')).to_be_visible()
        self.step('Browser history cannot recover staff data or the expired customer document')

    def denied_and_fallback(self, page):
        expect(navigation(page)).not_to_be_visible()
        page.goto(self.suite.base + '/employee-signing.html', wait_until='domcontentloaded')
        expect(page.locator('#ended')).to_be_visible()
        expect(navigation(page)).to_have_count(0)
        self.step('Opening an old signing address shows the closed customer screen')
        self.login(page, 'technician')
        other = self.seed_guide['jobs']['otherTechnicianJob']['id']
        failed_job = f'/api/employee/jobs/{other}'
        self.observation.allow(failed_job, 403, 404)
        page.goto(self.suite.base + f'/employee.html?job={other}', wait_until='domcontentloaded')
        expect(heading(page, re.compile(r'Work order unavailable|My Jobs'))).to_be_visible()
        expect(page.locator('#job-note')).to_have_count(0)
        expect(page.get_by_text('INTERNAL OTHER TECH', exact=False)).to_have_count(0)
        self.settled(page)
        self.step('An unassigned work-order URL never exposes the other technician’s records')
        self.observation.allow('/api/users', 403)
        actual = page.evaluate("async () => (await fetch('/api/users')).status")
        assert actual == 403, 'Technician employee-administration request was not denied'
        page.goto(self.suite.base + '/?view=employees', wait_until='domcontentloaded')
        expect(navigation(page)).to_be_visible()
        expect(heading(page, 'Employees & Access')).to_have_count(0)
        expect(page.locator('#addEmployee')).to_have_count(0)
        self.settled(page)
        self.step('A technician cannot open Employees through a direct URL or staff API')

        direct = page.context.new_page()
        self.observation.add(direct)
        try:
            direct.goto(self.suite.base + '/completion-evidence.html', wait_until='domcontentloaded')
            expect(direct.locator('#completion-status')).to_contain_text('Open evidence from a saved job')
            self.settled(direct)
            expect(navigation(direct).locator('.shop-nav__back')).to_have_text('Back to jobs')
            in_app_back(direct)
            expect(heading(direct, 'My Jobs')).to_be_visible()
            self.step('Missing QC context in a fresh tab offers a deterministic Back route', direct)
        finally:
            direct.close()
        self.observation.allow(f'/api/employee/jobs/{MISSING_ID}', 403, 404)
        page.goto(self.suite.base + f'/employee.html?job={MISSING_ID}', wait_until='domcontentloaded')
        expect(heading(page, re.compile(r'Work order unavailable|My Jobs'))).to_be_visible()
        expect(page.locator('#job-note')).to_have_count(0)
        self.settled(page)
        self.step('A nonexistent work order recovers without a blank window')

    def operations(self, page):
        self.login(page)
        choose_destination(page, '/shop-ops.html', tab='retail')
        local = page.get_by_role('navigation', name='Shop operations', exact=True)
        expect(local).to_be_visible()
        ready = {
            'overview': lambda: heading(page, 'Ready for Pickup · Paid'),
            'lot': lambda: page.locator('#filterLot'),
            'customers': lambda: page.locator('#searchChecked'),
            'retail': lambda: heading(page, 'Counter Sales & Special Orders'),
            'carts': lambda: heading(page, 'Retail Customer Parts · Consolidated Supplier Carts'),
            'schedule': lambda: page.locator('#newAppointment'),
            'risk': lambda: heading(page, 'Unbilled Repair Purchasing'),
            'stock': lambda: heading(page, 'Physical Inventory On Hand'),
            'readiness': lambda: heading(page, 'Live Operational Readiness'),
        }
        for tab, target in ready.items():
            local.locator(f'[data-tab="{tab}"]').click()
            expect(target()).to_be_visible()
            expect(local.locator(f'[data-tab="{tab}"]')).to_have_attribute('aria-current', 'page')
            self.settled(page)
            self.step(f'Open Shop Operations → {tab}')
        page.go_back(wait_until='domcontentloaded')
        expect(ready['stock']()).to_be_visible()
        page.go_forward(wait_until='domcontentloaded')
        expect(ready['readiness']()).to_be_visible()
        self.step('Browser Back and Forward restore Inventory and Readiness')

        local.locator('[data-tab=retail]').click()
        form = page.locator('#newRetail')
        expect(form).to_be_visible()
        form.locator('[name=customerId]').select_option(str(self.customer['id']))
        order = submit(page, form, '/api/shop/retail-orders')['order']
        detail = page.locator('#retailDetail')
        expect(detail).to_contain_text(order['invoice_number'])
        form = page.locator('#retailAdd')
        for name, value in {
            'description': 'Fictional navigation retail line', 'requestedSku': 'NAV-SYNTHETIC-SKU',
            'quantity': '1', 'unitCost': '10.00', 'unitPrice': '21.00',
        }.items():
            form.locator(f'[name={name}]').fill(value)
        submit(page, form, f'/api/shop/retail-orders/{order["id"]}/lines')
        expect(detail).to_contain_text('Fictional navigation retail line')
        self.capture('counter-sale')
        self.step('Create a local fictional counter sale and retain its product line')
        page.locator('[data-counter-list]').click()
        expect(page.locator(f'[data-retail="{order["id"]}"]')).to_be_visible()
        page.go_back(wait_until='domcontentloaded')
        expect(detail).to_contain_text('Fictional navigation retail line')
        page.go_forward(wait_until='domcontentloaded')
        expect(page.locator(f'[data-retail="{order["id"]}"]')).to_be_visible()
        self.step('Counter sale Return, browser Back and Forward restore the sale and directory')

        local.locator('[data-tab=lot]').click()
        expect(page.locator('#filterLot')).to_be_visible()
        page.locator('#filterLot').fill('definitely-no-fictional-vehicle-matches')
        expect(page.locator('#lotList')).to_contain_text('No matching vehicles')
        self.step('Use the Lot filter and verify its usable empty state')

    def scheduling(self, page):
        self.login(page, 'frontdesk')
        choose_destination(page, '/shop-ops.html', tab='schedule')
        form = page.locator('#newAppointment')
        expect(form).to_be_visible()
        day = (datetime.now(timezone.utc) + timedelta(days=1)).date().isoformat()
        form.locator('[name=customerId]').select_option(str(self.customer['id']))
        form.locator('[name=title]').fill('Fictional navigation schedule appointment')
        form.locator('[name=startsAt]').fill(f'{day}T11:00')
        form.locator('[name=endsAt]').fill(f'{day}T11:30')
        form.locator('[name=notes]').fill('Synthetic scheduling workflow, saved locally.')
        result = submit(page, form, '/api/shop/schedule')
        expect(page.get_by_text('Fictional navigation schedule appointment', exact=False).first).to_be_visible()
        self.capture('schedule')
        self.step('Save a fictional local appointment without opening Google OAuth')
        page.get_by_role('link', name='Prepare scheduled check-ins', exact=True).click()
        expect(page.locator('#arrivalDate')).to_be_visible()
        self.settled(page)
        page.locator('#arrivalDate [name=date]').fill(day)
        page.locator('#arrivalDate button').first.click()
        expect(page.locator(f'[data-appointment="{result["id"]}"]')).to_contain_text('Fictional navigation schedule appointment')
        self.step('Find the exact saved appointment in Scheduled Arrivals on its Phoenix date')
        page.go_back(wait_until='domcontentloaded')
        expect(form).to_be_visible()
        self.settled(page)
        page.go_forward(wait_until='domcontentloaded')
        expect(page.locator('#arrivalDate [name=date]')).to_have_value(day)
        self.step('Browser Back returns to Calendar and Forward restores the selected Arrivals date')
        page.go_back(wait_until='domcontentloaded')
        expect(form).to_be_visible()
        review_href = f'/shop-management.html?tab=schedule&appointmentId={result["id"]}'
        page.locator(f'a[href="{review_href}"]').click()
        expect(page.locator('#appointment [name=id]')).to_have_value(str(result['id']))
        expect(page.locator('#appointment [name=startsAt]')).to_have_value(f'{day}T11:00')
        self.step('Review the exact appointment from Calendar with the saved Phoenix start time')

    def management(self, page):
        self.login(page)
        destinations = navigation(page).locator('a[data-shop-area][href^="/shop-management.html"]')
        expect(destinations.first).to_be_attached()
        path, query = route_of(destinations.first.get_attribute('href'))
        choose_destination(page, path, **query)
        tabs = page.get_by_role('navigation', name='Management areas', exact=True)
        expect(tabs).to_be_visible()
        for key, control in [
            ('purchasing', heading(page, 'Purchasing policy')), ('receiving', page.locator('#lookup')),
            ('communications', page.locator('#consent')), ('schedule', page.locator('#appointment')),
            ('connections', page.locator('#content .management-grid').first),
        ]:
            tab = tabs.locator(f'[data-tab="{key}"]')
            tab.click()
            expect(tab).to_have_attribute('aria-current', 'page')
            expect(control).to_be_visible()
            self.settled(page)
            self.step(f'Open Management → {key}')
        page.go_back(wait_until='domcontentloaded')
        expect(page.locator('#appointment')).to_be_visible()
        page.go_forward(wait_until='domcontentloaded')
        expect(tabs.locator('[data-tab=connections]')).to_have_attribute('aria-current', 'page')
        self.step('Management tabs restore on Back and Forward')

        tabs.locator('[data-tab=receiving]').click()
        form = page.locator('#lookup')
        expect(form).to_be_visible()
        form.locator('[name=code]').fill('NO-FICTIONAL-ITEM-AT-THIS-SKU')
        self.observation.allow('/api/management/catalog/lookup', 404)
        submit(page, form, '/api/management/catalog/lookup', method='GET', statuses=(404,))
        expect(page.locator('#lookupResult')).to_contain_text('SKU/barcode not found')
        self.capture('barcode-lookup')
        self.step('Unknown barcode gives a local empty result and HTTP 404 for the requested SKU')

    def employee_levels(self, page):
        self.login(page)
        choose_destination(page, '/', view='employees')
        expect(heading(page, 'Employees & Access')).to_be_visible()
        for key in ('frontdesk', 'technician'):
            account = next(account for account in self.suite.accounts if account['key'] == key)
            identity = page.get_by_text(account['displayName'], exact=key != 'parts').first
        expect(identity).to_be_visible()
        self.step('Owner opens Employees & Access and sees the fictional staff levels')
        with page.expect_event('dialog') as event:
            page.once('dialog', lambda dialog: dialog.dismiss())
            page.locator('#addEmployee').click()
        assert 'employee' in event.value.message.lower(), 'Add Employee did not open an actionable employee dialog'
        expect(heading(page, 'Employees & Access')).to_be_visible()
        self.step('Activate and cancel the new employee workflow without publishing credentials')

    def restricted_level(self, page, key):
        self.login(page, key)
        nav = navigation(page)
        if key == 'manager':
            self.primary(page, ['Shop desktop', 'Sales / POS', 'Calendar', 'Check in', 'Jobs'])
            choose_destination(page, '/', view='employees')
            expect(heading(page, 'Employees & Access')).to_be_visible()
            self.step('Manager can reach employee administration through the same role-aware navigation')
        if key == 'advisor':
            routes = self.primary(page, ['Shop desktop', 'Sales / POS', 'Calendar', 'Check in', 'Jobs'])
            assert not any('view=employees' in href for href in routes), routes
            choose_destination(page, '/shop-ops.html', tab='schedule')
            expect(page.locator('#newAppointment')).to_be_visible()
            self.step('Service advisor can open scheduling without employee administration')
        if key == 'parts':
            self.primary(page, ['Shop desktop', 'Inventory', 'Lots & pickup'])
            hrefs = nav.locator('a[data-shop-area]').evaluate_all('(links) => links.map(link => link.getAttribute("href"))')
            forbidden = ('payments', 'employees', 'security', 'accounting', 'view=intake', 'tab=retail')
            assert not any(word in href for href in hrefs for word in forbidden), hrefs
            choose_destination(page, '/shop-ops.html', tab='stock')
            expect(heading(page, 'Physical Inventory On Hand')).to_be_visible()
            expect(page.locator('#adjust')).to_have_count(0)
            self.settled(page)
            self.step('Parts role can view inventory without permission to alter inventory counts or access payments')

    def finances(self, page):
        self.login(page)
        choose_destination(page, '/billing.html')
        expect(heading(page, 'Payments & Authorizations')).to_be_visible()
        jobs = page.locator('#jobs')
        expect(jobs.locator(f'option[value="{self.job}"]')).to_be_attached()
        jobs.select_option(str(self.job))
        expect(page.locator('#jobinfo')).to_contain_text(self.customer['name'])
        expect(page.locator('#jobinfo')).to_contain_text('$')
        self.settled(page)
        self.capture('billing')
        self.step('Select one synthetic work order in Billing and verify its identity and balance')
        choose_destination(page, '/', view='payments')
        expect(heading(page, 'Payment Ledger')).to_be_visible()
        expect(heading(page, 'Transactions')).to_be_visible()
        self.settled(page)
        self.step('Open the real recorded transaction ledger from Billing')

        choose_destination(page, '/accounting.html')
        day = page.locator('#selectDay')
        expect(day).to_be_visible()
        expect(page.locator('#closeForm')).to_be_visible()
        date = day.locator('[name=date]').input_value()
        day.locator('[name=date]').fill('2020-01-01')
        expect(page.locator('#closeForm')).to_have_count(0)
        day.locator('[name=date]').fill(date)
        submit(page, day, '/api/accounting/daily-close', method='GET')
        expect(page.locator('#closeForm')).to_be_visible()
        with page.expect_download() as daily_csv:
            page.locator('#exportCsv').click()
        assert daily_csv.value.suggested_filename.endswith('.csv')
        self.step('Reload the daily-close date and download the real local accounting CSV')

        choose_destination(page, '/shop-reports.html')
        expect(page.locator('#report .report-metrics')).to_be_visible()
        with response_for(page, '/api/reports/dashboard', 'GET') as updated:
            page.get_by_role('button', name='Update report', exact=True).click()
        assert updated.value.status == 200
        with page.expect_download() as report_csv:
            page.locator('#export').click()
        assert report_csv.value.suggested_filename.endswith('.csv')
        self.capture('reports')
        self.step('Refresh Shop Reports and export the local summary CSV')

    def blocked_pickup(self, page):
        self.login(page, 'frontdesk')
        ready = self.seed_guide['jobs']['readyUnpaid']
        choose_destination(page, '/employee.html', view='jobs')
        page.locator(f'[data-job="{ready["id"]}"]').click()
        expect(page.get_by_text('Payment: unpaid', exact=False).first).to_be_visible()
        open_summary(page, 'Customer communication')
        form = page.locator('#job-pickup')
        expect(form).to_be_visible()
        form.locator('[name=recipient]').fill('Fictional Authorized Recipient')
        form.locator('[name=authority]').fill('Fictional owner of the submitted machine')
        path = f'/api/shop/vehicles/{ready["vehicleId"]}/check-out'
        self.observation.allow(path, 409)
        submit(page, form, path, statuses=(409,))
        expect(page.locator('#employee-status')).to_contain_text(
            re.compile(r'pickup|balance|payment|QC', re.I)
        )
        self.capture('blocked-pickup')
        self.step('Attempt physical release from the real workflow and verify the expected server block')

    def load_recovery(self, page):
        self.login(page)
        self.observation.allow_failure('/app.js')
        def interrupt(route):
            route.abort('failed')
        page.route('**/app.js', interrupt)
        try:
            choose_destination(page, '/', view='payments')
            recovery = page.get_by_text(re.compile(r'could not (?:finish loading|load)', re.I))
            expect(recovery.filter(visible=True).first).to_be_visible()
            self.capture('startup-recovery')
        finally:
            page.unroute('**/app.js', interrupt)
        reload_button = page.get_by_role('button', name=re.compile(r'Reload|Retry', re.I)).first
        expect(reload_button).to_be_visible()
        reload_button.click()
        expect(heading(page, 'Payment Ledger')).to_be_visible()
        self.settled(page)
        self.step('A failed module offers a real recovery control that restores the payment ledger')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', default='node')
    parser.add_argument('--port', type=int, default=18884)
    parser.add_argument('--output', type=Path, default=APP / 'docs')
    parser.add_argument('--channel', choices=('chromium', 'msedge'), action='append')
    args = parser.parse_args()
    args.output = args.output.resolve()
    args.output.mkdir(parents=True, exist_ok=True)
    audit = Audit(None, args.output)

    with tempfile.TemporaryDirectory(prefix='employee-windows-navigation-') as working, sync_playwright() as playwright:
        for channel in dict.fromkeys(args.channel or ('chromium', 'msedge')):
            audit.channel = channel
            args.runtime_root = Path(working) / channel / 'runtime'
            suite = helpers.Acceptance(args)
            audit.suite = suite
            browser = None
            try:
                suite.setup()
                audit.fixture()
                browser = playwright.chromium.launch(headless=True, **({'channel': channel} if channel == 'msedge' else {}))
                audit.channels[channel] = browser.version
                cases = [
                    ('global-desktop', audit.desk_navigation, 'desktop'),
                    ('global-phone-width', audit.desk_navigation, 'phone-width'),
                    ('owner-more-destinations', audit.desk_directory, 'desktop'),
                    ('frontdesk-intake-queues-and-arrival', audit.frontdesk, 'desktop'),
                    ('technician-jobs-and-qc', audit.technician, 'phone-width'),
                    ('classic-customers-units-and-work-orders', audit.classic_workspace, 'desktop'),
                    ('counter-inventory-and-lot', audit.operations, 'desktop'),
                    ('local-calendar-and-arrivals', audit.scheduling, 'desktop'),
                    ('management-receiving-and-history', audit.management, 'desktop'),
                    ('owner-phone-jobs-and-carts', audit.owner_phone, 'phone-width'),
                    ('employee-administration', audit.employee_levels, 'desktop'),
                    ('billing-payments-accounting-and-reports', audit.finances, 'desktop'),
                    ('unpaid-pickup-block', audit.blocked_pickup, 'desktop'),
                    ('invalid-and-role-restricted-deep-links', audit.denied_and_fallback, 'desktop'),
                    ('private-signing-and-receipt', audit.private_signing, 'phone-width'),
                    ('startup-retry', audit.load_recovery, 'desktop'),
                ]
                for name, action, layout in cases:
                    audit.run(name, browser, action, layout)
                for key in ('manager', 'advisor', 'parts'):
                    if any(account['key'] == key for account in suite.accounts):
                        audit.run(f'{key}-navigation', browser,
                                  lambda page, role=key: audit.restricted_level(page, role))
                audit.sheet(browser)
            except Exception as error:
                detail = audit.redact(str(error))
                print(f'FAIL Windows {channel} setup or evidence: {detail}', flush=True)
                audit.results.append({'browser': channel, 'name': 'setup-or-evidence', 'status': 'FAIL', 'detail': detail})
            finally:
                audit.report()
                if browser:
                    browser.close()
                suite.stop()
    if any(result['status'] == 'FAIL' for result in audit.results):
        raise SystemExit('Windows navigation audit failed. See windows-navigation-report.json and screenshots.')


if __name__ == '__main__':
    main()

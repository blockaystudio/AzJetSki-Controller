#!/usr/bin/env python3
"""Exercise employee access recovery with reused browser profiles on Windows."""

import argparse
import importlib.util
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import urlsplit

if os.name != 'nt':
    raise SystemExit('This verification must run on Windows')

from playwright.sync_api import sync_playwright

APP = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('employee_acceptance', APP / 'test/employee-e2e.py')
helpers = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(helpers)

GUARD = '#employee-device-access-guard'
JOB_NOTE = '#job-note [name="body"]'
DRAFT = 'Fictional draft retained for the original employee after private signing.'


def login(page, account):
    form = page.locator('#employee-login')
    form.wait_for(state='visible')
    form.locator('[name="username"]').fill(account['username'])
    form.locator('[name="password"]').fill(account['password'])
    form.get_by_role('button', name='Sign in', exact=True).click()
    page.locator('[data-route="jobs"]').wait_for(state='visible')


def verify_job(page, expected_draft):
    page.bring_to_front()
    note = page.locator(JOB_NOTE)
    note.wait_for(state='visible')
    assert note.input_value() == expected_draft, 'The retained job note differed for this employee'
    assert not page.locator(GUARD).is_visible(), 'Access cover stayed visible over a verified job'


def verify_legacy(page, heading):
    page.bring_to_front()
    page.get_by_role('heading', name=heading, exact=True).first.wait_for(state='visible')
    assert not page.locator(GUARD).is_visible(), 'Access cover stayed visible over a verified menu page'


def employee_access(page):
    access = page.evaluate("async () => (await (await fetch('/api/me', {cache:'no-store'})).json()).employeeAccess")
    assert isinstance(access, dict) and set(access) == {'sessionFingerprint', 'kioskLocked'}, 'Missing or unexpected employee access metadata'
    return access


def screenshot(page, suite, channel, reason):
    page.screenshot(
        path=str(suite.screenshots / f'windows-device-{channel}-{reason}.png'),
        mask=[page.locator('input[name="username"], input[type="password"]')],
        full_page=True,
        timeout=5000,
    )


def launch_profile(playwright, directory, channel):
    options = {'channel': channel} if channel == 'msedge' else {}
    context = playwright.chromium.launch_persistent_context(
        str(directory), headless=True, viewport={'width': 1440, 'height': 1000},
        ignore_default_args=['--disable-back-forward-cache'], service_workers='block', **options,
    )
    context.set_default_timeout(15000)
    return context


def create_expired_capability(suite, document_id):
    client = helpers.Client(suite.base)
    client.login(suite.desk_account)
    result = client.call(f'/api/employee/signing/documents/{document_id}/session', 'POST', {}, 201)
    token = result['url'].split('#', 1)[1]
    with suite.database() as db:
        row = db.execute('SELECT max(id) FROM employee_signing_sessions WHERE document_id=?', (document_id,)).fetchone()
        db.execute('UPDATE employee_signing_sessions SET expires_at=0 WHERE id=?', (row[0],))
    suite.public.call('/api/employee/signing/session', token=token, expect=410)
    return token


def check_bootstrap_interleaving(playwright, profile, suite, document_id, guard_first):
    order = 'kiosk-first' if guard_first else 'bootstrap-first'
    base = suite.base
    me_url = base + '/api/me'
    context = launch_profile(playwright, profile, 'chromium')
    staff = context.pages[0]
    errors = []
    staff.on('pageerror', lambda error: errors.append(str(error)))
    try:
        account = suite.owner_account
        login_response = context.request.post(base + '/api/login', data={
            'username': account['username'], 'password': account['password'],
        })
        assert login_response.ok, 'Could not establish the bootstrap race fixture session'
        initial_response = context.request.get(me_url)
        assert initial_response.ok and initial_response.json().get('user'), 'The delayed app response was not an authenticated session'

        staff.add_init_script("""(() => {
            window.exposedStaffDuringStartup = false;
            new MutationObserver(() => {
                if (!document.documentElement?.hasAttribute('data-employee-access-covered') &&
                    document.querySelector('.employee-identity, #job-note, [data-route="jobs"]')) {
                    window.exposedStaffDuringStartup = true;
                }
            }).observe(document, {subtree:true, childList:true, attributes:true,
                attributeFilter:['data-employee-access-covered']});
        })()""")
        pending = {}
        kiosk_response = None

        # The app's API helper supplies Content-Type. The guard uses a plain GET.
        def is_bootstrap(request):
            return request.url == me_url and request.headers.get('content-type') == 'application/json'

        def hold_initial_request(route):
            source = 'app' if is_bootstrap(route.request) else 'guard'
            if source not in pending:
                pending[source] = route
            elif kiosk_response is not None:
                route.fulfill(response=kiosk_response)
            else:
                route.continue_()

        staff.route(me_url, hold_initial_request)
        with staff.expect_request(is_bootstrap), staff.expect_request(
            lambda request: request.url == me_url and not is_bootstrap(request),
        ):
            staff.goto(base + f'/employee.html?job={suite.job_id}', wait_until='domcontentloaded')
        staff.locator('html[data-employee-access-state="checking"]').wait_for(state='attached')
        staff.locator(GUARD).wait_for(state='visible')
        assert set(pending) == {'app', 'guard'}, 'The two startup requests were not independently intercepted'

        # A browser-context API request changes the same cookies without emitting
        # the staff UI's BroadcastChannel or storage event.
        handoff = context.request.post(base + f'/api/employee/signing/documents/{document_id}/session', data={})
        assert handoff.status == 201, 'The server did not accept the race fixture handoff'
        kiosk_response = context.request.get(me_url)
        kiosk = kiosk_response.json()
        assert kiosk_response.ok and kiosk.get('user') is None and kiosk['employeeAccess']['kioskLocked'], 'Kiosk fixture retained staff server authority'

        if guard_first:
            pending['guard'].fulfill(response=kiosk_response)
            staff.wait_for_function("document.documentElement.dataset.employeeAccessState !== 'checking'")
        pending['app'].fulfill(response=initial_response)
        staff.locator('html[data-employee-access-state="locked"]').wait_for(state='attached')
        staff.locator(GUARD).wait_for(state='visible')
        staff.locator('#employee-app').wait_for(state='detached')
        assert staff.evaluate('window.exposedStaffDuringStartup') is False, 'A delayed bootstrap response exposed staff content during kiosk mode'

        staff.evaluate("""() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}));
            window.dispatchEvent(new Event('focus'));
        }""")
        assert staff.locator('html').get_attribute('data-employee-access-state') == 'retired'
        assert staff.locator('#employee-app').count() == 0 and staff.locator(GUARD).is_visible(), 'Focus revived a scrubbed staff document'
        assert not errors, 'Browser JavaScript errors: ' + '; '.join(errors)
        print(f'PASS Windows Chromium bootstrap race {order}: kiosk stayed private and the retired staff root stayed detached', flush=True)
    except Exception:
        try:
            screenshot(staff, suite, 'chromium', f'FAIL-startup-{order}')
        except Exception:
            pass
        raise
    finally:
        context.close()


def publish_signal(page, kind):
    page.evaluate("""kind => {
        const channel = new BroadcastChannel('az-employee-device-v1');
        channel.postMessage({version: 1, kind, epoch: `${Date.now()}:${crypto.randomUUID()}`});
        channel.close();
    }""", kind)


def check_delayed_signal(staff, sender, kind):
    verify_job(staff, DRAFT)
    held = []

    def hold_request(route):
        held.append(route)

    staff.route('**/api/me', hold_request)
    try:
        with staff.expect_request('**/api/me', timeout=5000):
            publish_signal(sender, kind)
        staff.locator(GUARD).wait_for(state='visible', timeout=5000)
        assert staff.locator('html').get_attribute('data-employee-access-state') == 'checking'
        assert not staff.locator(JOB_NOTE).is_visible(), 'Private draft was exposed before the session check'
        assert staff.locator(JOB_NOTE).count() == 1, 'A stale signal erased valid staff DOM before the session check'
    finally:
        try:
            for route in held:
                route.continue_()
        finally:
            staff.unroute('**/api/me', hold_request)
    verify_job(staff, DRAFT)


def check_failed_access(staff, suite, channel):
    def unavailable(route):
        route.fulfill(status=503, json={'error': 'Fictional interruption during employee access verification'})

    staff.route('**/api/me', unavailable)
    try:
        staff.evaluate("window.dispatchEvent(new Event('focus'))")
        guard = staff.locator(GUARD)
        guard.wait_for(state='visible')
        staff.locator('html[data-employee-access-state="unavailable"]').wait_for(state='attached')
        assert not staff.locator(JOB_NOTE).is_visible(), 'A failing access check exposed the employee page'
        retry = guard.get_by_role('button', name=re.compile('retry', re.I))
        assert retry.is_visible() and retry.is_enabled(), 'Failed access check lacked an actionable retry'
        screenshot(staff, suite, channel, 'access-retry')
    finally:
        staff.unroute('**/api/me', unavailable)
    retry.click()
    verify_job(staff, DRAFT)


def check_page_restoration(staff, base):
    staff.evaluate("""() => {
        Object.defineProperty(document, 'visibilityState', {configurable:true, get:() => 'hidden'});
        document.dispatchEvent(new Event('visibilitychange'));
    }""")
    staff.locator(GUARD).wait_for(state='visible')
    assert not staff.locator(JOB_NOTE).is_visible(), 'The staff form remained visible after backgrounding'
    staff.evaluate("""() => {
        delete document.visibilityState;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
    }""")
    verify_job(staff, DRAFT)

    staff.goto(base + '/?view=payments')
    verify_legacy(staff, 'Payment Ledger')
    staff.go_back(wait_until='domcontentloaded')
    verify_job(staff, DRAFT)

    # Exercise the cached-document handlers even when Chromium declines to cache this page.
    staff.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
    assert staff.locator(JOB_NOTE).count() == 0, 'Private job form survived pagehide'
    assert staff.locator(GUARD).is_visible(), 'A retired document lost the access cover'
    staff.evaluate("window.dispatchEvent(new Event('focus'))")
    assert staff.locator(GUARD).is_visible(), 'Focus uncovered a retired document'
    with staff.expect_navigation(wait_until='domcontentloaded'):
        staff.evaluate("setTimeout(() => window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true})), 0)")
    verify_job(staff, DRAFT)


def check_handoff(staff, payments, employees, signing, suite, document_id, customer_name, channel):
    base = suite.base
    job = f'/employee.html?job={suite.job_id}'
    previous_access = employee_access(staff)
    signing.bring_to_front()
    signing.goto(base + job)
    signing.locator(JOB_NOTE).wait_for(state='visible')
    signing.get_by_text('Customer signatures & receipts', exact=True).click()
    signing.locator('#load-documents').click()
    signing.locator(f'[data-handoff="{document_id}"]').click()
    signing.locator(f'[data-start-handoff="{document_id}"]').click()
    signing.locator('#signature-form').wait_for(state='visible')
    token = urlsplit(signing.url).fragment
    assert token, 'Accepted signing handoff lacked a customer capability'

    for tab, private_text, api_path in [
        (staff, customer_name, '/api/employee/jobs'),
        (payments, 'Payment Ledger', '/api/dashboard'),
        (employees, 'Employees & Access', '/api/users'),
    ]:
        tab.bring_to_front()
        tab.locator(GUARD).wait_for(state='visible')
        tab.wait_for_function('text => !document.body.textContent.includes(text)', arg=private_text)
        status = tab.evaluate("async path => (await fetch(path, {cache:'no-store'})).status", api_path)
        assert status in (401, 423), f'Customer kiosk exposed staff API {api_path}'
    assert staff.locator(JOB_NOTE).count() == 0, 'A real handoff retained the previous employee job form'
    assert employee_access(staff) == {'sessionFingerprint': None, 'kioskLocked': True}, 'Handoff access metadata was not locked'

    staff.bring_to_front()
    screenshot(staff, suite, channel, 'private-handoff')
    staff.locator(GUARD).locator('a[href="/employee.html"]').click()
    login(staff, suite.owner_account)
    new_access = employee_access(staff)
    assert new_access['sessionFingerprint'] and new_access != previous_access and not new_access['kioskLocked'], 'Password return did not establish a new staff session'
    suite.public.call('/api/employee/signing/session', token=token, expect=410)
    signing.bring_to_front()
    signing.locator('#ended').wait_for(state='visible')
    assert not signing.locator('#signature-form').is_visible(), 'Returning to staff left the customer signature form visible'
    signing.reload()
    signing.locator('#ended').wait_for(state='visible')
    staff.bring_to_front()
    staff.locator('[data-route="jobs"]').wait_for(state='visible')
    staff.goto(base + job)
    verify_job(staff, DRAFT)

    staff.locator('#employee-logout').click()
    staff.locator('#retain-logout').click()
    login(staff, suite.tech_account)
    staff.goto(base + job)
    verify_job(staff, '')
    denied = staff.evaluate("async () => (await fetch('/api/users', {cache:'no-store'})).status")
    assert denied == 403, 'Technician inherited owner access'


def run_channel(playwright, profile, suite, document_id, expired_token, customer_name, channel):
    base = suite.base
    job = f'/employee.html?job={suite.job_id}'
    errors = []

    def observe(page):
        page.on('pageerror', lambda error: errors.append(str(error)))
        return page

    context = launch_profile(playwright, profile, channel)
    staff = observe(context.pages[0])
    try:
        staff.goto(base + '/employee.html')
        login(staff, suite.owner_account)
        staff.goto(base + job)
        verify_job(staff, '')
        original_access = employee_access(staff)
        assert original_access['sessionFingerprint'] and not original_access['kioskLocked'], 'Staff session marker was absent'
        staff.locator(JOB_NOTE).fill(DRAFT)
    finally:
        context.close()

    context = launch_profile(playwright, profile, channel)
    staff = observe(context.pages[0])
    stage = 'reopen-profile'
    try:
        staff.goto(base + job)
        verify_job(staff, DRAFT)
        assert employee_access(staff) == original_access, 'Reused profile lost its valid existing session'

        stage = 'stale-signing-tabs'
        payments = observe(context.new_page())
        payments.goto(base + '/?view=payments')
        verify_legacy(payments, 'Payment Ledger')
        employees = observe(context.new_page())
        employees.goto(base + '/?view=employees')
        verify_legacy(employees, 'Employees & Access')
        for suffix in ['', '#' + expired_token]:
            stale = observe(context.new_page())
            stale.goto(base + '/employee-signing.html' + suffix)
            stale.locator('#ended').wait_for(state='visible')
            verify_job(staff, DRAFT)
            verify_legacy(payments, 'Payment Ledger')
            verify_legacy(employees, 'Employees & Access')
            stale.close()
        signing = observe(context.new_page())
        signing.goto(base + '/employee-signing.html')
        signing.locator('#ended').wait_for(state='visible')

        stage = 'delayed-signal'
        for kind in ['lock', 'auth']:
            check_delayed_signal(staff, signing, kind)
            assert urlsplit(staff.url).query == f'job={suite.job_id}', 'A stale auth signal redirected the employee job'

        stage = 'access-retry'
        check_failed_access(staff, suite, channel)
        stage = 'page-restoration'
        check_page_restoration(staff, base)
        stage = 'private-handoff'
        check_handoff(staff, payments, employees, signing, suite, document_id, customer_name, channel)
        stage = 'browser-errors'
        assert not errors, 'Browser JavaScript errors: ' + '; '.join(errors)
        print(f'PASS Windows {channel} reused profile, stale and active handoffs, retry, Back, and account-scoped draft', flush=True)
    except Exception:
        for index, page in enumerate(context.pages, 1):
            if not page.is_closed():
                try:
                    screenshot(page, suite, channel, f'FAIL-{stage}-{index}')
                except Exception:
                    pass
        print(f'FAIL Windows {channel} {stage}', flush=True)
        raise
    finally:
        context.close()


def reproduce_previous_guard(playwright, profile, suite, source):
    context = launch_profile(playwright, profile, 'chromium')
    try:
        login_page = context.pages[0]
        login_page.goto(suite.base + '/employee.html')
        login(login_page, suite.owner_account)

        def use_previous_guard(page):
            if source is not None:
                # The historical guard predates the role export used by the new navigation.
                page.route('**/shop-navigation.js', lambda route: route.fulfill(
                    content_type='text/javascript; charset=utf-8', body='export {};',
                ))
                page.route(re.compile(r'/employee-device-guard\.js(?:\?.*)?$'), lambda route: route.fulfill(
                    content_type='text/javascript; charset=utf-8', body=source,
                ))

        staff = context.new_page()
        use_previous_guard(staff)
        staff.goto(suite.base + '/?view=payments')
        verify_legacy(staff, 'Payment Ledger')
        me = "async () => (await (await fetch('/api/me', {cache:'no-store'})).json()).user"
        before = staff.evaluate(me)
        assert before and before['role'] == 'owner', 'Baseline did not start with a valid owner session'

        signing = context.new_page()
        use_previous_guard(signing)
        signing.goto(suite.base + '/employee-signing.html')
        signing.locator('#ended').wait_for(state='visible')
        staff.bring_to_front()
        staff.locator(GUARD).wait_for(state='visible')
        staff.locator('#app').wait_for(state='detached')
        after = staff.evaluate(me)
        status = staff.evaluate("async () => (await fetch('/api/dashboard', {cache:'no-store'})).status")
        assert before == after and status == 200, 'Baseline did not isolate the browser lock from real session loss'
        screenshot(staff, suite, 'chromium', 'previous-guard-repro')
        print('REPRO Windows Chromium: opening a fragmentless signing tab covered Payments and removed the app. The owner session stayed valid and the staff API returned HTTP 200.', flush=True)
    finally:
        context.close()


def redact(error, accounts, expired_token=''):
    detail = str(error)
    if expired_token:
        detail = detail.replace(expired_token, '[REDACTED]')
    for account in accounts:
        detail = detail.replace(account['password'], '[REDACTED]')
    return re.sub(r'(?<=#)[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])', '[REDACTED]', detail)[:1800]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', default='node')
    parser.add_argument('--baseline-repro', action='store_true', help='Only reproduce the stale signing tab lock with the served or supplied guard')
    parser.add_argument('--previous-guard', type=Path, help='Reproduce the stale signing tab lock with this previous guard before running current regressions')
    args = parser.parse_args()
    args.port = 18883
    failures = []
    with tempfile.TemporaryDirectory(prefix='employee-windows-device-') as directory:
        work = Path(directory)
        args.runtime_root = work / 'runtime'
        suite = helpers.Acceptance(args)
        try:
            suite.setup()
            with sync_playwright() as playwright:
                if args.baseline_repro or args.previous_guard:
                    try:
                        source = args.previous_guard.read_text(encoding='utf-8') if args.previous_guard else None
                        reproduce_previous_guard(playwright, work / 'previous-guard', suite, source)
                    except Exception as error:
                        failures.append(f'previous guard: {redact(error, suite.accounts)}')
                if args.baseline_repro:
                    if failures:
                        raise SystemExit(failures[0])
                    return

                customer, _, suite.job_id = suite.fixture('Fictional Windows Device Access')
                document = suite.new_document('diagnostic_authorization', 'Synthetic shared-device handoff. Inspect only.')
                expired_token = create_expired_capability(suite, document['id'])
                for guard_first in [True, False]:
                    order = 'kiosk-first' if guard_first else 'bootstrap-first'
                    try:
                        check_bootstrap_interleaving(playwright, work / order, suite, document['id'], guard_first)
                    except Exception as error:
                        failures.append(f'bootstrap race {order}: {redact(error, suite.accounts, expired_token)}')
                for channel in ['chromium', 'msedge']:
                    try:
                        run_channel(playwright, work / channel, suite, document['id'], expired_token, customer['name'], channel)
                    except Exception as error:
                        failures.append(f'{channel}: {redact(error, suite.accounts, expired_token)}')
        finally:
            suite.stop()
    if failures:
        raise SystemExit('\n'.join(failures))


if __name__ == '__main__':
    main()

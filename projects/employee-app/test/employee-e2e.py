#!/usr/bin/env python3
"""Independent synthetic, persistent employee release acceptance journey.

Requires Node 22 and Python Playwright/Chromium. Creates a NEW private runtime;
never accepts a database path, shop URL, provider credentials or existing runtime.
Credentials, cookies, capabilities, generated PDFs and server logs stay private.
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import copy
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zlib

APP = Path(__file__).resolve().parents[1]
def synthetic_png(color=(20, 90, 160)):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    pixels = b''.join(b'\0' + bytes(color) * 64 for _ in range(48))
    return base64.b64encode(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 64, 48, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b'')).decode()


PNG = synthetic_png()


def key():
    return str(uuid.uuid4())


def require(condition, message):
    if not condition:
        raise AssertionError(message)


class Client:
    def __init__(self, base):
        self.base = base
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def call(self, path, method='GET', body=None, expect=200, token=None, headers=None, raw=False):
        h = {'accept': 'application/json', 'origin': self.base, **(headers or {})}
        if token:
            h['authorization'] = 'Bearer ' + token
        payload = None
        if body is not None:
            payload = json.dumps(body).encode()
            h['content-type'] = 'application/json'
        request = urllib.request.Request(self.base + path, data=payload, method=method, headers=h)
        try:
            response = self.opener.open(request, timeout=30)
        except urllib.error.HTTPError as response_error:
            response = response_error
        data = response.read()
        if isinstance(expect, int):
            expect = [expect]
        require(response.status in expect, f'{method} {path.split("?")[0]} returned {response.status}, expected {expect}: {data[:350].decode(errors="replace")}')
        if raw:
            return data, response.headers, response.status
        if not data:
            return {}
        if 'json' not in response.headers.get('content-type', ''):
            return {'message': data.decode(errors='replace')}
        return json.loads(data)

    def login(self, account):
        return self.call('/api/login', 'POST', {'username': account['username'], 'password': account['password']})


class Acceptance:
    def __init__(self, args):
        self.args = args
        self.root = Path(args.runtime_root).resolve() if args.runtime_root else Path(tempfile.mkdtemp(prefix='employee-independent-qa-')) / 'runtime'
        require(not self.root.exists(), 'QA requires a new, absent runtime directory')
        self.process = None
        self.log = None
        self.results = []
        self.base = f'http://127.0.0.1:{args.port}'
        self.db_path = self.root / 'data/employee-test.sqlite'
        self.screenshots = APP / 'docs/screenshots'
        self.screenshots.mkdir(parents=True, exist_ok=True)

    def record(self, name, action):
        start = time.monotonic()
        try:
            detail = action()
            self.results.append({'name': name, 'status': 'PASS', 'seconds': round(time.monotonic()-start, 2), 'detail': detail or ''})
            print('PASS:', name, flush=True)
            return True
        except Exception as error:
            self.results.append({'name': name, 'status': 'FAIL', 'seconds': round(time.monotonic()-start, 2), 'detail': str(error)})
            print('FAIL:', name, '-', str(error), flush=True)
            return False

    def setup(self):
        version = subprocess.check_output([self.args.node, '--version'], text=True).strip()
        require(version.startswith('v22.'), 'Use the documented Node 22 binary')
        subprocess.run([self.args.node, 'scripts/setup-employee-test.mjs', '--runtime-root', str(self.root), '--port', str(self.args.port)], cwd=APP, check=True, stdout=subprocess.DEVNULL)
        credentials = json.loads((self.root / 'credentials.json').read_text())
        self.accounts = credentials['accounts']
        self.owner_account = next(a for a in self.accounts if a['role'] == 'owner')
        self.desk_account = next(a for a in self.accounts if a['role'] in ['service_writer', 'advisor'])
        self.tech_account = next(a for a in self.accounts if a['role'] == 'technician')
        self.other_account = next(a for a in self.accounts if a['role'] == 'technician' and a['username'] != self.tech_account['username'])
        self.owner, self.desk, self.tech, self.public = [Client(self.base) for _ in range(4)]
        self.start()
        self.owner.login(self.owner_account)
        self.desk.login(self.desk_account)
        self.tech.login(self.tech_account)
        self.tech_id = self.tech.call('/api/me')['user']['id']
        return f'Fresh synthetic SQLite runtime; {version}; independently generated role credentials'

    def start(self):
        self.log = open(self.root / 'independent-qa-server.log', 'ab')
        os.chmod(self.root / 'independent-qa-server.log', 0o600)
        self.process = subprocess.Popen([self.args.node, 'scripts/start-employee-test.mjs', '--runtime-root', str(self.root)], cwd=APP, stdout=self.log, stderr=self.log)
        for _ in range(100):
            if self.process.poll() is not None:
                raise RuntimeError('Isolated test server exited; inspect private runtime server log')
            try:
                self.public.call('/health')
                return
            except Exception:
                time.sleep(.1)
        raise RuntimeError('Isolated test server did not become healthy')

    def stop(self):
        if self.process and self.process.poll() is None:
            if os.name=='nt':
                subprocess.run(['taskkill','/PID',str(self.process.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False)
            else:
                self.process.terminate()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)
        if self.log:
            self.log.close()

    @contextlib.contextmanager
    def database(self):
        db = sqlite3.connect(self.db_path)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        finally:
            db.close()

    def fixture(self, name='Synthetic Independent QA'):
        customer = self.desk.call('/api/pos/customers', 'POST', {'requestKey': key(), 'name': name, 'phone': '4805550197', 'address_line1': '101 Fictional Test Lane', 'city': 'Phoenix', 'state': 'AZ', 'postal_code': '85001'}, 201)['customer']
        vehicles = []
        for category, model in [('PWC', 'Synthetic VX'), ('UTV', 'Synthetic Trail')]:
            vehicles.append(self.desk.call('/api/pos/vehicles', 'POST', {'requestKey': key(), 'customer_id': customer['id'], 'category': category, 'year': '', 'make': 'Fictional', 'model': model, 'vin': 'QA-' + key(), 'hours': 25, 'mileage': 0}, 201)['vehicle'])
        work = self.desk.call('/api/pos/work-orders', 'POST', {'requestKey': key(), 'customer_id': customer['id'], 'vehicle_id': vehicles[0]['id'], 'ref_number': 'QA-' + key(), 'complaint': 'Customer words: intermittent vibration on acceleration.', 'authorized_work': 'Inspect vibration and report findings.', 'estimate_total': 100}, 201)
        current = self.desk.call(f'/api/work-orders/{work["id"]}')['workOrder']
        self.desk.call(f'/api/pos/work-orders/{work["id"]}', 'PATCH', {'assigned_user_id': self.tech_id, 'expectedRevision': current['revision']})
        return customer, vehicles, work['id']

    def initial_security(self):
        private = ['/api/employee/jobs', '/api/pos/customers', '/api/users', '/api/dashboard']
        for path in private:
            self.public.call(path, expect=401)
        for path in ['/api/users', '/api/dashboard', '/api/pos/customers', '/api/employee/queues']:
            self.tech.call(path, expect=403)
        self.owner.call('/api/login', 'POST', {'username': self.owner_account['username'], 'password': self.owner_account['password']}, expect=403, headers={'origin': 'https://foreign.invalid'})
        me = self.owner.call('/api/me')
        require(me.get('employeeAppEnabled') or me.get('employeeApp') or me.get('employeeTestMode') or me.get('testMode') or me.get('employee'), 'Employee environment flags must be inspectable')
        return 'Unauthenticated and technician boundaries, foreign-origin mutation denied'

    def journey(self):
        self.customer, self.vehicles, self.job_id = self.fixture()
        self.job_path = f'/api/employee/jobs/{self.job_id}'
        customer = self.desk.call(f'/api/pos/customers/{self.customer["id"]}')['customer']
        require(len(customer['vehicles']) == 2, 'One customer must retain two distinct machines')
        self.media_body = {'requestKey': key(), 'filename': '../../synthetic-condition.png', 'mimeType': 'image/png', 'dataBase64': PNG, 'category': 'intake_damage', 'caption': 'Synthetic front condition', 'vehicleId': self.vehicles[0]['id']}
        saved = self.desk.call(self.job_path + '/media', 'POST', self.media_body, expect=[200, 201])
        self.media_id = saved['media']['id']
        replay = self.desk.call(self.job_path + '/media', 'POST', self.media_body, expect=200)
        require(replay['media']['id'] == self.media_id, 'Photo retry must reuse retained evidence')
        self.desk.call(self.job_path + '/media', 'POST', {**self.media_body, 'caption': 'Changed replay'}, expect=409)
        context = self.desk.call(f'/api/vehicle-checkins/context?workOrderId={self.job_id}')
        checkin = self.desk.call('/api/vehicle-checkins', 'POST', {'workOrderId': self.job_id, 'customerId': self.customer['id'], 'vehicleId': self.vehicles[0]['id'], 'requestKey': key()}, expect=[200, 201])['checkin']
        metadata = {'trailer': {'status': 'present', 'details': 'Synthetic silver single trailer, no observed damage'}, 'accessories': 'Lanyard and tie-down straps', 'itemsLeft': 'One synthetic life jacket', 'representative': {'type': 'representative', 'name': 'Synthetic Dropoff Representative', 'authority': 'Owner authorized vehicle drop off'}, 'fuel': {'status': 'observed', 'observation': 'Gauge indicates half full'}, 'battery': {'status': 'unknown', 'observation': 'Not tested during arrival'}}
        checkin = self.desk.call(f'/api/vehicle-checkins/{checkin["id"]}', 'PATCH', {'version': checkin['version'], 'lotLocation': 'Front lot', 'keysTag': 'QA KEY 7', 'conditionNotes': 'Representative drop off, owner authority confirmed. Trailer, lanyard and life jacket retained. Fuel half full; battery observation unknown. Synthetic paint scuff at bow.', 'metadata': metadata, 'checklist': {item['key']: True for item in context['checklist']}})['checkin']
        for position, color in [('front', (90, 40, 150)), ('rear', (40, 140, 90))]:
            checkin = self.desk.call(f'/api/vehicle-checkins/{checkin["id"]}/photos', 'POST', {'requestKey': key(), 'filename': position + '.png', 'mimeType': 'image/png', 'dataBase64': synthetic_png(color), 'caption': 'Synthetic ' + position + ' view'}, expect=[200, 201])['checkin']
        completion = {'version': checkin['version'], 'requestKey': key()}
        self.desk.call(f'/api/vehicle-checkins/{checkin["id"]}/complete', 'POST', completion)
        self.desk.call(f'/api/vehicle-checkins/{checkin["id"]}/complete', 'POST', completion)
        self.desk.call('/api/shop/vehicles/' + str(self.vehicles[0]['id']) + '/check-in', 'POST', {'workOrderId': self.job_id}, expect=409)
        require(self.tech.call(self.job_path)['job'], 'Assigned technician can retrieve the correct job')
        finding = {'requestKey': key(), 'kind': 'finding', 'body': 'Synthetic internal finding: impeller inspection needed.'}
        saved_finding = self.tech.call(self.job_path + '/notes', 'POST', finding, expect=[200, 201])
        replayed_finding = self.tech.call(self.job_path + '/notes', 'POST', finding, expect=200)
        require(saved_finding['findingId'] == replayed_finding['findingId'], 'Finding retry created duplicate evidence')
        self.tech.call(self.job_path + '/notes', 'POST', {**finding, 'body': 'Different payload under same retry key'}, expect=409)
        self.tech.call(self.job_path + '/notes', 'POST', {'requestKey': key(), 'kind': 'measurement', 'body': 'Synthetic compression test.', 'measurement': {'name': 'Compression', 'value': '120', 'unit': 'psi'}}, expect=[200, 201])
        self.tech.call(self.job_path + '/parts-requests', 'POST', {'requestKey': key(), 'description': 'Synthetic impeller gasket', 'quantity': 1, 'reason': 'Inspection found damaged seal', 'urgency': 'normal'}, expect=[200, 201])
        self.tech.call(self.job_path + '/labor', 'POST', {'requestKey': key(), 'action': 'start', 'mode': 'repair'}, expect=409)
        versioned = self.tech.call(self.job_path)['job']
        self.tech.call(self.job_path, 'PATCH', {'version': versioned['version'], 'progress': versioned['progress'], 'nextAction': 'Synthetic desk and technician edit check'})
        self.desk.call(self.job_path, 'PATCH', {'version': versioned['version'], 'progress': versioned['progress'], 'nextAction': 'Stale edit must not win'}, expect=409)
        with self.database() as db:
            require(db.execute('SELECT visibility FROM employee_findings WHERE id=?', (saved_finding['findingId'],)).fetchone()[0] == 'internal', 'New finding must default internal')
        queues = self.desk.call('/api/employee/queues')['queues']
        require(set(['awaitingSignature', 'awaitingAuthorization', 'waitingParts', 'stale', 'qcDue', 'readyUncontacted', 'pickupPending']).issubset(queues), 'All desk queues must be available')
        return 'Two-machine customer, persisted condition photo/retry, physical custody, assignment, findings/units and parts request; repair blocked before authorization'

    def new_document(self, kind, scope):
        current = self.desk.call(f'/api/work-orders/{self.job_id}')['workOrder']
        result = self.desk.call('/api/employee/signing/documents', 'POST', {'workOrderId': self.job_id, 'kind': kind, 'expectedRevision': current['revision'], 'requestKey': key(), 'scope': scope}, expect=[200, 201])
        return result['document']

    def adversarial_access_and_uploads(self):
        wrong = Client(self.base)
        wrong.login(self.other_account)
        for path in [self.job_path, self.job_path + '/media', f'/api/media/{self.media_id}', f'/api/employee/media/{self.media_id}/original']:
            wrong.call(path, expect=403)
        wrong.call(self.job_path + '/notes', 'POST', {'requestKey': key(), 'body': 'Wrong technician must not attach this.'}, expect=403)
        self.desk.call(f'/api/employee/media/{self.media_id}/original', expect=403)
        self.tech.call(f'/api/employee/media/{self.media_id}/original', raw=True)
        invalid = {**self.media_body, 'requestKey': key(), 'filename': 'payload.jpg', 'mimeType': 'image/jpeg', 'dataBase64': base64.b64encode(b'<script>unsafe image payload</script>').decode()}
        self.desk.call(self.job_path + '/media', 'POST', invalid, expect=415)
        heic = {**self.media_body, 'requestKey': key(), 'filename': 'synthetic.heic', 'mimeType': 'image/heic', 'dataBase64': base64.b64encode(b'\x00\x00\x00\x18ftypheic\x00\x00\x00\x00heicmif1').decode()}
        result = self.desk.call(self.job_path + '/media', 'POST', heic, expect=415)
        require('JPEG' in result.get('error', ''), 'Unsupported HEIC needs an actionable JPEG fallback')
        self.desk.call(self.job_path + '/media', 'POST', {**self.media_body, 'requestKey': key(), 'dataBase64': base64.b64encode(b'0' * 12_000_001).decode()}, expect=413)
        other_id = wrong.call('/api/me')['user']['id']
        sessions = self.owner.call('/api/security/sessions')['sessions']
        session = next(row for row in sessions if row['user_id'] == other_id)
        self.owner.call('/api/security/sessions/' + session['id'] + '/revoke', 'POST', {'confirm': True})
        wrong.call('/api/employee/jobs', expect=401)
        wrong.login(self.other_account)
        self.owner.call('/api/users/' + str(other_id), 'PATCH', {'active': False})
        wrong.call('/api/employee/jobs', expect=401)
        self.owner.call('/api/users/' + str(other_id), 'PATCH', {'active': True})
        wrong.login(self.other_account)
        with self.database() as db:
            db.execute("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z' WHERE user_id=?", (other_id,))
        wrong.call('/api/employee/jobs', expect=401)
        pin = str(int.from_bytes(os.urandom(2), 'big') % 9000 + 1000)
        salt = os.urandom(16).hex()
        pin_hash = hashlib.scrypt(pin.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64).hex()
        with self.database() as db:
            db.execute('UPDATE users SET pin_hash=?,pin_salt=? WHERE id=?', (pin_hash, salt, other_id))
        self.public.call('/api/login', 'POST', {'username': self.other_account['username'], 'pin': pin}, expect=401)
        outbox = self.owner.call('/api/employee/test-outbox')['outbox']
        require(all(row['status'] == 'sandbox_recorded' for row in outbox), 'No sandbox outbox item may claim live delivery')
        return 'Wrong-tech guessed job/media/note denied; original photo privilege; executable/HEIC/oversize rejected; revoke, disable and expiry take immediate effect'

    def browser_views(self):
        from playwright.sync_api import sync_playwright
        errors = []
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path=None if os.name=='nt' else '/usr/bin/chromium', args=['--no-sandbox', '--disable-dev-shm-usage'])
            for account, viewport, label in [(self.tech_account, {'width': 390, 'height': 844}, 'phone'), (self.desk_account, {'width': 1440, 'height': 1000}, 'desk')]:
                context = browser.new_context(viewport=viewport)
                page = context.new_page()
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(self.base + '/employee.html')
                page.locator('#employee-login [name=username]').fill(account['username'])
                page.locator('#employee-login [name=password]').fill(account['password'])
                page.locator('#employee-login button').click()
                page.locator('[data-route=jobs]').wait_for()
                page.locator('[data-route=jobs]').click()
                page.locator('[data-job="' + str(self.job_id) + '"]').first.wait_for()
                require('TEST APP' in page.locator('.test-banner').inner_text(), 'Test banner must be visible')
                require(page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Employee workspace horizontally overflows viewport')
                page.screenshot(path=str(self.screenshots / f'employee-{label}-jobs.png'), full_page=True)
                page.locator('[data-job="' + str(self.job_id) + '"]').first.click()
                page.locator('#job-note').wait_for()
                page.screenshot(path=str(self.screenshots / f'employee-{label}-job.png'), full_page=True)
                require(page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Job detail horizontally overflows viewport')
                page.goto(self.base + '/vehicle-checkin.html?workOrderId=' + str(self.job_id))
                page.get_by_role('heading', name='Vehicle check-in complete', exact=True).wait_for()
                require(page.locator('.user-chip').is_visible(), 'Active employee must remain visible in mobile condition check-in')
                require(account['displayName'] in page.locator('.user-chip').inner_text(), 'Condition check-in must identify the active employee')
                require(page.locator('#checkinPhotos img').count() == 2, 'Completed check-in must show both retained condition photos')
                require(page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Condition check-in horizontally overflows viewport')
                page.screenshot(path=str(self.screenshots / f'employee-{label}-checkin.png'), full_page=True)
                page.goto(self.base + '/employee.html?job=' + str(self.job_id))
                page.locator('#job-note').wait_for()
                if label == 'desk':
                    page.locator('[data-route=queues]').click()
                    page.locator('[data-queue]').first.wait_for()
                    page.screenshot(path=str(self.screenshots / 'employee-desk-queues.png'), full_page=True)
                    page.locator('[data-route=intake]').click()
                    page.locator('#intake-search').wait_for()
                    page.screenshot(path=str(self.screenshots / 'employee-desk-intake.png'), full_page=True)
                context.close()
            browser.close()
        require(not errors, 'Browser JavaScript errors: ' + '; '.join(errors))
        return 'Chromium desktop and 390px phone emulation: actual role login, My Jobs, job detail, desk queues/intake; no page errors or horizontal overflow'

    def browser_sign(self, token, method='drawn'):
        from playwright.sync_api import sync_playwright
        record = self.public.call('/api/employee/signing/session', token=token)['document']
        errors = []
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path=None if os.name=='nt' else '/usr/bin/chromium', args=['--no-sandbox', '--disable-dev-shm-usage'])
            context = browser.new_context(viewport={'width': 820, 'height': 1180}, has_touch=True)
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(self.base + '/employee-signing.html#' + token)
            page.locator('#signature-form').wait_for(state='visible')
            page.reload()
            page.locator('#signature-form').wait_for(state='visible')
            require(page.locator('#document').inner_text().find('Free Diagnostic with authorized repair.') >= 0, 'Exact diagnostic offer missing')
            require('Customer signing' not in page.locator('body').inner_text() or not page.locator('.employee-nav').count(), 'Signing page must not show staff navigation')
            page.locator('#signer-name').fill('Synthetic Customer')
            page.locator('#signer-authority').select_option(label='Authorized representative of the owner')
            canvas = page.locator('#signature-canvas')
            canvas.scroll_into_view_if_needed()
            box = canvas.bounding_box()
            page.mouse.move(box['x'] + 20, box['y'] + 50)
            page.mouse.down()
            page.mouse.move(box['x'] + 160, box['y'] + 90, steps=8)
            page.mouse.up()
            page.locator('#clear-signature').click()
            page.set_viewport_size({'width': 1180, 'height': 820})
            canvas.scroll_into_view_if_needed()
            box = canvas.bounding_box()
            page.mouse.move(box['x'] + 30, box['y'] + 50)
            page.mouse.down()
            page.mouse.move(box['x'] + 130, box['y'] + 95, steps=8)
            page.mouse.move(box['x'] + 230, box['y'] + 40, steps=8)
            page.mouse.up()
            page.set_viewport_size({'width': 820, 'height': 1180})
            if method == 'typed':
                page.locator('[name="signature-method"][value=typed]').check()
                page.locator('#typed-signature').fill('Synthetic Customer')
            page.locator('#agree').check()
            context.set_offline(True)
            page.locator('#accept').click()
            page.locator('#submission-status').filter(has_text='not confirmed').wait_for()
            with self.database() as db:
                require(db.execute('SELECT status FROM employee_signing_documents WHERE id=?', (record['id'],)).fetchone()[0] == 'pending', 'Offline signature must not be accepted')
            context.set_offline(False)
            suffix = '' if method == 'drawn' else '-typed'
            page.screenshot(path=str(self.screenshots / f'employee-tablet-signing{suffix}.png'), full_page=True)
            page.locator('#accept').click()
            page.locator('#receipt').wait_for(state='visible')
            with page.expect_download() as download_event:
                page.locator('#download-pdf').click()
            download = download_event.value
            target = self.root / 'browser-synthetic-receipt.pdf'
            download.save_as(target)
            require(target.read_bytes().startswith(b'%PDF-'), 'Browser receipt download must be actual PDF')
            page.screenshot(path=str(self.screenshots / f'employee-tablet-receipt{suffix}.png'), full_page=True)
            page.locator('#finish').click()
            require(not page.locator('#document').is_visible(), 'Finish must clear sensitive document')
            page.goto(self.base + '/employee.html')
            page.locator('#employee-login').wait_for()
            page.go_back()
            page.locator('#ended').wait_for(state='visible')
            context.close()
            browser.close()
        require(not errors, 'Signing JavaScript errors: ' + '; '.join(errors))
        self.public.call('/api/employee/signing/session', token=token, expect=410)
        self.desk.login(self.desk_account)
        return record

    def cross_tab_handoff(self):
        from playwright.sync_api import sync_playwright
        document = self.new_document('diagnostic_authorization', 'Synthetic cross-tab privacy check. Inspect only; no repair authorized.')
        errors = []
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, executable_path=None if os.name=='nt' else '/usr/bin/chromium', args=['--no-sandbox', '--disable-dev-shm-usage'])
            context = browser.new_context(viewport={'width': 820, 'height': 1180}, has_touch=True)
            first = context.new_page()
            first.on('pageerror', lambda error: errors.append(str(error)))
            first.goto(self.base + '/employee.html?job=' + str(self.job_id))
            first.locator('#employee-login [name=username]').fill(self.desk_account['username'])
            first.locator('#employee-login [name=password]').fill(self.desk_account['password'])
            first.locator('#employee-login button').click()
            first.locator('#job-note').wait_for()
            second = context.new_page()
            second.on('pageerror', lambda error: errors.append(str(error)))
            second.goto(self.base + '/employee.html?job=' + str(self.job_id))
            second.bring_to_front()
            second.locator('#job-note').wait_for()
            require(self.customer['name'] in second.locator('body').inner_text(), 'Second staff tab must contain private synthetic records before handoff')
            legacy = context.new_page()
            legacy.on('pageerror', lambda error: errors.append(str(error)))
            legacy.goto(self.base + '/vehicle-checkin.html?workOrderId=' + str(self.job_id))
            legacy.bring_to_front()
            legacy.get_by_role('heading', name='Vehicle check-in complete', exact=True).wait_for()
            require(self.customer['name'] in legacy.locator('body').inner_text(), 'Legacy staff tab must contain private synthetic records before handoff')
            copied_staff_cookie = '; '.join(cookie['name'] + '=' + cookie['value'] for cookie in context.cookies() if cookie['name'].startswith('employee_test_'))
            first.bring_to_front()
            first.locator('#job-note').wait_for()
            first.locator('summary').filter(has_text='Customer signatures & receipts').click()
            first.locator('#load-documents').click()
            first.locator('[data-handoff="' + str(document['id']) + '"]').click()
            first.locator('[data-start-handoff="' + str(document['id']) + '"]').click()
            first.locator('#signature-form').wait_for(state='visible')
            token = first.url.split('#', 1)[1]
            self.public.call('/api/employee/jobs', headers={'cookie': copied_staff_cookie}, expect=401)
            for old_tab in [second, legacy]:
                old_tab.bring_to_front()
                old_tab.locator('#employee-device-access-guard').wait_for(state='visible')
                old_tab.wait_for_function("""()=>!document.querySelector('#job-note')&&!document.querySelector('#checkinPhotos')""")
                body = old_tab.locator('body').inner_text()
                require(self.customer['name'] not in body and 'intermittent vibration' not in body, 'Old staff tab still exposes the prior customer after handoff')
                require(old_tab.locator('#job-note').count() == 0 and old_tab.locator('#checkinPhotos').count() == 0, 'Old staff private DOM must be removed, including hidden forms and photos')
                status = old_tab.evaluate("""async()=>{const r=await fetch('/api/employee/jobs',{cache:'no-store'});return r.status;}""")
                require(status in [401, 423], 'Old tab must have no staff API authority')
            second.screenshot(path=str(self.screenshots / 'employee-tablet-cross-tab-lock.png'), full_page=True)
            second.bring_to_front()
            second.locator('#employee-device-access-guard a[href="/employee.html"]').click()
            try:
                second.locator('#employee-login').wait_for(state='visible')
            except Exception as error:
                second.screenshot(path=str(self.root / 'cross-tab-return-failure.png'), full_page=True)
                raise AssertionError('Password return did not show the login form at ' + second.url + ': ' + second.locator('body').inner_text()[:1200]) from error
            second.locator('#employee-login [name=username]').fill(self.desk_account['username'])
            second.locator('#employee-login [name=password]').fill(self.desk_account['password'])
            second.locator('#employee-login button').click()
            second.locator('[data-route=jobs]').wait_for()
            self.public.call('/api/employee/signing/session', token=token, expect=410)
            first.bring_to_front()
            first.locator('#ended').wait_for(state='visible')
            require(not first.locator('#document').is_visible() and not first.locator('#signature-form').is_visible(), 'Returning to staff mode must clear the previous customer view')
            second.bring_to_front()
            second.goto(self.base + '/employee.html?job=' + str(self.job_id))
            second.locator('#job-note').wait_for()
            require(self.customer['name'] in second.locator('body').inner_text(), 'Fresh password sign-in must restore authorized staff access')
            context.close()
            browser.close()
        require(not errors, 'Cross-tab JavaScript errors: ' + '; '.join(errors))
        return 'Same-cookie tablet: two loaded employee tabs plus legacy condition tab lose private DOM; staff API and copied cookie denied; password restores staff access, revokes abandoned capability and clears previous customer view'

    def capability(self, document):
        copied = Client(self.base)
        for cookie in self.desk.jar:
            copied.jar.set_cookie(copy.copy(cookie))
        result = self.desk.call(f'/api/employee/signing/documents/{document["id"]}/session', 'POST', {}, expect=[200, 201])
        require(self.desk.call('/api/me').get('user') is None, 'Handoff must revoke staff session')
        require(copied.call('/api/me').get('user') is None, 'Copied prior employee cookie must be revoked on the server')
        for path in ['/api/employee/jobs', '/api/pos/customers', f'/api/media/{self.media_id}']:
            self.desk.call(path, expect=423)
        return urllib.parse.unquote(result['url'].split('#', 1)[1])

    def accept(self, token, method='typed'):
        record = self.public.call('/api/employee/signing/session', token=token)['document']
        signature = {'method': 'typed', 'text': 'Synthetic Customer'} if method == 'typed' else {'method': 'drawn', 'strokes': [[{'x': .1, 'y': .2}, {'x': .3, 'y': .4}, {'x': .7, 'y': .2}]]}
        body = {'signerName': 'Synthetic Customer', 'signerAuthority': 'Owner of machine', 'agree': True, 'snapshotSha256': record.get('snapshotSha256', record.get('snapshot_sha256')), 'signature': signature, 'requestKey': key()}
        self.public.call('/api/employee/signing/session/complete', 'POST', body, token=token, expect=[200, 201])
        self.public.call('/api/employee/signing/session', token=token, expect=[401, 403, 409, 410])
        self.desk.login(self.desk_account)
        return record

    def signing(self):
        documents = self.desk.call(f'/api/employee/signing/documents?workOrderId={self.job_id}')
        self.kinds = documents['kinds']
        intake_kind = next(k for k in self.kinds if 'intake' in k)
        repair_kind = next(k for k in self.kinds if 'repair' in k)
        self.intake_document = self.new_document(intake_kind, 'Condition acknowledgment only; no repair authorization.')
        token = self.capability(self.intake_document)
        for path in ['/api/pos/customers', '/api/users', '/api/employee/jobs', self.job_path, f'/api/media/{self.media_id}']:
            self.public.call(path, token=token, expect=[401, 403])
        self.browser_sign(token)
        diagnostic_document = self.new_document('diagnostic_authorization', 'Inspect vibration only. Free Diagnostic with authorized repair; no diagnostic charge established.')
        self.browser_sign(self.capability(diagnostic_document), 'typed')
        self.repair_document = self.new_document(repair_kind, 'Inspect vibration and report findings.')
        token = self.capability(self.repair_document)
        self.accept(token)
        pdf, headers, _ = self.desk.call(f'/api/employee/signing/documents/{self.repair_document["id"]}/document', raw=True)
        require(pdf.startswith(b'%PDF-'), 'Signed receipt must be an actual PDF')
        require('no-store' in headers.get('cache-control', ''), 'Signed PDF must be private no-store')
        self.pdf_sha256 = hashlib.sha256(pdf).hexdigest()
        return 'Separate intake and repair signatures; staff revoked on handoff; capability isolated/one-use; signed PDF retrievable'

    def work_and_pickup(self):
        current = self.desk.call(f'/api/work-orders/{self.job_id}')['workOrder']
        self.desk.call(f'/api/pos/work-orders/{self.job_id}', 'PATCH', {'estimate_total': 125, 'expectedRevision': current['revision']})
        self.tech.call(self.job_path + '/labor', 'POST', {'requestKey': key(), 'action': 'start', 'mode': 'repair'}, expect=409)
        self.supplement_document = self.new_document('supplemental_approval', 'Inspect vibration and replace the synthetic damaged gasket; full revised total $125.')
        token = self.capability(self.supplement_document)
        self.accept(token, 'drawn')
        labor = self.tech.call(self.job_path + '/labor', 'POST', {'requestKey': key(), 'action': 'start', 'mode': 'repair'}, expect=[200, 201])
        job = self.tech.call(self.job_path)['job']
        self.tech.call(self.job_path + '/labor', 'POST', {'requestKey': key(), 'action': 'finish', 'sessionId': labor['sessionId']}, expect=[200, 201])
        job = self.tech.call(self.job_path)['job']
        self.tech.call(self.job_path, 'PATCH', {'version': job['version'], 'progress': 'repair_complete'})
        job = self.tech.call(self.job_path)['job']
        self.desk.call(self.job_path, 'PATCH', {'version': job['version'], 'progress': 'ready'}, expect=409)
        self.tech.call(self.job_path + '/qc', 'POST', {'requestKey': key(), 'checklist': {'authorizedWorkVerified': True, 'fastenersFluidsChecked': True, 'functionTestPassed': True, 'evidenceRecorded': True}, 'results': 'Synthetic function test passed.'}, expect=[200, 201])
        job = self.tech.call(self.job_path)['job']
        self.desk.call(self.job_path, 'PATCH', {'version': job['version'], 'progress': 'ready'})
        release = '/api/shop/vehicles/' + str(self.vehicles[0]['id']) + '/check-out'
        self.desk.call(release, 'POST', {'recipient': 'Synthetic Customer'}, expect=409)
        pickup_document = self.new_document('pickup_acknowledgment', 'Synthetic Customer collects the machine, trailer and lanyard after settled service.')
        self.accept(self.capability(pickup_document))
        self.desk.call(release, 'POST', {'recipient': 'Synthetic Customer'}, expect=409)
        self.tech.call(f'/api/pos/work-orders/{self.job_id}/payments', 'POST', {'method': 'cash', 'amount': '125.00', 'verified': True, 'idempotencyKey': key()}, expect=403)
        self.owner.call(f'/api/pos/work-orders/{self.job_id}/payments', 'POST', {'method': 'cash', 'amount': '125.00', 'verified': True, 'idempotencyKey': key()}, expect=201)
        self.desk.call(release, 'POST', {'recipient': 'Wrong Synthetic Collector'}, expect=409)
        self.desk.call(release, 'POST', {'recipient': 'Synthetic Customer', 'notes': 'Synthetic customer collected machine.'})
        self.desk.call(release, 'POST', {'recipient': 'Synthetic Customer'}, expect=409)
        with self.database() as db:
            row = db.execute('SELECT status,checked_out_by FROM unit_custody WHERE vehicle_id=?', (self.vehicles[0]['id'],)).fetchone()
            require(row['status'] == 'checked_out' and row['checked_out_by'], 'Custody must record settled physical release and actor')
        return 'Labor/authorization/QC gates, unpaid block, denied technician payment, settled desk release and duplicate-release protection'

    def persistence_and_restore(self):
        original_media, _, _ = self.owner.call(f'/api/media/{self.media_id}', raw=True)
        original_hash = hashlib.sha256(original_media).hexdigest()
        self.stop()
        with self.database() as db:
            db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
        script = """import fs from 'node:fs'; import path from 'node:path';
import {createFullBackup,fingerprint,photoTree} from './scripts/backup-all.mjs';
import {restoreFullBackup,validateBackup} from './scripts/restore-all.mjs';
const c=JSON.parse(fs.readFileSync(0,'utf8'));
const before=fingerprint(c.databasePath), photos=photoTree(c.uploadsPath);
const backup=createFullBackup(c); validateBackup(backup);
const dest=path.join(c.backupRoot,'isolated-restore');fs.mkdirSync(dest);
restoreFullBackup(backup,{databasePath:path.join(dest,'restored.sqlite'),uploadsPath:path.join(dest,'uploads')});
if(JSON.stringify(photos)!==JSON.stringify(photoTree(path.join(dest,'uploads')))) throw Error('Restored file tree differs');
if(JSON.stringify(before)!==JSON.stringify(fingerprint(c.databasePath)))throw Error('Backup changed source');
console.log(JSON.stringify({backup,restored:path.join(dest,'restored.sqlite'),files:photos.files?.length??photos.length}));"""
        payload = {'databasePath': str(self.db_path), 'uploadsPath': str(self.root / 'uploads'), 'backupRoot': str(self.root / 'qa-backups')}
        result = subprocess.run([self.args.node, '--input-type=module', '-e', script], cwd=APP, input=json.dumps(payload), capture_output=True, text=True, check=True)
        restored = json.loads(result.stdout.strip())
        with sqlite3.connect(restored['restored']) as db:
            require(db.execute('SELECT COUNT(*) FROM work_orders WHERE id=?', (self.job_id,)).fetchone()[0] == 1, 'Restored database lost journey')
        self.start()
        self.owner.login(self.owner_account)
        media, _, _ = self.owner.call(f'/api/media/{self.media_id}', raw=True)
        require(hashlib.sha256(media).hexdigest() == original_hash, 'Restart changed photo evidence')
        pdf, _, _ = self.owner.call(f'/api/employee/signing/documents/{self.repair_document["id"]}/document', raw=True)
        require(hashlib.sha256(pdf).hexdigest() == self.pdf_sha256, 'Restart changed signed PDF')
        return 'Stopped/restarted persistent server; verified database+upload backup and isolated restore; photo and signed PDF unchanged'

    def output(self):
        summary = {'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'syntheticOnly': True, 'physicalDevicesTested': False, 'runtime': str(self.root), 'results': self.results}
        output = self.root / 'independent-qa-results.json'
        output.write_text(json.dumps(summary, indent=2) + '\n')
        os.chmod(output, 0o600)
        return summary

    def run(self):
        try:
            if not self.record('Fresh isolated test environment', self.setup):
                return
            self.record('HTTP authentication and role boundaries', self.initial_security)
            if self.record('Persistent intake, photos, assignment and technician findings', self.journey):
                self.record('Adversarial API, session revocation and upload rejection', self.adversarial_access_and_uploads)
                self.record('Desktop and phone browser workspaces', self.browser_views)
                self.record('Shared tablet handoff clears other open staff tabs', self.cross_tab_handoff)
                if self.record('Native signing, private handoff and PDF', self.signing):
                    self.record('Authorized repair, QC and paid/unpaid pickup', self.work_and_pickup)
                    self.record('Restart and full backup/restore including evidence', self.persistence_and_restore)
        finally:
            self.stop()
            self.output()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', default=os.environ.get('EMPLOYEE_QA_NODE', 'node'))
    parser.add_argument('--port', type=int, default=18881)
    parser.add_argument('--runtime-root')
    args = parser.parse_args()
    require(1024 <= args.port <= 65535, 'Use an unprivileged local QA port')
    with socket.socket() as check:
        check.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        check.bind(('127.0.0.1', args.port))
    suite = Acceptance(args)
    suite.run()
    print(f'Private evidence: {suite.root / "independent-qa-results.json"}')
    raise SystemExit(1 if any(row['status'] == 'FAIL' for row in suite.results) else 0)


if __name__ == '__main__':
    main()


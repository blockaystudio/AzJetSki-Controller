"""Focused employee UI checks against an already running isolated fictional test runtime.
EMPLOYEE_UI_BASE=http://127.0.0.1:18884 EMPLOYEE_UI_RUNTIME=/tmp/employee-ui-review python test/browser_employee_frontend.py
Credentials are read locally and never printed. This test creates fictional records.
"""
import json
import os
from pathlib import Path
import uuid
from playwright.sync_api import sync_playwright, expect

BASE=os.environ.get('EMPLOYEE_UI_BASE','http://127.0.0.1:18884')
RUNTIME=Path(os.environ.get('EMPLOYEE_UI_RUNTIME','/tmp/employee-ui-review'))
ARTIFACTS=RUNTIME/'frontend-artifacts'
ARTIFACTS.mkdir(exist_ok=True)
accounts=json.loads((RUNTIME/'credentials.json').read_text())['accounts']
advisor=next(row for row in accounts if row['role']=='service_writer')

with sync_playwright() as playwright:
 browser=playwright.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 page=browser.new_page(viewport={'width':1440,'height':1000})
 errors=[]
 page.on('pageerror',lambda error: errors.append(str(error)))
 page.goto(BASE+'/employee.html')
 expect(page.locator('#employee-login')).to_be_visible()
 page.locator('[name=username]').fill(advisor['username'])
 page.locator('[name=password]').fill(advisor['password'])
 page.locator('#employee-login button').click()
 expect(page.get_by_role('heading',name='Front desk',exact=True)).to_be_visible()
 expect(page.get_by_text(advisor['displayName'],exact=True)).to_be_visible()
 page.locator('[data-route=intake]').first.click()
 page.locator('#intake-new-customer').click()
 customer='Fictional UI '+uuid.uuid4().hex[:7]
 page.locator('#intake-customer [name=name]').fill(customer)
 page.locator('#intake-customer [name=phone]').fill('(480) 555-0197')
 page.locator('#intake-customer [name=allowDuplicate]').check()
 page.locator('#intake-customer button[type=submit], #intake-customer button:not([type])').first.click()
 expect(page.get_by_role('heading',name='2. Confirm exact machine')).to_be_visible()
 page.locator('#intake-add-vehicle').click()
 page.locator('#intake-vehicle [name=category]').select_option('Dirt bike')
 page.locator('#intake-vehicle [name=identity_unknown]').check()
 page.locator('#intake-vehicle [name=registration]').fill('Fictional registration unknown')
 page.locator('#intake-vehicle button:not([type])').click()
 expect(page.locator('#intake-complaint')).to_be_visible()
 page.locator('#intake-complaint [name=complaint]').fill('Customer says fictional motor stalls under load.')
 page.locator('#intake-complaint [name=lotLocation]').select_option('Front lot')
 page.locator('#intake-complaint [name=keysTag]').fill('No keys')
 page.locator('#intake-complaint [name=notes]').fill('Fictional left panel scrape; no loose belongings. Fuel and battery not checked.')
 page.locator('#intake-complaint button:not([type])').click()
 page.locator('#intake-save').click()
 expect(page.get_by_role('heading',name='Work order saved',exact=True)).to_be_visible(timeout=15000)
 page.locator('#intake-open-job').click()
 expect(page.locator('#job-note')).to_be_visible()
 page.locator('#job-note [name=body]').fill('Fictional <script>alert("no")</script> finding; internal only.')
 page.locator('#job-note button').click()
 expect(page.get_by_text('Fictional <script>alert("no")</script> finding; internal only.',exact=True)).to_be_visible()
 expect(page.locator('#employee-status')).to_contain_text('No customer message was sent')
 # Device draft survives a fresh authenticated read and remains scoped to job/user.
 page.locator('#job-note [name=body]').fill('Fictional pending note retained through refresh.')
 page.reload()
 expect(page.locator('#job-note [name=body]')).to_have_value('Fictional pending note retained through refresh.')
 page.locator('#job-note [name=body]').fill('')
 page.locator('#job-progress [name=progress]').select_option('waiting_authorization')
 page.locator('#job-progress [name=nextAction]').fill('Request separate diagnostic authorization.')
 page.locator('#job-progress button').click()
 expect(page.locator('#employee-status')).to_contain_text('Progress accepted')
 # A newer server revision cannot silently absorb an older local progress draft.
 page.locator('#job-progress [name=nextAction]').fill('Fictional earlier device edit to review.')
 page.evaluate('''async()=>{const id=new URLSearchParams(location.search).get('job');const {job}=await fetch('/api/employee/jobs/'+id).then(r=>r.json());const r=await fetch('/api/employee/jobs/'+id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({version:job.version,nextAction:'Fictional concurrent server edit.'})});if(!r.ok)throw Error('Concurrent fixture failed');}''')
 page.reload()
 expect(page.get_by_text('Device draft needs review',exact=True)).to_be_visible()
 expect(page.locator('#job-progress [name=nextAction]')).to_have_value('Fictional concurrent server edit.')
 expect(page.locator('#job-progress button')).to_be_disabled()
 page.locator('[data-restore-draft]').click()
 expect(page.locator('#job-progress [name=nextAction]')).to_have_value('Fictional earlier device edit to review.')
 page.locator('#job-progress button').click()
 expect(page.locator('#employee-status')).to_contain_text('Progress accepted')
 # Customer-visible drafts do not implicitly send; the separate button records a sandbox outbox entry.
 page.get_by_text('Customer communication & pickup',exact=True).click()
 page.locator('#job-message [name=body]').fill('Fictional preview: awaiting separate approval.')
 page.locator('#job-message button').click()
 expect(page.locator('#employee-status')).to_contain_text('No live delivery occurred')
 page.get_by_text('Customer communication & pickup',exact=True).click()
 page.locator('#inspect-outbox').click()
 expect(page.locator('#test-outbox')).to_contain_text('sandbox_recorded')
 # Rejected originals remain recoverable and explicitly removable from Device drafts.
 page.locator('#job-photos summary').click()
 page.locator('#job-photo-files').set_input_files({'name':'fictional-invalid.png','mimeType':'image/png','buffer':b'<html>This is not an image</html>'})
 expect(page.locator('#photo-queue')).to_contain_text('fictional-invalid.png')
 expect(page.locator('#photo-queue')).to_contain_text('could not be decoded',timeout=10000)
 page.locator('[data-route=drafts]').first.click()
 expect(page.get_by_text('fictional-invalid.png',exact=True)).to_be_visible()
 page.locator('[data-remove-queued]').click()
 expect(page.get_by_text('No queued photos for this employee.',exact=True)).to_be_visible()
 page.locator('[data-resume]').first.click()
 expect(page.locator('#job-note')).to_be_visible()
 for width in [390,768,1440]:
  page.set_viewport_size({'width':width,'height':950})
  size=page.evaluate('({width:innerWidth,scroll:document.documentElement.scrollWidth})')
  assert size['scroll']<=size['width']+1,size
  page.screenshot(path=str(ARTIFACTS/f'job-{width}.png'),full_page=True)
 # A private handoff does not persist visible staff data in a history page.
 page.goto(BASE+'/employee.html?view=queues')
 expect(page.get_by_role('heading',name='Front desk',exact=True)).to_be_visible()
 page.screenshot(path=str(ARTIFACTS/'desk-queue.png'),full_page=True)
 assert not errors,errors
 browser.close()
 print('PASS: named login; optional address/email new customer; Dirt bike unknown VIN/readings; work order + condition draft; internal note escaping; refresh draft recovery; explicit concurrent-edit recovery; sandbox outbox; failed photo retained/removable; progress; 390/768/1440 layouts. Screenshots: '+str(ARTIFACTS))


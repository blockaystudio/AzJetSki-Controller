# Employee UI handoff

Implemented additive responsive `/employee.html` using the existing dark Owner Tracker colors, logo and system font. It uses the same authenticated authoritative backend and existing intake, roster, work-order, check-in and custody routes. No Customer Hub, original runtime, provider or production record was accessed. Root owns server feature gating and integration.

Files: `public/employee.html`, `employee-app.js`, `employee-app.css`, `employee.webmanifest`, `employee-sw.js`; tests `test/employee-frontend.test.mjs`, `test/browser_employee_frontend.py`.

## Employee flows

- Named employee password login and visible active employee / sign out. Technician opens My Jobs; desk opens operational queues. Navigation exposes no employee admin, finance, purchase or payment screen to technicians.
- Guided new intake: normalized phone/name search; required name + contact phone; optional email and no fabricated address; explicit separate-customer confirmation for likely matches; multiple machines; Dirt bike; VIN-only new identity field with legacy HIN/serial read fallback; explicit unknown VIN, hours and mileage; hours/miles/km units and registration. A saved customer missing contact information is updated in place with its captured revision.
- Complaint remains identified as customer wording. Optional symptoms, requested work and representative authority are retained. No completion date is promised or repair authority created by intake.
- Standard path saves a linked work order, optionally assigns an existing staff member, and seeds the existing check-in draft with keys/location/condition notes/representative. Existing guided check-in completes the walk-around and photos before intake signing.
- Pre-job custody path records physical arrival through the existing custody API without a work order. Its completion panel explicitly says condition photos/signing still need a linked work order, and offers Create linked work order now. It is not represented as signed or fully documented intake.
- Job workspace separates progress, approval/cap, parts, QC, payment and custody. Findings, faults, measurements with units, internal notes, customer-facing drafts, work performed and blockers; parts requests with optional existing photo; diagnostic/repair timers and audited corrections; QC and manager exception review; service history.
- Original photos queue in IndexedDB by employee + job, preserving stable request keys on failure/retry. The UI shows queued/uploading/rejected/accepted accurately. HEIC failures provide JPEG / compatible-camera fallback. Saved photos support audited correction; server enforces immutable check-in evidence.
- Desk documents include five separate document kinds, exact scope, saved full estimate, versioned terms, pending/signed/declined/paper/void/superseded states, PDF and exact signed-record downloads. “Record paper receipt” is explicitly unverified and grants no repair authority.
- Hand to customer first shows private handoff/draft notice, then starts the server session, clears staff DOM and uses `location.replace`. Returning requires employee password. `pagehide` blanks staff DOM and bfcache `pageshow` checks `/api/me` before rendering records.
- Customer-facing drafts and visibility flags send nothing. The separate intentional Queue test message action passes `previewConfirmed:true` and reports a sandbox outbox record, never live delivery. Inspect test outbox displays only this job’s records. Completed-contact action records actual completed contact separately. Physical release posts `releasedTo` and stated authority; server enforces signed pickup, readiness, QC and settled payment.

## Pending work and privacy

Text drafts use localStorage scoped to employee + job/form; unfinished intake uses employee + intake. Search results and matching customer lists are excluded from persisted intake. Signed snapshots and signature images are never cached by this UI. Changing progress/document revisions displays retained earlier draft values and requires intentional review/restore instead of silently overwriting a newer saved record.

Device drafts provides explicit resume/removal for text drafts and all of the authenticated employee’s queued photos. Logout and handoff explain retained pending work. Storage failures instruct employees to keep the page open and save before leaving. A server error or offline state never reports finalization. Retry keys are retained before submission. Existing `IntakeSession` uncertain-result handling blocks automatic replay until saved records are reviewed.

The service worker allowlists public JS, CSS, logo and manifest only; it handles no HTML, API, private media, signed document, query-string or customer signing request. It does not cache server responses containing records. Installed launch and all accepted work require the shop server. Browser offline status and API errors explain that a local draft is not finalized.

Local device drafts are unencrypted browser-profile data. Use a managed employee browser profile, resolve/remove drafts before reassigning a device, and do not share OS/browser access with customers. The dedicated signing UI does not read staff draft storage. Production should evaluate moving durable drafts to authenticated server storage and a managed kiosk profile; current test workflow intentionally retains interrupted work for recovery.

## Verification

Node 22.23.4 direct run `node test/employee-frontend.test.mjs`: four tests pass (phone duplicate normalization; escaped rendering/Phoenix times/draft scope; uncertain-write no automatic replay; service-worker API/media/signature/HTML exclusion).

Focused Chromium test against separately generated `/tmp/employee-ui-review` on loopback 18884 passed: named desk login; customer with no address/email; Dirt bike with explicit unknown VIN/hours/mileage; work order and core condition draft; escaped internal finding; local note refresh recovery; explicit stale-draft/concurrent-edit review; intentional sandbox outbox creation/inspection; invalid-content photo rejection with queued original recovery and explicit removal; progress save; zero horizontal document overflow at 390, 768 and 1440 pixels. Screenshots are runtime artifacts in `/tmp/employee-ui-review/frontend-artifacts`, not committed private runtime data. Screenshots were visually inspected. Command:

```sh
EMPLOYEE_UI_BASE=http://127.0.0.1:18884 EMPLOYEE_UI_RUNTIME=/tmp/employee-ui-review python3 test/browser_employee_frontend.py
```

This browser script requires a running isolated test server and its generated credentials file; it never prints credentials. It creates fictional records and deliberately confirms a separate test customer if the synthetic phone was used by an earlier run. It does not exercise a production provider. Root’s independent QA covers integrated signing/privacy/security/media workflow. Automated Chromium viewport checks are not physical iPhone/iPad/Windows certification; physical devices, screen-lock/background behavior and an operational two-minute returning-intake pilot still need real shop-device validation.

## Short desk guide

1. Sign in with your own employee password. Check the TEST APP banner and active name.
2. New intake → search phone/name → choose the exact customer and machine, or explicitly add the required new records. Enter the complaint and any representative’s authority.
3. Save the work order. Open Condition photos & check-in, complete the walk-around and save evidence or an approved reasoned exception. A pre-job arrival needs a linked work order before this step.
4. Open the job’s Customer signatures & receipts. Review exact saved scope/fees, select the correct separate document, prepare it and review its terms. Hand to customer starts the private session and locks staff access.
5. Reauthenticate after signing; download the signed PDF. Check separate diagnostic/repair authorization before work starts.
6. Use desk queues and job communication preview intentionally. Record completed contact separately. At pickup complete the separate pickup acknowledgment, verify readiness/QC/payment, and record the receiving person and authority.

## Short technician guide

1. My Jobs → confirm exact machine, authorization/cap, key tag, location and next action.
2. Add internal finding, fault or measurement; attach original evidence in the correct category. Confirm saved status; retry failed queued photos from the job or Device drafts.
3. Request parts, record diagnostic/repair time, and record blockers or recommended work. A customer-facing draft sends nothing and grants no approval.
4. Record work performed, finish/pause labor, mark repair complete, and save actual QC results or exceptions. Desk makes readiness/contact/payment/release decisions separately.
5. Before signing out, resolve pending device work or explicitly retain it for your next sign-in.

## Shared-tablet cross-tab guard follow-up

Added `public/employee-device-guard.js`, directly imported by the employee and customer-signing modules. Root injects it into the other staff HTML pages when the employee feature is enabled. After an accepted handoff and before navigation, a generic lock signal uses BroadcastChannel plus a storage-event fallback. It contains only `{version, kind, epoch}`; no names, record IDs, tokens, credentials, notes or signature data are broadcast or cached.

Other staff tabs remove their readable body DOM and keep an opaque full-window cover against late asynchronous rendering. Foreground/focus checks cover the page before fetching `/api/me`; the guard compares the currently accepted employee ID and role before revealing a retained staff view. A failed/offline check stays covered. Returning from browser history reloads the page. Successful login/logout requests on employee or legacy staff pages signal other contexts to reload with the current session. The guard preserves pending text/photo storage and exposes a password-sign-in recovery link.

A customer-signing page announces the lock without fetching staff APIs. A different tab’s later auth/lock signal clears its old customer document, canvas, receipt object URLs and URL token through the signing page’s existing clear routine. Late in-flight document/receipt responses cannot render after that closure. The originating page never receives its own signal. New unit coverage rejects unknown signal types and any additional payload fields; direct Node 22 run now passes five frontend tests. Independent QA owns the same-context employee + legacy + old-customer cross-tab acceptance run.


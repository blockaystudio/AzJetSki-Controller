# Employee testing evidence

Independent acceptance passed on 2026-11-13: **9 persistent HTTP/browser acceptance groups and 9 cross-module migration/security tests**. The independent QA server was stopped after the run. The automated journey used loopback; managed test publication evidence is recorded below. These checks do not establish production readiness.

The QA runtime was created from empty storage with independently generated private credentials. No real customer data, production configuration, live provider calls, or card data was used. Runtime credentials, cookies, capability tokens, generated PDFs, logs, SQLite databases and backups remain outside Git. The screenshots contain fictional customers and a synthetic mouse-drawn signature.

Reproduce from the app directory with Node 22, Python Playwright and Chromium installed:

```sh
node test/employee-security.test.mjs
python test/employee-e2e.py --node /absolute/path/to/node22
```

In this executor Node was `/home/agent/.npm/_npx/52027bd8fc0022aa/node_modules/node/bin/node`, version `v22.23.4`; the browser was `/usr/bin/chromium`. The Python harness creates a new private runtime on loopback port 18881, reads its generated role credentials privately, runs real HTTP requests and Chromium, stops/restarts the server, verifies a separate restored copy and leaves private results for inspection. Use `--port` to choose another unused unprivileged loopback port. It rejects an existing runtime directory and has no production URL/database option. Local sockets and Chromium required execution outside the restrictive command sandbox.

The complete successful run ended at `2026-11-13T08:45:49Z`. Private evidence is `/tmp/employee-independent-qa-evk2d4e3/runtime/independent-qa-results.json`.

| Acceptance group | Observed result |
| --- | --- |
| Fresh isolated environment | New persisted SQLite database, separate uploads, unique cookie name, generated owner/front-desk/two technician passwords; explicit employee test mode |
| Authentication and permissions | Anonymous staff APIs denied; technician financial/admin/customer-directory/desk queue access denied; foreign-origin login rejected |
| Intake and technician evidence | One customer with two distinct machines; exact assignment; completed checklist and two decoded condition photos; third categorized photo; explicit custody/location/key tag/representative/accessory/damage observations; findings and measurement units; internal default; parts request; replay-safe evidence; stale desk/technician write rejected; seven desk queues present |
| Adversarial API and uploads | Wrong technician guessed job, note, media and original download denied; front-desk original denied while assigned technician allowed; executable bytes, oversized image and unsupported HEIC rejected; HEIC returns an actionable JPEG fallback; revocation, disabling, expiry and short-PIN rejection verified |
| Desktop and phone browser | Actual named role login; My Jobs and job detail at 390px; desktop jobs, queues and intake; no JavaScript page errors or horizontal overflow |
| Shared-tablet cross-tab privacy | Actual UI handoff with two already-loaded employee job tabs and a legacy condition tab sharing cookies; old private DOM/forms/photos removed; foreground requires the password-return screen; APIs return 423 and copied revoked staff cookie returns 401; fresh password sign-in restores authorized work, revokes the abandoned customer capability with 410, and clears the previous customer tab |
| Private native signing | Separate intake, diagnostic and repair documents; actual tablet-emulated drawn and typed signing; clear/reset, resize and refresh; offline submit remains pending; retry accepted by server; actual PDF downloads; copied prior staff cookie revoked; kiosk staff API lock; capability cannot retrieve other staff APIs; one-use completion; finish clears sensitive view and back navigation requires sign-in |
| Repair, approval, QC and pickup | Estimate change from $100 to $125 blocks labor; signed supplemental approval uses replacement full total; labor starts/finishes; Ready blocked before QC; current passed QC enables Ready; pickup acknowledgment required; unpaid release blocked; technician payment denied; confirmed synthetic cash settles $125; wrong pickup signer blocked; authorized recipient released once and custody actor recorded |
| Restart and recovery | Same database survives server stop/restart; retained photo and signed PDF bytes unchanged; full database/uploads backup validates; isolated restore preserves file hashes, hidden originals and signed documents without modifying source |

Cross-module security tests use temporary fictional on-disk SQLite fixtures and controlled clocks. They verify native approval bridges, changed-price invalidation, explicit void/revocation, mismatched presented snapshot and changed work rejection, idle expiry without an implicit refresh extension, condition-check-in prerequisite for intake documents, no employee identity in customer snapshots or returned receipts, private signed-record access, immutable snapshot/signature/audit rows, PDF tamper fail-closed work gates, and a delayed competing edit returning a conflict. An independent migration test copies a synthetic pre-employee database, applies all four employee module migrations twice, verifies the original file hash is unchanged and verifies original customers, vehicles, work orders, payments, notes and users remain identical. Foreign-key checks pass. These are module integration tests, distinct from browser tests.

The official encrypted backup/restore path was also executed against the stopped completed QA runtime:

```sh
node deploy/employee-test-maintenance.mjs backup --runtime-root /tmp/employee-independent-qa-evk2d4e3/runtime
node deploy/employee-test-maintenance.mjs restore-check --runtime-root /tmp/employee-independent-qa-evk2d4e3/runtime
```

Both succeeded. The isolated proof at `backups/restore-proof-294f436a-0f8a-43a5-9ec3-fcfeea4853ea/restore-proof.json` reports SQLite integrity `ok`, 12 restored upload files, 12 fictional customers, 14 vehicles, 13 work orders, 3 photos, 9 signing documents, 1 sandbox outbox item and `liveRuntimeModified: false`.

Synthetic screenshots were inspected after capture:

| Screenshot | View |
| --- | --- |
| [employee-phone-jobs.png](screenshots/employee-phone-jobs.png) | Assigned technician queue, 390px Chromium emulation |
| [employee-phone-job.png](screenshots/employee-phone-job.png) | Technician evidence and authorization/custody dimensions |
| [employee-desk-jobs.png](screenshots/employee-desk-jobs.png) | Front-desk active jobs |
| [employee-desk-job.png](screenshots/employee-desk-job.png) | Front-desk job workspace |
| [employee-phone-checkin.png](screenshots/employee-phone-checkin.png) | Completed condition record and retained photos, 390px Chromium emulation |
| [employee-desk-checkin.png](screenshots/employee-desk-checkin.png) | Completed condition record and retained photos, desktop Chromium |
| [employee-desk-queues.png](screenshots/employee-desk-queues.png) | Front-desk queues |
| [employee-desk-intake.png](screenshots/employee-desk-intake.png) | Guided intake opening step |
| [employee-tablet-signing.png](screenshots/employee-tablet-signing.png) | Exact intake terms, representative authority, drawn signature and honest interrupted-save state |
| [employee-tablet-receipt.png](screenshots/employee-tablet-receipt.png) | Server-confirmed native receipt |
| [employee-tablet-signing-typed.png](screenshots/employee-tablet-signing-typed.png) | Accessible typed diagnostic signature and honest interrupted-save state |
| [employee-tablet-receipt-typed.png](screenshots/employee-tablet-receipt-typed.png) | Server-confirmed typed-signature receipt |
| [employee-tablet-cross-tab-lock.png](screenshots/employee-tablet-cross-tab-lock.png) | Previously open staff tab cleared and protected during customer handoff |

Integration defects found during independent verification were corrected and retested: nested intake transactions, employee-media route interception, signed-PDF integrity bypass through the retained legacy approval bridge, the intake condition prerequisite, previously loaded staff/customer tabs retaining records across handoff, and omitted JavaScript imports blocking the password-return screen in restricted mode. Pickup recipient matching is enforced and tested. Phone check-in now keeps the active employee visible and shows completed times in America/Phoenix; new PDFs show Phoenix times alongside exact UTC. No unresolved critical defect was observed in the independent tested paths.

The integration owner ran `node test/run-suite.mjs` with Node 22.23.4 against the final frozen release source: **144 JavaScript files passed syntax checks; 420 tests/subtests passed, 0 failed, 0 skipped; all V6/V8/V9/V10/V11 HTTP regression scripts passed**. Output is `/tmp/employee-final-release-all.log`. The same final source passed the independent nine-group journey and nine migration/security cases above. `git diff --exit-code -- projects/customer-hub` succeeded; the Customer Hub was unchanged at independent verification.

Physical Windows, iPad, iPhone and Android devices are unavailable here. Real camera capture/permission denial, genuine HEIC gallery files and orientation metadata from phones, lock/background/low-memory behavior, operating-system keyboard and screen-reader behavior, home-screen installation, real touch handwriting and trusted LAN HTTPS remain pilot checks. Automated resizing, mouse strokes, offline interception and Chromium emulation do not replace them. The complete intake form was inspected; a two-minute returning-customer intake was not measured, and no speed claim is made.

The shared-tab guard covers this app in the same browser profile and origin. It cannot control another browser profile, other sites, operating-system app switching or browser/OS thumbnails. Customer signing tablets still need a dedicated managed browser profile and a physically tested Guided Access/kiosk or equivalent device restriction; close unrelated authenticated apps and tabs before handoff. Managed-site HTTPS login/readback below does not establish shop LAN certificate trust or these physical-device restrictions.

Owner policy wording, warranty/customer-supplied-parts wording, protected recovery-key custody, scheduled/off-device backup operations, physical-device acceptance and production configuration must be reviewed before a real-data pilot. Actual older-binary rollback compatibility and recovery reconciliation need a release rehearsal; current-code restore is proven above. Production cutover, live messaging, payments and purchasing remain separately authorized work.

## Managed private test publication

A separate owner-private synthetic Site was deployed: https://ownertracker-employee-test.coastliquidators.chatgpt.site/employee.html . Actual HTTPS readback confirmed page200 and TEST banner; generated frontdesk password login200; independent employee_test_* cookie; 11 seeded persisted jobs. Hosted handoff returned201; customerlock staffAPI423; copied revoked staffcookie401; the scoped customer document session200; freshpasswordreauth200. This is observed test deployment, separate from the local QA runtime and the existing shop Site. Native Site access remains owner-private; broader staff pilot access requires approval.

The separate managed Docker test app has no published backend port, persistent private test uploads/SQLite, restart policy and daily encrypted local backups retaining30 scheduled copies. The private bridge is memory-authenticated and depends on the managed workspace remaining active; restart requires reinjection. Local installation is reproducible independently. No always-on production hosting or shop LAN certificate/physical device result is claimed.

Final hosted readback after the source-freeze restart also passed: the bound signed handoff cookie was returned; all five password-screen JavaScript modules loaded as JavaScript with HTTP200 while the tablet was locked; password reauthentication returned200 and the abandoned customer capability then returned410. The same11 active synthetic jobs remained available after restart. This hosted API/asset check complements the nine independent Chromium workflow groups; it is not a physical-device test.


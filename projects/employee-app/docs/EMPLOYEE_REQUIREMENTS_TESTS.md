# Employee release requirements and verification

All data used for these checks is fictional. Automated browser evidence is Chromium emulation on Linux. It does not establish physical iPad, iPhone, Android, Windows, camera, lock-screen, or installed-PWA compatibility. Results and precise gaps are recorded in `EMPLOYEE_TEST_RESULTS.md`.

| Requirement | Meaningful verification | Evidence source |
| --- | --- | --- |
| Existing authoritative data and additive release | One SQLite database per runtime; four module migrations run twice on a copied synthetic pre-employee database; original records/financial data unchanged; existing regression suite; Customer Hub tree unchanged | Independent migration test; root regression and repository diff |
| Test/live isolation | Fresh runtime, unique credentials and cookie scope; providers disabled; non-test destinations rejected; no production reset path | Runtime tests and independent HTTP checks |
| Named role accounts | Separate owner, front desk, assigned and unassigned technicians; short-PIN rejection; expired, revoked and disabled sessions | Access unit tests; independent HTTP security journey |
| Least privilege | Wrong technician cannot read job, findings, signing records or photos; technician cannot view financial/admin/export/payment/purchasing APIs | Independent HTTP adversarial probes |
| Short returning intake | Search existing phone/name, choose correct one of two machines, intake only required fields, explicit unknown values and representative authority | Intake module tests; browser check-in; physical pilot timing pending |
| Duplicate and mismatched intake | Replay key returns same record; changed replay and wrong customer/vehicle link fail; two simultaneous edits conflict | Intake/check-in tests; persistent HTTP journey |
| Physical custody | Required checklist/photo or explicit skip reason, keys, trailer/accessories, location, condition; custody changes only on server acceptance | Intake/check-in tests; persistent journey |
| Separate customer authorization | Distinct intake, diagnostic, repair, supplemental and pickup documents; exact scope, terms, amount and cap shown | Signing tests; native signing browser and HTTP journey |
| Policy integrity | Free Diagnostic with authorized repair; no invented charge; missing owner wording visible; no marketing preselection | Source/content inspection and browser review |
| Signature integrity | Exact immutable snapshot/record/hash, signer authority, employee context, versions and timestamps; PDF includes terms and signature | Signing module tests; HTTP PDF and tamper checks |
| Authorization changes | Changed estimate/scope invalidates old approval; changed cap and revoked/void documents fail work gates; preserve old evidence | Signing/operations tests; independent integration checks |
| Private tablet handoff | Staff session revoked; one document capability only; no guessed API, copied cookie, history/back or staff return without password; already-open employee and legacy staff tabs lose their private DOM; password return revokes abandoned capability and clears the old customer tab; complete/decline/idle expiry | Independent HTTP + Chromium journey, including dedicated shared-tablet cross-tab group |
| Technician My Jobs | Assigned-only queue, machine/complaint/history, authorization/limit, location/key tag, parts status and next action | Browser mobile evidence; operations tests |
| Technician evidence | Internal-default finding, fault code/measurement units, customer draft remains unsent, parts request avoids purchasing, labor corrections audited | Operations tests and persistent journey |
| Separate workflow dimensions | Repair complete does not imply QC/payment/notification/release; failed QC needs review; ready requires successful QC | Operations tests; persistent journey |
| Desk queues | Signature, authorization, parts, stale, QC, ready-not-contacted and pickup queues | Operations tests; browser desk evidence |
| Media validation and privacy | Decoder checks real content, dimensions/type/size; safe filenames; wrong user download rejected; original/display distinct; EXIF removed from display | Media tests; persistent HTTP upload checks |
| Photo retry and unsupported input | Duplicate replay safe, interrupted save not finalized, multiple photos, large file and HEIC produce clear accepted/fallback state | Media tests; browser failure/retry; physical camera tests pending |
| Draft and connection recovery | Server-confirmed draft survives refresh/restart; offline/error/expired session remain visibly pending; no sensitive local caching | Persistent/browser journey; source inspection |
| Concurrency and idempotency | Competing version writes produce one conflict; replay-safe intake/signature/media/notes/payments | Module tests and independent persistent journey |
| Paid versus unpaid pickup | Ready unpaid cannot release; authorized settled pickup records employee/recipient and adjusts custody once | Existing custody/finance regressions; persistent journey |
| Real persistence and recovery | Stop/restart same server; backup database+media+documents; isolated restore and byte/hash verification; source remains unchanged | Independent restart/restore harness; backup tests |
| Security engineering | CSRF, private no-store responses, escaped synthetic XSS, login/upload rate limits, upload/session constraints, audit retention | Access/signing/media tests; independent HTTP probes |
| Deployment and fallback | Exact startup commands, feature disable preserving records, TLS/proxy controls, backup/restore/rollback, network/server outage and paper reconciliation | Runtime/production and staff guides; owner pilot review pending |
| Pilot acceptance | No critical security/data loss defects, all authorization/isolation checks pass, restore succeeds, signed records/photos retrieve, full staff journey completes | Recorded results; physical pilot still required |
| Physical shared-device boundary | Dedicated browser profile plus physically verified Guided Access/kiosk equivalent; other profiles/sites/apps and OS/browser thumbnails remain outside application control | Documented boundary; physical pilot still required |

`test/employee-e2e.py` is the independent persistent HTTP/browser journey. It creates its own runtime using `scripts/setup-employee-test.mjs`, loads private generated credentials from that runtime, disables external providers, and saves only synthetic screenshots and a credential-free result summary. It never uses a shop runtime or copies customer data. Module tests cover lower-level race and tamper cases that require controlled clocks or direct database access; those cases are distinguished from real browser coverage in the results.


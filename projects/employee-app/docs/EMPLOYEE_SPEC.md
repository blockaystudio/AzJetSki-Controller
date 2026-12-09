You are implementing an employee app for AZ Jet Ski & Powersports within our existing Owner Tracker project.

Deliver a functional testing application and a documented path to production. Implement, run, inspect, and test the work; do not stop at a plan, static mockup, or disconnected demo. Prioritize fast customer check-in, trustworthy signatures, and easy technician documentation.

1. Inspect and extend the existing project

- The previously identified repository is blockaystudio/Owner-tracker. Verify the actual repository, branch, source, and runtime before changing anything.
- Read applicable AGENTS.md instructions and relevant architecture, employee workflow, QA, and release documentation. Historical versions describe different implementations; code and observed behavior determine what exists.
- Preserve existing customers, vehicles, work orders, permissions, payment records, inventory, and integrations. Reuse working capabilities rather than building duplicates.
- Keep the separate Customer Hub under projects/customer-hub/ intact unless a small, necessary shared interface change is justified.
- Work on an isolated branch/worktree. First report what is implemented, incomplete, and missing, then proceed with the smallest maintainable implementation.
- Use focused specialists for frontend/workflow, backend/security, and independent QA where useful. Coordinate file ownership and integrate their work.
- Do not broaden this into a POS replacement, historical QuickBooks migration, supplier-ordering rebuild, or full customer portal.

2. Architecture and devices

- Prefer a responsive employee web app with installable home-screen support where practical. Support front-desk Windows browsers, an iPad/tablet for customer signing, and technician iPhone/Android browsers. Native app-store releases are outside the first rollout.
- Reuse Owner Tracker's authoritative data and authenticated backend. Do not create a second unsynchronized customer/work-order database.
- Historical plans use a local Windows POS/server plus mobile clients. Verify the actual architecture and implement secure HTTPS access appropriate to it. Never expose the database or an unauthenticated local server directly to the internet.
- Keep test and production environments separate. Document what happens when shop internet, Wi-Fi, or the Windows server is unavailable.
- Use the existing stack and design system unless a concrete deficiency requires change. If storage cannot handle concurrent users reliably, implement the minimum safe transactional migration with a verified backup and restore path.
- Use America/Phoenix for displayed shop times; retain unambiguous server timestamps.

3. Roles and access

Build or reuse named employee accounts and server-enforced permissions:

- Owner/manager: operations oversight and approved configuration within existing role limits.
- Front desk/service advisor: customer intake, vehicle details, assignments, approval workflow, customer communications, and authorized pickup.
- Technician: assigned jobs, necessary service history, photos, findings, parts requests, work progress, and QC entries.
- Customer signing session: only the specific intake or authorization document being presented.

Technicians must not gain owner financials, employee administration, bulk customer export, direct purchasing, or payment powers. Reuse existing roles rather than creating conflicting duplicates. Clearly show the active employee on shared devices and attribute every action. Use secure staff authentication; a short PIN must not be the sole credential for an internet-accessible account. Support session expiry, account disabling, and active-session revocation.

4. Front-desk check-in

Build a short, guided flow:

A. Find an existing customer by phone/name or create one. Normalize phone numbers, flag likely duplicates, and never silently merge records. Require customer name and contact phone; email is optional.

B. Select the correct existing vehicle or add one. Support PWC, jet boats, other boats, UTVs, ATVs, motorcycles, and dirt bikes. Capture appropriate year/make/model, VIN/HIN/serial, hours and/or mileage with units, plus registration when relevant. Permit explicit unknown values instead of fabricated entries.

C. Record the customer's complaint in their own words, symptoms and operating conditions, requested work, and priority. Keep employee findings separate. Require only information necessary for intake; allow optional details later.

D. Record physical custody: check-in time, responsible employee, keys/key tag, trailer and accessories, items left with the machine, fuel/battery observations when relevant, parking/bay location, and visible damage. Include quick condition photos with a configurable checklist and a reason for skipped required evidence.

E. Present the intake summary and approved terms, collect the signature, create or attach the correct work order, assign staff, and produce a customer receipt.

Support one customer with multiple machines, a machine checked in before a work order exists, and authorized representatives dropping off vehicles. Prevent duplicate check-ins and mismatched customer/vehicle/work-order links. Do not promise completion dates automatically.

A returning-customer intake should target two minutes excluding condition photos and time spent reading terms. Measure this during the pilot rather than claiming it in advance.

5. Customer signatures and authorization

- Separate intake/condition acknowledgment, diagnostic authorization, repair estimate approval, supplemental work approval, and pickup acknowledgment. A check-in signature does not authorize unlimited repairs.
- Show the exact work scope, relevant fees, and any spending cap before signing. Additional work or changed pricing requires a new approval tied to the revised estimate.
- Use existing owner-approved policy wording. The diagnostic offer is “Free Diagnostic with authorized repair.” Do not invent a diagnostic charge, automatic waiver calculation, storage fee, lien term, warranty expansion, or blanket authorization.
- Preserve established warranty/customer-supplied-parts policies where applicable. Flag missing or conflicting wording for owner review; do not block unrelated development.
- Provide readable terms, an explicit acknowledgment, signer name and stated authority, and touch/mouse signing with clear/reset controls. Provide an accessible supported alternative or documented paper workflow.
- Store the exact signed document snapshot, terms/estimate version, scope/amount, signer, signature, work-order and vehicle IDs, employee context, and server acceptance time as one consistent record. Protect the record from silent edits and retain an integrity hash and audit history.
- Generate a downloadable/printable PDF receipt containing the signed terms and signature. Never treat a signature image alone as the authorization record.
- Editing signed content creates a new version and requires re-signing where authorization changes. Preserve prior versions and mark supersession or revocation explicitly.
- Provide honest pending, declined, paper-signed, voided, and completed states. Staff cannot sign on the customer's behalf or bypass a spending authorization through an undocumented override.
- Reuse DocuSign only if the existing integration is functional and configured. Distinguish native in-person signing from DocuSign completion; do not claim legal certification or provider completion without evidence.
- Keep service communications permission separate from optional marketing opt-in; never preselect marketing consent.

6. Private tablet handoff

Provide a dedicated “Hand to customer” mode with server-side access limited to one transaction. Customers must not access staff navigation, other customers, internal notes, costs, or employee data through URLs, APIs, browser history, or back navigation.

Expire the signing session after completion or inactivity, clear sensitive views, and require employee reauthentication to return to staff mode. Test device rotation, refresh, abandoned signing, and the next customer using the same tablet.

7. Technician workspace

Make “My Jobs” the default screen, with large touch targets and minimal typing. Each job should show the machine, complaint, authorized work and limit, relevant history, location/key tag, parts status, priority, and next action.

Support:
- Camera/gallery uploads for intake damage, diagnostic evidence, failed parts, repair progress, completed work, and QC.
- Short notes, findings, fault codes, measurements/test results with units, work performed, blockers, and recommended additional work.
- Separate internal notes from customer-facing update drafts; default new content to internal.
- Parts requests with part number when known, quantity, reason, photo, and urgency, routed into existing approval/purchasing controls.
- Start/pause/finish labor sessions or simple time entry if supported, with audited corrections; keep job time separate from payroll attendance.
- Additional-work approval requests and a clear “waiting for authorization” state.
- QC checklist, test results, technician identity, and exceptions requiring manager review.

Map to existing workflow states. Keep repair progress, approval status, parts status, payment status, and physical custody separate. “Repair complete” must not automatically mean QC passed, customer notified, paid, or physically released. Preserve the existing unpaid-release block. Record who releases each machine and to whom.

Provide useful desk queues: awaiting signature, awaiting authorization, waiting for parts, no recent update, QC due, ready but not contacted, and pickup pending.

8. Photos, drafts, and connection failures

- Link every upload to the correct vehicle/work order, employee, timestamp, category, and visibility. Allow captions and correction of accidental attachment through an audited workflow.
- Test common iPhone photo formats, orientation, large images, multiple uploads, camera permission denial, and gallery selection. Use safe supported conversion or a clear fallback for unsupported files.
- Validate actual file content, type, dimensions, and size on the server. Prevent executable uploads, unsafe filenames, public bucket access, and unauthorized media downloads.
- Retain original evidence and create optimized display copies. Remove unnecessary location metadata from customer-facing copies; restrict access to originals.
- Show accurate queued, uploading, saved, and failed states. Use resumable/retry behavior where supported, duplicate protection, and explicit server acknowledgment.
- Autosave drafts safely. Test screen lock, backgrounding, refresh, interrupted connections, expired sessions, and insufficient storage.
- If offline support is limited, say so visibly. Do not mark signatures, approvals, or uploads finalized before server acceptance.
- Minimize sensitive local caching. Pending work must not silently disappear on logout, device handoff, or an app update; provide a visible resolution path.
- Handle simultaneous desk/technician edits with version/conflict checks; never silently overwrite another employee's changes.
- A customer-visible flag must not automatically send a message. Provide preview and an intentional send action through approved integrations.

9. Production engineering

Implement server-side record authorization, input validation, secure sessions, appropriate CSRF/XSS protections, login/upload rate limits, secret management, and least-privilege media access. Redact customer details and signatures from logs and analytics. Support stronger authentication for privileged accounts.

Use database constraints, transactions, and idempotency for intake, signatures, approvals, uploads, and notifications. Enforce state transitions and spending gates on the server.

Provide reproducible builds, pinned dependencies, migration scripts, health checks, error monitoring, storage limits/alerts, and automated backups covering the database, photos, and signed documents. Prove a restore in an isolated environment. Document retention/deletion handling and audit protection.

Use backward-compatible migrations where possible. A code rollback must not erase records created after deployment. Document backup restoration as a separate recovery operation with reconciliation steps.

Keep payment processing, supplier orders, and outbound communications behind explicit environment controls. Never store card data or report “sent,” “charged,” “approved,” or “ordered” without a confirmed result.

10. Deliver the testing app

Create a runnable test environment with its own database, uploads, credentials, cookie/session scope, and integration endpoints. Display “TEST APP — NOT LIVE” prominently.

Seed realistic synthetic scenarios: returning customer with two machines, new intake, incomplete signature, declined repair, representative drop-off, waiting parts, failed upload, QC failure, ready-but-unpaid, and completed pickup. Provide separate role accounts securely; never hard-code production credentials.

Disable live email/SMS, payments, supplier orders, and production signature-provider calls. Use sandbox adapters and an inspectable notification outbox. Test that production destinations are rejected. A test reset must have no path to production data.

Deliver a working test URL when hosting/access is available, or a reproducible locally runnable build with exact startup and device-access instructions. State any genuine hosting, certificate, credential, or device blocker precisely. Do not claim deployment from a successful build alone.

11. Verify the complete workflow

Create a requirements-to-test checklist. Run meaningful unit, integration, API authorization, and end-to-end tests against real test persistence, including:

- Intake → condition photos → signature/PDF → assignment → technician findings → supplemental approval → repair → QC → front-desk pickup.
- Multiple machines per customer, duplicate submissions, wrong vehicle links, concurrent edits, server restart, and data persistence.
- Direct API/guessed-ID access by the wrong employee or customer session; disabled employee access; private photo/note exposure.
- Changed estimate after signing, tampered document, expired signing session, missing authorization, and work exceeding the approved cap.
- Upload interruption/retry, HEIC handling, backgrounding, session expiry, offline behavior, and duplicate prevention.
- Paid versus unpaid release and accurate custody counts.
- Migration on a copied database, backup restoration including media/signatures, and rollback compatibility.
- Regression checks for existing Owner Tracker features and complete test/production isolation.

Inspect tablet and phone layouts, keyboard/accessibility behavior, and loading/error/empty states. Run real iPhone/tablet and Windows tests where devices are available. Clearly distinguish automated browser coverage, emulation, and physical-device testing still required.

12. Controlled rollout and handoff

First deliver the complete test workflow. Prepare a pilot for one front-desk employee and one technician, followed by staged expansion. Keep the existing operational process available as fallback and document reconciliation to avoid duplicate or missing jobs.

Define measurable acceptance criteria: no unresolved critical security/data-loss defects; all authorization and isolation tests passing; successful backup restore; all pilot signatures and photos retrievable; and staff completion of the full workflow. Record intake time, upload success, missing authorizations, support issues, and staff feedback.

Provide:
1. Implemented code and reproducible test build.
2. Test URL/access steps or exact local installation instructions.
3. Screenshots of main flows using synthetic data.
4. Test results, untested items, and remaining blockers.
5. Short front-desk and technician guides.
6. Configuration, deployment, backup/restore, rollback, and incident instructions.
7. A concrete release checklist, operating-cost estimate with assumptions, and owner decisions actually needed.
8. A feature flag/disable path that preserves existing records.

Prepare production configuration and migration steps without switching the live shop over. Live customer messaging, payments, purchasing, production data migration, and production cutover require separate authorization.

Make routine implementation decisions and continue independent work when blocked. Ask only when a missing decision materially affects architecture, customer authorization wording, expense, access, or live data. Finish with what works, what was tested, how I open the test app, and precisely what remains before production.



# Employee operations handoff

Implemented in `src/employee-operations.mjs`; tests in `test/employee-operations.test.mjs`. These attach to existing `work_orders`, `part_requirements`, users, media and custody; they do not create a second customer/job database.

Root wires `employeeOperationsRoutes({db,currentUser,json,readBody,testMode,testCommunications})` only while `EMPLOYEE_APP_ENABLED=true`. Pass `testCommunications:createEmployeeTestAdapters({db,env})` only in explicit employee test mode. No live provider is called by this module.

## Contract

- `GET /api/employee/jobs` → `{jobs}`. Technicians get current assigned jobs; desk roles get open jobs. `GET /api/employee/jobs/:id` → `{job}`.
- `PATCH /api/employee/jobs/:id` → `{ok,job}`. Body `{version,progress,nextAction?,blocker?,assignedUserId?}`. Progress values: `intake`, `diagnosing`, `waiting_authorization`, `waiting_parts`, `in_progress`, `paused`, `repair_complete`, `ready`. Assignment and Ready require desk permission. Existing roster validation applies.
- `POST /api/employee/jobs/:id/notes`: `{requestKey,kind,body,visibility?,faultCode?,measurement?}`. Kinds: `finding`, `note`, `work_performed`, `blocker`, `recommendation`, `fault_code`, `measurement`. Visibility defaults `internal`; only other option is `customer_draft`. Measurement `{name,value,unit}` requires numeric value and explicit unit. Neither visibility sends or publishes a message.
- `POST .../parts-requests`: `{requestKey,description,partNumber?,quantity,reason,urgency?:normal|urgent,photoId?}`. Writes an ordinary active `part_requirements` row with `needs_source`, plus retained request context. No offers, purchasing, receipt, inventory movement or payment is created. Photo must belong to this job.
- `POST .../labor`: `{requestKey,action:start|pause|finish|manual|correct,mode?:diagnostic|repair,sessionId?,minutes?,reason?}`. One running session per employee across jobs. Start with `sessionId` resumes a paused session. Manual time needs a reason. Corrections require owner/manager and a reason, preserving before/after in immutable operation events. Job time is separate from payroll.
- `POST .../qc`: `{requestKey,checklist:{authorizedWorkVerified,fastenersFluidsChecked,functionTestPassed,evidenceRecorded},results,exception?}`. All checklist values must be explicit booleans. Failed/skipped checks require an exception and manager review.
- `POST .../qc/:qcId/review`: `{requestKey,decision:approve|reject,reason}`; owner/manager only.
- `POST .../contact`: `{requestKey,method:phone|in_person|sms|email,note}`; desk records an actually completed contact. Sends nothing.
- `POST .../communications`: `{requestKey,channel:email|sms,body,previewConfirmed:true,noteId?}`; desk intentionally records a preview in the test adapter's inspectable outbox. Destination is read from the saved customer, never accepted from the browser. Adapter rejects production email/phone destinations. Return `{communication:{id,status:sandbox_recorded,providerAccepted:false,...},job}`. This does not mark a contact completed.
- `GET /api/employee/queues` (desk only) → `{queues:{awaitingSignature,awaitingAuthorization,waitingParts,stale,qcDue,readyUncontacted,pickupPending}}`; each is a list of sanitized job summaries. Stale currently means 48 hours without an operation update.

All POST mutations require a 16–100 character `requestKey` (UUID accepted). Keys are globally unique and bound to exact canonical payload, employee, operation and work order. Exact retries return `replayed:true`; different payload reuse returns 409. All writes recheck staff status/assignment after reading the request and inside the transaction. PATCH requires the job's monotonic `version`; legacy job changes also invalidate that version through additive triggers.

## Gates and privacy

`assertEmployeeWorkGate(db,id,nextProgress)` requires current diagnostic/repair permission before diagnostic labor, and current retained repair scope/estimate plus signed spending cap before repair labor/progress/completion. Native documents require signing module integrity checks; their legacy purchase-authorization bridges cannot bypass missing/tampered native evidence. Legacy-only jobs retain the preexisting authorization path. `assertEmployeeReadyGate(db,id)` additionally requires repair completion, current passed QC or an explicit manager-approved exception, and no running job labor. Further work or a legacy stage change back to In Progress invalidates old QC.

Root must call these helpers on every legacy mutation that can start actual work, complete repair or set Ready. The signing module owns native signatures and its bridge to existing purchasing gates. Root's checkout integration must preserve the established unpaid/refund release check and require current pickup acknowledgment plus release recipient. This module does not release custody.

Technicians can read only assigned work orders, necessary prior completed history for the same customer and machine, their operational fields and job evidence. Explicit DTO allowlists exclude costs, invoices, balances/amounts, supplier offers, user administration and customer contact details. Authorized customer spending cap is shown because it bounds technician work. Payment is only a status, separately from progress, approval, parts, QC and custody. Customer signing sessions cannot use these staff routes.

`seedEmployeeOpsScenarios(db,{jobs,users})` is a synchronous fictional bootstrap helper for waiting-parts, QC-failure and ready-unpaid operational state; it never manufactures a customer signature, payment or supplier confirmation.

## Verification

Node 22.23.4: `node test/employee-operations.test.mjs` passes 9 tests covering scoped access, wrong employee IDs, disabled staff, financial redaction, same-machine history, default internal findings, measurement units, idempotency, foreign photo rejection, parts without purchasing, work authorization and caps, labor correction authority and audit, concurrent/legacy edit conflicts, QC exception review, stale QC after further work, persistence through reopening SQLite, separate contact/payment/custody, native integrity failure, intentional sandbox previews, real-destination rejection, and duplicate suppression.

The test suite uses private temporary SQLite files and randomly generated independent credentials. Tests call the real route factories and test sandbox adapter. Physical mobile/tablet behavior and server HTTP integration are covered elsewhere; no physical-device result is claimed here. Customer-specific QC templates remain a pilot configuration decision; the included checklist is a minimal documented baseline with explicit exceptions.

Disabling the feature prevents route integration; additive tables/evidence remain retained. Rollback must keep these tables and documents. No data restoration or deletion is part of a code rollback.

## Employee condition check-in extension

The existing `vehicleCheckinRoutes` now accepts `employeeEnabled` (defaults to exact `EMPLOYEE_APP_ENABLED=true`). Legacy mode keeps the previous schema/API requirements, including two mandatory photos and the original four checks. Employee mode adds optional structured trailer/accessory/items-left details, representative name and stated authority, and fuel/battery observations with explicit unknown/not-applicable values. Partial metadata updates merge with the saved record.

`GET/PATCH /api/vehicle-checkins/settings` is limited to owner/manager. PATCH `{version,checklist:[{key,label,required}]}` saves a new configuration for future drafts; each draft freezes its starting checklist/version. Minimum photo baseline remains two. Required unchecked items need individual `checklistSkipReasons:{key:reason}`; fewer photos need `evidenceSkipReason` (at least ten characters). `POST .../:id/complete` requires `attestSkippedEvidence:true` when either exception exists. No synthetic media record or checked item is manufactured. The completing employee, timestamp, actual photo count, reasons and snapshot hash are audited.

Completion retains `completion_snapshot_json` and SHA-256 inside the immutable check-in row. `readVehicleCheckinSnapshot(db,workOrderId)` returns only a completed, hash-valid customer-safe snapshot; native intake acknowledgment now consumes this snapshot and rejects draft/absent condition records. Metadata, exact checklist responses/exceptions, photo metadata/hashes where available, and evidence skips appear in the signed intake record. Existing pre-job physical custody can be attached to its eventual matching work order without changing the actual arrival time.

The check-in page provides these fields, owner/manager settings, explicit attestation, and the retained summary. Employee uploads transmit the original selected bytes to the server image store; the legacy browser resize behavior remains unchanged. Unsupported/pending photos can be removed explicitly from the device queue without altering saved evidence. Employee pages display the test banner when configured, return to the employee job, and clear the rendered page on navigation; a restored browser history entry reloads and reauthenticates before showing data.

Additional Node 22 verification: `node test/vehicle-checkin.employee.test.mjs` passes 9 cases (Phoenix display across a UTC date boundary, unknown/observation validation and private technician context, versioned frozen checklist, audited zero-photo exception, required-check/representative validation, ordinary two-photo completion and database reopen, pre-job custody binding, async photo/completion race, and client readiness parity). Existing `vehicle-checkin.test.mjs` remains 9/9. Signing suite is 10/10 and independent security suite 8/8 after snapshot integration.

Final visual QA correction: the active employee chip remains visible on narrow phone layouts; completed times display America/Phoenix (MST) while retaining the exact stored server timestamp in the time element and database.


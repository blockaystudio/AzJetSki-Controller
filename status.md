# Active Windows access-guard correction

Owner reports blank tabs and “Employee access protected” after installing the previous Windows package. Source review found a reproducible stale signing-tab lock: the old guard broadcasts a permanent lock before validating any signing capability; it can remove staff roots even while staff API/session remain valid. Separate bfcache handlers also race against a removed employee-app root. Sol Ultra review and independent Windows regression implementation completed; no Linux execution used.

Current local changes (not yet published/verified): shared guard verifies authoritative opaque session continuity before accepting a cross-tab lock/auth signal, preserves strict real handoff/account-change locking, retires scrubbed page documents, single history reload owner, stable recovery/retry; server /api/me.employeeAccess adds only opaque HMAC fingerprint + kiosk bit; active user/marker null in kiosk; employee entry has independent guard/recovery; no credentials/raw session IDs disclosed; build3 label and clearer refusal to start over old running server. New Windows tests exercise previous source symptom + persistent profiles/Back/failed check/privacy. Source remains on blockaystudio/AzJetSki-Controller test/windows-employee-app. Preserve all private runtime and original Windows-Server.

Next: read-only review, publish, run Windows native suite + new regressions + old tab/media/E2E/portable-package checks to green, build Windows update3, upload verified ZIP to jetskiarizona@gmail.com Drive and provide its link. Live data/providers/cutover remain excluded.

---

# Owner Tracker Windows test release

Updated December 8, 2026 (Pacific).

## Authoritative source and download
- Repository: blockaystudio/AzJetSki-Controller, branch test/windows-employee-app.
- Application: projects/employee-app. Tested source: 5561da9f949964203c7e0076bf3d957ce8c2d12c.
- Release: https://github.com/blockaystudio/AzJetSki-Controller/releases/tag/employee-windows-test-48226009656
- Windows verification: https://github.com/blockaystudio/AzJetSki-Controller/actions/runs/48226009656
- Package: OwnerTracker-Windows-Test.zip, Windows x64, version11.2.0-employee-test.2; portable Node22.23.4 and Windows Sharp dependencies included. ZIP SHA-256: 15d93408cab0383f8bd25119b4939b6c3c19cee162d3d978b086743fc03424bc.
- Original Windows-Server tree unchanged byte-for-byte. No Customer Hub transfer, private runtime, real customer records, OAuth secrets or passwords published. User explicitly selected this repository after the earlier destination mismatch.

## Completed and verified on Windows
155 JavaScript syntax files plus PowerShell parsing;423/423 native tests; all10 main routes and context pages in Chromium and Edge; direct camera JPEG/H264 MP4 capture and save; new $140 diagnostic/specific-work policy, mandatory check-in/signature gates, VIN/hours/walk-around and private QC media; retries/role isolation; encrypted backup/restore and restart; PowerShell5.1 launcher with paths containing spaces and private Windows ACLs; all9 existing persistent E2E groups. Delivered ZIP additionally extracted and launched via its actual CMD with global Node absent from PATH; bundled Node/Sharp, fresh private login and persistent restart/backup passed.

## Behavior
Shared blank tabs fixed by keeping static assets out of test API lockdown. New intakes disclose $140 diagnostics waived on authorized repair, with explicit specific-work exception. Completed check-in details/evidence or truthful per-item exceptions and customer signature required. Quoted labor hours and additional-hour requests replace timer controls; historical time records remain and cannot strand a QC-passed job. Unexpected-variable terms require new approval before exceeding scope/cap. Lake test325 recommended / tank test195 limited; preset fills a quote line only, explicit save/approval required, tank acknowledgment retained in signed record/PDF. Actual QC test method is recorded; mismatches require review. No automatic fee collection or unapproved extras.

## Update/start
Stop old server console. Extract all files to a NEW local folder; double-click START-OWNER-TRACKER.cmd; leave console open. Open http://127.0.0.1:18879/employee.html. Private role passwords: windows/Open-Test-Logins.cmd. Existing test data and passwords under %LOCALAPPDATA%/OwnerTrackerEmployeeTest/runtime are reused; encrypted backup precedes existing-runtime startup. Never delete/reset that data folder to troubleshoot.

## Limits / next work
Synthetic test release only. Live messaging, payments, purchases, Google Calendar OAuth/sync and DocuSign sending remain disabled/unverified for this release. Real office-PC, iPhone/tablet camera/HEIC/rotation/backgrounding and trusted HTTPS/multi-device acceptance remain necessary. Owner must still confirm whether tank/lake prices replace/add to diagnostic140 and which fees remain payable on authorized repair; automatic combined pricing is intentionally absent. No production data migration or cutover performed.

Release acceptance is Windows-specific. The inherited legacy Linux workflow triggered on the first import, then this branch was explicitly excluded. Those results are not Windows evidence. See docs/handoffs/windows_employee_test.md and projects/employee-app/docs/WINDOWS_UPDATE.md. Future implementation should extend this tested source, preserve data/approvals, run Windows checks and keep private files outside Git.


## Google Drive download copy
At owner request, verified Windows ZIP uploaded to jetskiarizona@gmail.com My Drive: https://drive.google.com/file/d/1fKqD4XCXOorHLMCUM93jvyjrC2msgeu_/view?usp=drivesdk . File56678925bytes; Drive MD5 matches local784a8a27ce7bd2a43fe95b2af1581661 and published Windows build SHA25615d93408cab0383f8bd25119b4939b6c3c19cee162d3d978b086743fc03424bc. No public sharing added. Use this Drive link for user downloads because earlier GitHub/chat file links did not open.
